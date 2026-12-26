/**
 * `evidence-layer gather` and `init steps` as a project runs them: the built
 * executable, in a repository that lists its own steps.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { proposeSteps, readerFor } from '../src/commands/init-steps'
import { budget } from './helpers/budget'
import { printAndExit } from './helpers/gather'
import { sh, tempRepo } from './helpers/git'

const BIN = fileURLToPath(new URL('../dist/bin/evidence-layer.mjs', import.meta.url))
const cli = (cwd: string, ...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8' })
  return { status, stdout, stderr }
}
const listing = (steps: unknown[], more: Record<string, unknown> = {}) =>
  tempRepo('el-gather-cli-', { '.gitignore': 'evidence.local.md\n', 'package.json': JSON.stringify({ evidenceLayer: { base: 'HEAD', steps, ...more } }) })

describe('evidence-layer gather', () => {
  const ok = { name: 'package', kind: 'package', command: printAndExit() }

  it('gathers from the list with no argument at all, and prints one line under --quiet', () => {
    const dir = listing([ok, { ...ok, name: 'browser', on: 'ci' }])
    const quiet = cli(dir, 'gather', '--quiet')
    expect(quiet.stdout).toMatch(/^evidence ok in \d+\.\ds: package ok, browser not run\n$/)
    expect(quiet).toMatchObject({ status: 0, stderr: '' })
    expect(readFileSync(join(dir, 'evidence.local.md'), 'utf8')).toContain('_Not run: marked `"on": "ci"` - `--all` runs it._')
    expect(cli(dir, 'gather', '--quiet', '--all').stdout).toContain('browser ok')
  }, budget(30_000))

  it('exits 1 when a step failed, with the bundle written, and says which', () => {
    const dir = listing([ok, { name: 'size', kind: 'size', command: printAndExit('too big', 1) }])
    const failed = cli(dir, 'gather')
    expect(failed.status).toBe(1)
    expect(failed.stderr).toContain('failed: size - the bundle records how')
    expect(readFileSync(join(dir, 'evidence.local.md'), 'utf8')).toContain('**Claim**: Step `size` exits 1.')
  }, budget(30_000))

  it('exits 2 and runs nothing on a list that does not read, an option it does not know, or no baseline', () => {
    const dir = listing([{ ...ok, kind: 'cmd' }])
    expect(cli(dir, 'gather')).toMatchObject({ status: 2, stderr: expect.stringContaining('step 1 (`package`) uses a kind this package keeps for itself') })
    const good = listing([ok], { base: undefined })
    expect(cli(good, 'gather', '--base', 'HEAD', '--skip', 'package')).toMatchObject({ status: 2, stderr: expect.stringContaining('unknown option: --skip') })
    expect(cli(good, 'gather')).toMatchObject({ status: 2, stderr: expect.stringContaining('no baseline') })
    expect(existsSync(join(good, 'evidence.local.md'))).toBe(false)
  }, budget(30_000))

  it('gathers a project with no package.json from evidence-layer.json - no script of its own', () => {
    const dir = tempRepo('el-gather-cli-', {
      '.gitignore': 'evidence.local.md\nreports/\n',
      'app.py': 'x = 1\n',
      // Stands in for `pytest --junitxml=reports/junit.xml`.
      'evidence-layer.json': JSON.stringify({
        base: 'HEAD',
        steps: [
          {
            name: 'suite',
            kind: 'tests',
            command: `node -e "fs.mkdirSync('reports',{recursive:true});fs.writeFileSync('reports/junit.xml','<testsuite><testcase name=\\'a\\'/><testcase name=\\'b\\'/></testsuite>')"`,
            reader: { junit: 'reports/junit.xml' },
          },
        ],
      }),
    })
    const run = cli(dir, 'gather', '--quiet')
    expect(run.stdout + run.stderr).toMatch(/^evidence ok in .*: suite ok\n$/)
    expect(readFileSync(join(dir, 'evidence.local.md'), 'utf8')).toContain('Test step `suite` ran 2 passing tests and reports no failures.')
  }, budget(30_000))
})

describe('evidence-layer init steps', () => {
  it('writes a list the gather then runs, keeping the rest of package.json as it was', () => {
    const manifest = { name: 'x', scripts: { test: 'node --test', build: 'tsc' }, evidenceLayer: { gather: 'npm run evidence' } }
    const dir = tempRepo('el-init-steps-', { 'package.json': JSON.stringify(manifest, null, 4) + '\n', 'a.test.js': "require('node:test')('a', () => {})\n", '.gitignore': 'evidence.local.md\n' })
    expect(cli(dir, 'init', 'steps', '--dry-run').stdout).toContain('"reader": "node-test"')
    expect(readFileSync(join(dir, 'package.json'), 'utf8')).not.toContain('steps')
    expect(cli(dir, 'init', 'steps').status).toBe(0)
    const text = readFileSync(join(dir, 'package.json'), 'utf8')
    expect(text).toContain('\n    "name": "x"')
    expect(JSON.parse(text)).toEqual({
      ...manifest,
      evidenceLayer: { gather: 'npm run evidence', base: 'origin/main', steps: [{ name: 'test', kind: 'tests', command: 'npm test', reader: 'node-test' }] },
    })
    sh(dir, 'commit', '-qam', 'steps')
    expect(cli(dir, 'gather', '--base', 'HEAD', '--quiet').stdout).toContain('test ok')
    expect(cli(dir, 'init', 'steps')).toMatchObject({ status: 2, stderr: expect.stringContaining('already a list of 1 steps') })
  }, budget(30_000))

  it('proposes the scripts that exist and the lockfile, and a reader only when the runner is known', () => {
    const dir = tempRepo('el-init-steps-', { 'pnpm-lock.yaml': '', 'package.json': '{}' })
    expect(proposeSteps(dir, { scripts: { lint: 'eslint .', typecheck: 'tsc', deploy: 'x' } }).map((s) => [s.name, s.kind, s.command])).toEqual([
      ['lint', 'lint', 'pnpm lint'],
      ['typecheck', 'types', 'pnpm typecheck'],
      ['lockfile', 'lockfile', 'pnpm install --frozen-lockfile --lockfile-only'],
    ])
    expect([readerFor('vitest run', []), readerFor('vp test', []), readerFor('node --test', []), readerFor('npm run unit', ['vitest']), readerFor('jest', ['vitest']), readerFor('make test', [])]).toEqual([
      'vitest', 'vitest', 'node-test', 'vitest', undefined, undefined,
    ])
  })

  it('writes nothing where there is no package.json, or nothing to propose', () => {
    expect(cli(tempRepo('el-init-steps-', { 'app.py': '' }), 'init', 'steps')).toMatchObject({ status: 2, stderr: expect.stringContaining('evidence-layer.json') })
    expect(cli(tempRepo('el-init-steps-', { 'package.json': '{}' }), 'init', 'steps')).toMatchObject({ status: 2, stderr: expect.stringContaining('nothing to propose') })
  }, budget(30_000))
})
