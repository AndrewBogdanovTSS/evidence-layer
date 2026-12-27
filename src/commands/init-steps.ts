/**
 * `evidence-layer init steps` - writes a first list of steps from what the
 * project already runs, so that adopting `gather` is editing a list rather
 * than writing a script.
 *
 * It proposes only what it can see: the scripts named `lint`, `typecheck` and
 * `test`, and a pnpm lockfile. Everything a project has beyond that is its own
 * to add, which is the point of the list. It never touches a list that is
 * already there, and never runs at install time - the reasons `init.ts` gives
 * for the hooks hold here too.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EXIT } from '../core/cli'
import { packageManagerFor } from '../core/gather-command'
import { planStepsDefault } from '../core/gather'
import { isRecord } from '../core/json'
import { gitCapture } from '../core/proc'
import { STEP_LIST_FILE, readStepList } from '../core/step-list'
import type { ListedStep, ReaderName } from '../core/step-list'

const KIND: Record<string, string> = { lint: 'lint', typecheck: 'types', lockfile: 'lockfile', test: 'tests' }

/** Which reader fits the project's test script: the runner it names, or a dependency on vitest. `undefined` when neither says. */
export function readerFor(script: string, dependencies: readonly string[]): ReaderName | undefined {
  if (/\bnode\b.*\s--test\b/.test(script)) return 'node-test'
  if (/\b(?:vitest|vp test)\b/.test(script)) return 'vitest'
  return dependencies.includes('vitest') && !/\b(?:jest|mocha|ava|tap)\b/.test(script) ? 'vitest' : undefined
}

/** The steps the zero-config plan would run in this project, as a list - without the ones it would skip. */
export function proposeSteps(repo: string, manifest: Record<string, unknown>): ListedStep[] {
  const names = (value: unknown): string[] => (isRecord(value) ? Object.keys(value) : [])
  const scripts = isRecord(manifest.scripts) ? manifest.scripts : {}
  const plan = planStepsDefault([], [], {
    scripts: Object.keys(scripts),
    packageManager: packageManagerFor(repo) ?? 'npm',
    hasLockfile: existsSync(join(repo, 'pnpm-lock.yaml')),
  })
  const reader = readerFor(typeof scripts.test === 'string' ? scripts.test : '', [...names(manifest.dependencies), ...names(manifest.devDependencies)])
  return plan
    .filter((step) => step.skipReason === undefined)
    .map((step) => ({ name: step.name, kind: KIND[step.name]!, command: step.command, ...(step.name === 'test' && reader && { reader }) }))
}

export function runInitSteps(repo: string, dryRun: boolean): never {
  const stop = (message: string): never => {
    console.error(message + ' - nothing was written')
    process.exit(EXIT.usage)
  }
  const path = join(repo, 'package.json')
  if (!existsSync(path)) stop('there is no package.json here to read scripts from; list the steps by hand in ' + STEP_LIST_FILE)
  const read = readStepList(repo)
  if ('problems' in read) return stop(read.problems.join('\n'))
  if (read.list) stop('there is already a list of ' + read.list.steps.length + ' steps in ' + read.list.file)

  const text = readFileSync(path, 'utf8')
  const manifest = JSON.parse(text) as Record<string, unknown>
  const steps = proposeSteps(repo, manifest)
  if (steps.length === 0) stop('package.json has no `lint`, `typecheck` or `test` script and there is no pnpm-lock.yaml, so there is nothing to propose')
  // `origin/HEAD` is what a clone was told the default branch is; a repository
  // made with `git init` has none, and `origin/main` is the likelier guess.
  const base = read.base ?? gitCapture(['rev-parse', '--abbrev-ref', 'origin/HEAD'], repo) ?? 'origin/main'
  const block = { ...(isRecord(manifest.evidenceLayer) ? manifest.evidenceLayer : {}), base, steps }
  if (dryRun) {
    console.log('would add to ' + path + ':\n\n' + JSON.stringify({ evidenceLayer: block }, null, 2))
    process.exit(EXIT.ok)
  }
  const indent = /^[{[]\r?\n([ \t]+)/.exec(text)?.[1] ?? '  '
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  writeFileSync(path, (JSON.stringify({ ...manifest, evidenceLayer: block }, null, indent) + '\n').replace(/\n/g, eol), 'utf8')
  console.log('wrote ' + steps.length + ' steps to ' + path + ': ' + steps.map((s) => s.name).join(', '))
  console.log('run them with `evidence-layer gather`, and keep evidence.local.md out of git')
  process.exit(EXIT.ok)
}
