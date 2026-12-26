/**
 * The project's own list of steps, read from its files.
 *
 * The claim it makes falsifiable: "these are the checks this project runs."
 * The list is data in a reviewed file, so what runs is not decided by whoever
 * happens to be gathering, and a check that was dropped is a line in a diff.
 *
 *     package.json  { "evidenceLayer": { "base": "origin/main", "steps": [ ... ] } }
 *
 * A project with no `package.json` puts the same object in
 * `evidence-layer.json`. Steps in both is an error rather than a merge: two
 * lists means nobody can say which one ran.
 *
 * Everything here refuses rather than guesses. An unknown field, a repeated
 * name or a kind this package keeps for itself is a problem said by name,
 * because the alternative - a typo that makes a step quietly not run - reads
 * exactly like a project whose checks all pass.
 *
 * It is JSON and not a module on purpose. The gate reads it at session start
 * and `governance` on every run, and neither may execute a project's code to
 * learn what the project's checks are.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isRecord } from './json'
import { PACKAGE_KINDS } from './kinds'

/** Where a project without a `package.json` keeps its list. */
export const STEP_LIST_FILE = 'evidence-layer.json'

/** The report readers a list can name. `src/commands/gather.ts` maps each to its adapter; the core knows no report format. */
export const READER_NAMES = ['vitest', 'node-test', 'pytest'] as const
export type ReaderName = (typeof READER_NAMES)[number]

/** One entry of `evidenceLayer.steps`. */
export interface ListedStep {
  /** Which step it is - unique in the list. */
  name: string
  /** Which rules a claim over it is held to: one of the five kinds with rules, or a word of the project's own. */
  kind: string
  command: string
  /** Where a `tests` step's counts are read from. */
  reader?: ReaderName | { junit: string | string[] }
  timeoutMs?: number
  /** Runs only when the caller asks for the whole list (`gather --all`). */
  on?: 'ci'
  /** For whoever reads the list. Never printed. */
  why?: string
}

/** What the project's files say: a base, a list, both, neither - or what is wrong with them. */
export type StepListRead = { problems: string[] } | { base?: string; list?: { file: string; steps: ListedStep[] } }

const NAME_RE = /^[a-z][a-z0-9-]*$/
// An id's kind half is letters only - see ARTIFACT_ID_RE.
const KIND_RE = /^[a-z]+$/
/** Names the gatherer gives its own sections. A step under one would be two things with one name on the seal. */
const TAKEN_NAMES = ['diff', 'uncommitted', 'tree']
const FIELDS = ['name', 'kind', 'command', 'reader', 'timeoutMs', 'on', 'why']
/** The longest delay a Node timer keeps; past it, `setTimeout` fires at once. */
const MAX_TIMEOUT_MS = 2_147_483_647

/** What a step is called in a message: by its place, and its name when it has one. */
const label = (step: unknown, i: number): string =>
  'step ' + (i + 1) + (isRecord(step) && typeof step.name === 'string' ? ' (`' + step.name + '`)' : '')

/**
 * What is wrong with the names, kinds and commands of a list of steps - the
 * part a list in a file and an array passed to `gatherEvidence` are both held
 * to. Empty when nothing is.
 */
export function stepProblems(steps: readonly unknown[]): string[] {
  const problems: string[] = []
  const seen = new Set<string>()
  if (steps.length === 0) problems.push('the list of steps is empty - a gather that runs nothing is not evidence')
  steps.forEach((step, i) => {
    const at = label(step, i)
    if (!isRecord(step)) {
      problems.push(at + ' is not an object')
      return
    }
    const { name, kind, command } = step
    if (typeof name !== 'string' || !NAME_RE.test(name)) {
      problems.push(at + ' needs a `name` of lower-case letters, digits and hyphens, starting with a letter')
    } else {
      if (TAKEN_NAMES.includes(name)) problems.push(at + ' uses a name this package gives its own sections: ' + TAKEN_NAMES.join(', '))
      if (seen.has(name)) problems.push(at + ' repeats a name - each step needs its own')
      seen.add(name)
    }
    if (typeof kind !== 'string' || !KIND_RE.test(kind)) problems.push(at + ' needs a `kind` of lower-case letters only, such as `tests` or `package`')
    else if (PACKAGE_KINDS.includes(kind)) problems.push(at + ' uses a kind this package keeps for itself: ' + PACKAGE_KINDS.join(', '))
    if (typeof command !== 'string' || command.trim() === '' || /[\r\n]/.test(command)) problems.push(at + ' needs a `command`: one line, not empty')
  })
  return problems
}

