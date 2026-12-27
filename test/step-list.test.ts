/**
 * The project's list of steps, as it is read from its files - and refused.
 *
 * Every refusal here is a list that would otherwise run fewer checks than its
 * author thinks, or run them under rules they did not mean.
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { gatherCommandFor } from '../src/core/gather-command'
import { checkReachability, traceTriggers } from '../src/core/governance'
import { readStepList } from '../src/core/step-list'
import { tempRepo } from './helpers/git'

/** A directory holding `files`, each written as JSON unless it is text already. */
function project(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'el-steps-'))
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content))
  return dir
}

const unit = { name: 'unit', kind: 'tests', command: 'npm test' }
const listOf = (...steps: unknown[]) => project({ 'package.json': { evidenceLayer: { steps } } })
const problemsOf = (dir: string): string => {
  const read = readStepList(dir)
  return 'problems' in read ? read.problems.join('\n') : ''
}

describe('readStepList', () => {
  it('reads the base and every field of a step from package.json', () => {
    const full = { ...unit, reader: { junit: 'reports/unit.xml' }, timeoutMs: 60_000, on: 'ci', why: 'slow' }
    const dir = project({ 'package.json': { evidenceLayer: { base: 'origin/main', steps: [full, { name: 'package', kind: 'package', command: 'npm pack' }] } } })
    expect(readStepList(dir)).toEqual({ base: 'origin/main', list: { file: 'package.json', steps: [full, { name: 'package', kind: 'package', command: 'npm pack' }] } })
  })

  it('reads the same object from evidence-layer.json where there is no package.json', () => {
    expect(readStepList(project({ 'evidence-layer.json': { base: 'origin/main', steps: [unit] } }))).toEqual({
      base: 'origin/main',
      list: { file: 'evidence-layer.json', steps: [unit] },
    })
  })

  it('finds no list in a project that has none, and leaves the other keys of `evidenceLayer` alone', () => {
    expect(readStepList(project({}))).toEqual({})
    expect(readStepList(project({ 'package.json': { evidenceLayer: { gather: 'make evidence', outputFormats: ['text'] } } }))).toEqual({})
  })

  it('refuses steps in both files - nobody could say which list ran', () => {
    expect(problemsOf(project({ 'package.json': { evidenceLayer: { steps: [unit] } }, 'evidence-layer.json': { steps: [unit] } }))).toContain('keep one list')
  })

  it.each([
    ['an unknown field', [{ ...unit, commnad: 'x' }], 'a field this version does not know: commnad'],
    ['a repeated name', [unit, { ...unit, command: 'npm run other' }], 'step 2 (`unit`) repeats a name'],
    ['a name the gatherer uses', [{ ...unit, name: 'diff' }], 'uses a name this package gives its own sections'],
    ['a kind the package keeps', [{ ...unit, kind: 'cmd' }], 'uses a kind this package keeps for itself'],
    ['a kind an id cannot carry', [{ ...unit, kind: 'e2e' }], 'needs a `kind` of lower-case letters only'],
    ['a missing kind', [{ name: 'unit', command: 'npm test' }], 'needs a `kind`'],
    ['a command of two lines', [{ ...unit, command: 'npm test\nrm -rf x' }], 'needs a `command`: one line'],
    ['a reader nobody wrote', [{ ...unit, reader: 'jest' }], 'needs a `reader` that is'],
    ['a reader on a step that has no counts', [{ name: 'package', kind: 'package', command: 'npm pack', reader: 'vitest' }], 'only a step of kind `tests`'],
    ['a time limit that is none', [{ ...unit, timeoutMs: 0 }], 'needs a `timeoutMs`'],
    ['a place that does not exist', [{ ...unit, on: 'nightly' }], 'has an `on` other than "ci"'],
    ['an empty list', [], 'the list of steps is empty'],
  ])('refuses %s, by name', (_what, steps, message) => {
    expect(problemsOf(listOf(...steps))).toContain(message)
  })

  it('says everything that is wrong at once, and says so of a file that is not JSON', () => {
    expect(problemsOf(listOf({ ...unit, kind: 'cmd', on: 'x' }, { ...unit })).split('\n')).toHaveLength(3)
    expect(problemsOf(project({ 'package.json': '{' }))).toBe('package.json is not valid JSON')
  })
})

describe('who else reads the list', () => {
  it('names `evidence-layer gather` as the way to gather, after a script the project named itself', () => {
    expect(gatherCommandFor(listOf(unit))).toBe('npx evidence-layer gather')
    expect(gatherCommandFor(project({ 'package.json': { scripts: { evidence: 'x' }, evidenceLayer: { steps: [unit] } } }))).toBe('npm run evidence')
    expect(gatherCommandFor(project({ 'evidence-layer.json': { steps: [unit] } }))).toBe('npx evidence-layer gather')
  })

  const wired = (hook: string) =>
    tempRepo('el-steps-', {
      '.githooks/post-commit': hook,
      'package.json': JSON.stringify({
        scripts: { evidence: 'evidence-layer gather --quiet', 'test:unit': 'vitest run', 'test:browser': 'playwright test', stray: 'echo' },
        evidenceLayer: { steps: [{ name: 'unit', kind: 'tests', command: 'pnpm test:unit' }, { name: 'browser', kind: 'tests', command: 'pnpm test:browser', on: 'ci' }] },
      }),
      'docs/decisions/0001-x.md': '---\nid: X\ninvariants:\n  - Units hold; enforced by `pnpm test:unit`.\n  - Browsers hold; enforced by `pnpm test:browser`.\n---\n',
    })

  it('governance reaches the command of every step a trigger\'s gather runs, and no other', () => {
    const levels = (hook: string) => checkReachability(wired(hook)).map((f) => f.level)
    // Through a package script, without `--all`: the step kept for CI is not enforced by this hook.
    expect(levels('pnpm evidence\n')).toEqual(['pass', 'error'])
    expect(levels('npx evidence-layer gather --base origin/main --all\n')).toEqual(['pass', 'pass'])
    expect(levels('echo nothing\n')).toEqual(['error', 'error'])
    expect([...traceTriggers(wired('node dist/bin/evidence-layer.mjs gather --all\n')).reached.keys()].sort()).toEqual(['test:browser', 'test:unit'])
  })

  it('a step left out by one trigger is still reached by another that passes `--all`', () => {
    expect(checkReachability(wired('pnpm evidence\nnpx evidence-layer gather --all\n')).map((f) => f.level)).toEqual(['pass', 'pass'])
  })
})
