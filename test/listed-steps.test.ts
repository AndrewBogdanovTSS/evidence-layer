/**
 * A gather whose steps are the project's own, and what a claim may then rest
 * on. Real gathers in a throwaway repository, with stand-in commands.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { quietReport, toGatherStep } from '../src/commands/gather'
import { artifactId, formatArtifact } from '../src/core/artifact'
import { lintClaims } from '../src/core/claims'
import { gatherEvidence, stepFailed } from '../src/core/gather'
import type { GatherOptions, GatherStep } from '../src/core/gather'
import { checkFreshness, freshnessMatters, readCurrentRun } from '../src/core/seal'
import { suggestedClaim } from '../src/core/skeleton'
import { budget } from './helpers/budget'
import { gatherableRepo, printAndExit } from './helpers/gather'

const counts = (passed: number, failed = 0) => () => ({ kind: 'tests' as const, counts: { passed, failed, skipped: 0, todo: 0 } })

async function gather(steps: GatherStep[], options: Partial<GatherOptions> = {}) {
  const dir = gatherableRepo('el-listed-')
  const out = join(dir, 'evidence.local.md')
  const lines: string[] = []
  const result = await gatherEvidence({ repo: dir, base: 'HEAD', out, steps, log: (line) => lines.push(line), ...options })
  return { dir, result, lines, bundle: readFileSync(out, 'utf8') }
}

describe('gatherEvidence({ steps })', () => {
  it('runs exactly the listed steps, in order, and names each in its claim', async () => {
    const { dir, result, bundle } = await gather([
      { name: 'unit', kind: 'tests', command: printAndExit('u'), reader: counts(71) },
      { name: 'browser', kind: 'tests', command: printAndExit('b'), reader: counts(12) },
      { name: 'package', kind: 'package', command: printAndExit('p') },
      { name: 'slow', kind: 'size', command: printAndExit('s'), skipReason: 'not today' },
    ])
    expect(result.steps.map((s) => [s.name, 'skipReason' in s ? s.skipReason : s.id.split('-')[0]])).toEqual([
      ['unit', 'tests'],
      ['browser', 'tests'],
      ['package', 'package'],
      ['slow', 'not today'],
    ])
    expect(bundle).toContain('**Claim**: Test step `unit` ran 71 passing tests and reports no failures.')
    expect(bundle).toContain('**Claim**: Test step `browser` ran 12 passing tests and reports no failures.')
    expect(bundle).toContain('**Claim**: Step `package` exits 0.')
    expect(bundle).toContain('_Not run: not today._')
    expect(bundle).not.toMatch(/## (?:lint|typecheck|lockfile|test)\n/)
    // The suggested claims are ones the check accepts, from this very run.
    expect(result.sealed).toBe(true)
    expect(lintClaims(bundle, 'evidence.local.md').filter((f) => f.level !== 'pass')).toEqual([])
    const run = readCurrentRun(dir)
    expect('run' in run && Object.values(run.run.seal.artifacts).filter((a) => a.listed).map((a) => a.step)).toEqual(['unit', 'browser', 'package'])
  }, budget(30_000))

  it('takes the declared kind at its word, and says when the command reads as another', async () => {
    const { result, bundle } = await gather([
      // Reads as a test run. It is a typecheck.
      { name: 'types', kind: 'types', command: 'node', args: ['-e', '0', 'x', 'test:types'] },
      { name: 'plain', kind: 'package', command: printAndExit() },
    ])
    expect(result.steps[0]).toMatchObject({ exitCode: 0, id: expect.stringMatching(/^types-/) })
    expect(result.steps[1]).toMatchObject({ id: expect.stringMatching(/^package-/) })
    // Said once, for the step it is true of - `package` contradicts nothing.
    expect(bundle.match(/_Declared .*_/g)).toEqual(['_Declared `types`; the command reads as `tests`._'])
    expect(artifactId('pnpm test:types', 'c', 'o', 'types', true)).toMatch(/^types-/)
    // The default plan keeps the order it had: a recognised command beats the step.
    expect(artifactId('pnpm typecheck', 'c', 'o', 'lint')).toMatch(/^types-/)
  }, budget(30_000))

  it('shows a step\'s environment in its command, so two steps that differ only there are two artifacts', async () => {
    const print = 'node -e "console.log(process.env.VARIANT)"'
    const { result } = await gather([
      { name: 'one', kind: 'types', command: print, env: { VARIANT: 'one' } },
      { name: 'two', kind: 'types', command: print, env: { VARIANT: 'two words' } },
    ])
    expect(result.steps.map((s) => s.command)).toEqual(['VARIANT=one ' + print, "VARIANT='two words' " + print])
    expect(result.steps.map((s) => 'output' in s && s.output.trim())).toEqual(['one', 'two words'])
  }, budget(30_000))

  it.each([
    ['a repeated name', { steps: [{ name: 'a', kind: 'x', command: 'x' }, { name: 'a', kind: 'x', command: 'y' }] }, 'repeats a name'],
    ['the default plan\'s options', { steps: [{ name: 'a', kind: 'x', command: 'x' }], summaries: {} }, '`summaries` shapes the default plan'],
    ['a skip of a listed step', { steps: [{ name: 'a', kind: 'x', command: 'x' }], skip: ['diff', 'a'] }, '`skip` cannot leave out a listed step (a)'],
    ['a reader where there is nothing to count', { steps: [{ name: 'a', kind: 'x', command: 'x', reader: counts(1) }] }, 'has a `reader`'],
  ])('refuses %s before anything runs', async (_what, options, message) => {
    const dir = gatherableRepo('el-listed-')
    await expect(gatherEvidence({ repo: dir, base: 'HEAD', out: join(dir, 'e.md'), ...options })).rejects.toThrow(message)
    expect(() => readFileSync(join(dir, 'e.md'))).toThrow()
  })
})

describe('a kind of the project\'s own is not a way around the rules', () => {
  const codes = (claim: string, kind: string) => {
    const id = artifactId('npm pack', 'a'.repeat(40), 'ok', kind, true)
    const md = ['**Claim**: ' + claim, '**Grounding**: VERIFIED[' + id + ': exit=0]', '', formatArtifact('npm pack', 'ok', 0, { id, commit: 'a'.repeat(40) }), ''].join('\n')
    return lintClaims(md, 'review.md').filter((f) => f.level === 'error').map((f) => f.code)
  }

  it.each(['All tests pass.', 'Lint reports no violations.', 'Typecheck reports no errors.', 'The lockfile matches package.json.'])(
    'fails "%s" over a passing package check',
    (claim) => {
      expect(codes(claim, 'package')).toContain('claims/kind-mismatch')
    },
  )

  it('leaves alone a claim about the step itself, whatever the step is called, and a command nobody named the kind of', () => {
    expect(codes('Step `test-size` exits 0.', 'size')).toEqual([])
    expect(codes('The package installs.', 'package')).toEqual([])
    expect(codes('All tests pass.', 'cmd')).toEqual([])
  })

  it('has to be fresh like a test run, and the code it ran on is what it is held to', async () => {
    const { dir } = await gather([{ name: 'package', kind: 'package', command: printAndExit() }])
    const read = readCurrentRun(dir)
    if (!('run' in read)) throw new Error('no sealed run')
    const [id, sealed] = Object.entries(read.run.seal.artifacts).find(([, a]) => a.step === 'package')!
    expect(freshnessMatters(sealed.command, id)).toBe(true)
    expect(freshnessMatters('git diff --stat', 'diff-000000')).toBe(false)
    writeFileSync(join(dir, 'src/a.js'), 'changed\n')
    expect(checkFreshness(dir, read.run).level).toBe('error')
  }, budget(30_000))
})

describe('the sentences for a listed step', () => {
  const claim = (kind: string, exitCode: number, extra: { stopped?: 'timeout'; output?: string } = {}) =>
    suggestedClaim({ command: 'x', output: '', exitCode, id: kind + '-000000', step: 's', ...extra })?.claim.replace('**Claim**: ', '')

  it('say how the step ended, and never that a failing or stopped one passed', () => {
    expect(claim('tests', 0)).toBe('Test step `s` reports no failures.')
    expect(claim('tests', 1)).toBe('Test step `s` reports failures.')
    expect(claim('types', 0)).toBe('Typecheck step `s` reports no errors.')
    expect(claim('lint', 1)).toBe('Lint step `s` reports violations.')
    expect(claim('package', 2)).toBe('Step `s` exits 2.')
    expect(claim('package', 124, { stopped: 'timeout' })).toBe('Step `s` did not complete - it timed out before reporting a result.')
  })
})

describe('evidence-layer gather, without a process', () => {
  it('leaves a step marked for CI in the plan, with its reason, unless the whole list is asked for', () => {
    const step = { name: 'browser', kind: 'tests', command: 'x', on: 'ci', timeoutMs: 5, reader: 'vitest', why: 'w' } as const
    expect(toGatherStep(step, false)).toMatchObject({ timeoutMs: 5, skipReason: 'marked `"on": "ci"` - `--all` runs it' })
    expect(toGatherStep(step, true)).not.toHaveProperty('skipReason')
    expect(toGatherStep(step, true)).not.toHaveProperty('why')
  })

  it('reports in one line, with the end of a failed step and whatever would make the line misleading', async () => {
    const failing = 'node -e "for (let i = 1; i <= 30; i++) console.log(\'line \' + i); process.exit(3)"'
    const { result, lines } = await gather([
      { name: 'ok', kind: 'package', command: printAndExit() },
      { name: 'bad', kind: 'size', command: failing },
      { name: 'later', kind: 'size', command: 'x', skipReason: 'r' },
    ])
    expect(result.steps.filter(stepFailed).map((s) => s.name)).toEqual(['bad'])
    const report = quietReport({ ...result, treeClean: false }, 5.12).split('\n')
    expect(report[0]).toBe('evidence FAILED in 5.1s: ok ok, bad FAILED, later not run - the tree has changes that are not committed')
    expect(report.slice(1, 4)).toEqual(['', 'bad, exit 3, last 20 lines:', 'line 11'])
    expect(report.at(-1)).toBe('line 30')
    expect(quietReport({ steps: result.steps.slice(0, 1), treeClean: true }, 0.96)).toBe('evidence ok in 1.0s: ok ok')
    expect(lines.length).toBeGreaterThan(2)
  }, budget(30_000))
})