/** What is wrong with the fields only a list in a file has. */
function fieldProblems(step: unknown, i: number): string[] {
  if (!isRecord(step)) return []
  const at = label(step, i)
  const problems: string[] = []
  const unknown = Object.keys(step).filter((key) => !FIELDS.includes(key))
  if (unknown.length > 0) problems.push(at + ' has a field this version does not know: ' + unknown.join(', ') + '. Known: ' + FIELDS.join(', '))
  if (step.reader !== undefined) {
    if (!isReader(step.reader)) problems.push(at + ' needs a `reader` that is ' + READER_NAMES.map((r) => '"' + r + '"').join(', ') + ' or { "junit": path }')
    else if (step.kind !== 'tests') problems.push(at + ' has a `reader`, which only a step of kind `tests` can use')
  }
  if (step.timeoutMs !== undefined && !(Number.isSafeInteger(step.timeoutMs) && (step.timeoutMs as number) > 0 && (step.timeoutMs as number) <= MAX_TIMEOUT_MS)) {
    problems.push(at + ' needs a `timeoutMs` that is a whole number of milliseconds above 0')
  }
  if (step.on !== undefined && step.on !== 'ci') problems.push(at + ' has an `on` other than "ci", the only value there is')
  if (step.why !== undefined && typeof step.why !== 'string') problems.push(at + ' needs a `why` that is text')
  return problems
}

function isReader(value: unknown): boolean {
  if (typeof value === 'string') return (READER_NAMES as readonly string[]).includes(value)
  if (!isRecord(value) || Object.keys(value).join() !== 'junit') return false
  const paths = Array.isArray(value.junit) ? value.junit : [value.junit]
  return paths.length > 0 && paths.every((p) => typeof p === 'string' && p.trim() !== '')
}

/** The `evidenceLayer` object of one file, `undefined` when the file or the object is not there. */
function readBlock(root: string, file: string, pick: (json: Record<string, unknown>) => unknown): { problem: string } | { block?: Record<string, unknown> } {
  const path = join(root, file)
  if (!existsSync(path)) return {}
  let json: unknown
  try {
    json = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return { problem: file + ' is not valid JSON' }
  }
  if (!isRecord(json)) return { problem: file + ' does not hold an object' }
  const block = pick(json)
  if (block === undefined) return {}
  return isRecord(block) ? { block } : { problem: '`evidenceLayer` in ' + file + ' is not an object' }
}

/** Reads the project's list, or says everything that is wrong with it at once. */
export function readStepList(root: string): StepListRead {
  const manifest = readBlock(root, 'package.json', (json) => json.evidenceLayer)
  const own = readBlock(root, STEP_LIST_FILE, (json) => json)
  const broken = [manifest, own].flatMap((read) => ('problem' in read ? [read.problem] : []))
  if (broken.length > 0) return { problems: broken }

  const inManifest = 'block' in manifest ? manifest.block : undefined
  const inOwn = 'block' in own ? own.block : undefined
  if (inOwn && inOwn.steps === undefined) return { problems: [STEP_LIST_FILE + ' has no `steps`'] }
  if (inOwn && inManifest?.steps !== undefined) {
    return { problems: ['there are steps in both package.json and ' + STEP_LIST_FILE + ' - keep one list'] }
  }

  const [file, block] = inOwn ? [STEP_LIST_FILE, inOwn] : ['package.json', inManifest]
  if (!block) return {}
  const problems: string[] = []
  const { base, steps } = block
  if (base !== undefined && (typeof base !== 'string' || base.trim() === '')) problems.push('`base` in ' + file + ' is not the name of a ref')
  if (steps !== undefined) {
    if (!Array.isArray(steps)) problems.push('`steps` in ' + file + ' is not a list')
    else problems.push(...[...stepProblems(steps), ...steps.flatMap(fieldProblems)].map((p) => file + ': ' + p))
  }
  if (problems.length > 0) return { problems }
  return {
    ...(typeof base === 'string' && { base: base.trim() }),
    ...(steps !== undefined && { list: { file, steps: steps as ListedStep[] } }),
  }
}
