/**
 * The unit of evidence, and the module both the gatherer and the claim linter
 * import.
 *
 * The claim it makes falsifiable: "I ran something, and I am pointing at the
 * specific thing I ran." An artifact block names the exact command, quotes its
 * output verbatim, records the exit code, and - since v2 - carries a stable id
 * so a claim can address it rather than merely sit near it.
 *
 * The grammar, in full:
 *
 *     (fence)artifact:tests-a3f91c@f8ae76a
 *     $ pnpm test
 *     Tests  71 passed (71)
 *     exit: 0
 *     (fence)
 *
 * A run that never reported a result says why on its exit line, so the reason
 * travels with the code instead of being guessed from it - `124` is only a
 * convention, and a real tool may exit 124 on its own:
 *
 *     exit: 124 (timeout)
 *     exit: 137 (killed SIGKILL)
 *     exit: 1 (overflow)
 *
 * A lint or test run may end its output with one work-summary line, the counts
 * that say whether it checked anything at all - exit 0 alone does not, because
 * a linter whose every file was ignored and a test run whose every test was
 * skipped both exit 0:
 *
 *     [SUMMARY lint: files=7 ignored=0 errors=0 warnings=0]
 *     [SUMMARY tests: passed=71 failed=0 skipped=0 todo=0]
 *
 * The fence is three backticks, or more when the output itself holds a run of
 * them - one longer than the longest, so nothing the command printed can close
 * the block early (`fenceFor`).
 *
 * `artifact` alone (no id) still parses - it is the pre-addressing grammar -
 * but it backs nothing: bare `VERIFIED`, the only thing that can cite such a
 * block, has been an error since `BARE_VERIFIED_CUTOVER` (`claims.ts`). It is
 * kept readable so that error can say which block sits below the claim. See
 * `claims.ts` for how a claim references an id, and why proximity alone used
 * to be the only check: a copied-in-the-wrong-place block passed it, because
 * proximity confirms a block exists nearby, not that it is the block the claim
 * is actually about.
 *
 * Rigid on purpose. Rigid is what makes it checkable by a script and re-runnable
 * by a human; a flexible grammar is a grammar nothing can check.
 */
import { createHash } from 'node:crypto'

export interface FencedBlock {
  /** The info string after the opening backticks, e.g. `artifact` or `ts`. */
  info: string
  /** 0-based line index of the opening fence. */
  start: number
  /** 0-based line index of the closing fence, or of the last line if unclosed. */
  end: number
  closed: boolean
  body: string[]
}

/**
 * Every fenced code block in a markdown document, in order.
 *
 * Fences are read by length, as CommonMark reads them: a block opened by
 * four backticks is closed only by a bare run of four or more, so a line of
 * three inside it - a test run printing a Markdown snippet - is output, not
 * the end of the block. Before 0.19.0 any line starting with three backticks
 * toggled a block, and such output broke its artifact block in two, or
 * planted a block of its own. Indentation is still not limited to three
 * spaces, so a fence inside a list item reads as it always has.
 */
export function findFencedBlocks(lines: string[]): FencedBlock[] {
  const blocks: FencedBlock[] = []
  let open: (FencedBlock & { fence: number }) | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (open) {
      const close = /^\s*(`{3,})\s*$/.exec(line)
      if (close && close[1]!.length >= open.fence) {
        const { fence: _fence, ...block } = open
        blocks.push({ ...block, end: i, closed: true })
        open = null
      } else {
        open.body.push(line)
      }
      continue
    }
    // A backtick fence's info string cannot itself hold a backtick - that
    // line is inline code, not a fence.
    const fence = /^\s*(`{3,})([^`]*)$/.exec(line)
    if (fence) open = { info: fence[2]!.trim(), start: i, end: i, closed: false, body: [], fence: fence[1]!.length }
  }
  if (open) {
    const { fence: _fence, ...block } = open
    blocks.push({ ...block, end: lines.length - 1 })
  }
  return blocks
}

/** A fence that no line of `body` can close: three backticks, or one more than the longest run in it. */
export function fenceFor(body: string): string {
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((run) => run.length))
  return '`'.repeat(Math.max(3, longest + 1))
}

/**
 * Line indexes that sit inside a fenced block.
 *
 * Prose rules must skip these. A review that quotes a bad example, or pastes a
 * diff containing the word "works", is not making that claim itself - and a
 * checker that cannot tell the difference gets switched off within a week.
 */
export function fencedLineNumbers(lines: string[]): Set<number> {
  const inside = new Set<number>()
  for (const block of findFencedBlocks(lines)) {
    for (let i = block.start; i <= block.end; i++) inside.add(i)
  }
  return inside
}

/**
 * `<kind>-<6 hex chars>`, e.g. `tests-a3f91c`. The hash is the address. The
 * kind says what sort of run it was, and since 0.20.0 the rules read it from
 * here (`artifactKind`) rather than guessing it again from the command.
 */
export const ARTIFACT_ID_RE = /^[a-z]+-[0-9a-f]{6}$/

/**
 * Why a run stopped before it reported a result: its own time limit, its own
 * output cap, or a signal from outside (the OOM killer, a user's `kill`).
 */
export type StopReason = 'timeout' | 'overflow' | `killed ${string}`

const STOP_REASON_RE = /^(?:timeout|overflow|killed [A-Z0-9]+)$/

/** The last line of an artifact block: `exit: 124 (timeout)`, or plain `exit: 0`. */
export function formatExitLine(exitCode: number, stopped?: StopReason): string {
  return 'exit: ' + exitCode + (stopped ? ' (' + stopped + ')' : '')
}

export interface ArtifactBlock extends FencedBlock {
  command: string
  exitCode: number
  /** The quoted output: every line between the `$ ` line and the exit line. */
  output: string
  /** Present when the exit line says the run was stopped before it finished. */
  stopped?: StopReason
  /** Present once the block has been addressed. Absent on the legacy `artifact` grammar. */
  id?: string
  /** Short commit prefix the id was computed against, when the block carries one. */
  commit?: string
}

const INFO_RE = /^artifact(?::([a-z]+-[0-9a-f]{6})(?:@([0-9a-f]{4,40}))?)?$/

/** Valid artifact blocks only: info string `artifact[:<id>[@<commit>]]`, `$ ` first, `exit: N` last. */
export function findArtifactBlocks(lines: string[]): ArtifactBlock[] {
  const found: ArtifactBlock[] = []
  for (const block of findFencedBlocks(lines)) {
    const info = INFO_RE.exec(block.info)
    if (!info || !block.closed) continue
    const firstIdx = block.body.findIndex((l) => l.trim() !== '')
    let lastIdx = block.body.length - 1
    while (lastIdx > firstIdx && block.body[lastIdx]!.trim() === '') lastIdx--
    const first = block.body[firstIdx]
    const last = firstIdx < lastIdx ? block.body[lastIdx] : undefined
    if (!first?.startsWith('$ ')) continue
    const exit = last ? /^exit:\s*(\d+)(?:\s+\(([^)]+)\))?$/.exec(last.trim()) : null
    if (!exit) continue
    // An unknown reason is not guessed at: the block does not parse, the same as
    // any other malformed exit line.
    if (exit[2] !== undefined && !STOP_REASON_RE.test(exit[2])) continue
    found.push({
      ...block,
      command: first.slice(2).trim(),
      output: block.body.slice(firstIdx + 1, lastIdx).join('\n'),
      exitCode: Number(exit[1]),
      ...(exit[2] !== undefined && { stopped: exit[2] as StopReason }),
      id: info[1],
      commit: info[2],
    })
  }
  return found
}

/**
 * The kind of run an artifact is: the kind half of its id when it has one,
 * otherwise what its command looks like. The id is where the gatherer wrote
 * down what it knew - that `npm run check` was the test step - and before
 * 0.20.0 every rule threw that away and classified the command text again,
 * so a test run under a command the patterns did not know was `cmd`, and
 * none of the test rules applied to it.
 */
export function artifactKind(artifact: { command: string; id?: string }): string {
  const declared = artifact.id?.slice(0, artifact.id.lastIndexOf('-'))
  // `cmd` is the gatherer saying it did not know, so the command's text is
  // still the best there is - and a later release may recognise a command an
  // earlier one gathered as `cmd`.
  return declared !== undefined && declared !== 'cmd' ? declared : classifyCommand(artifact.command)
}

/**
 * Classifies a command into the `<kind>` half of an artifact id, from its
 * text alone - what there is to go on for a block built by hand. It falls
 * back honestly to `cmd` rather than guessing; a gatherer that knows which
 * step it ran says so instead (`artifactId`'s `stepKind`).
 */
export function classifyCommand(command: string): string {
  const invocation = invocationText(command)
  // The non-Node names are here because `\btest\b` does not match inside
  // `pytest`, and a test run classified as `cmd` gets none of the test rules -
  // its success claims are never held to its counts.
  if (/\btsc\b|typecheck|\bmypy\b|\bpyright\b/i.test(invocation)) return 'types'
  if (/eslint|\blint\b|\bpylint\b|\bflake8\b|\bruff\b/i.test(invocation)) return 'lint'
  if (/git diff/i.test(invocation)) return 'diff'
  if (/git status/i.test(invocation)) return 'tree'
  if (/frozen-lockfile/i.test(invocation)) return 'lockfile'
  if (/\baudit\b/i.test(invocation)) return 'audit'
  if (/fingerprint/i.test(invocation)) return 'engine'
  if (/\btest\b|vitest|jest|mocha|\bpytest\b|\brspec\b|\bphpunit\b/i.test(invocation)) return 'tests'
  return 'cmd'
}

const QUOTED_TOKEN_RE = /^['"]/
const ENV_ASSIGNMENT_RE = /^[A-Za-z_]\w*=/
// A separator, or a file extension at the end: `src/lint/a.test.ts`, `tsconfig.json`.
const PATH_LIKE_RE = /[/\\]|\.[A-Za-z0-9]+$/
const SEGMENT_SEPARATORS = new Set(['&&', '||', ';', '|'])
// Programs whose first argument is the script that actually runs.
const INTERPRETERS = new Set(['node', 'python', 'python3', 'ruby', 'php', 'bun', 'deno'])
// What hands a segment on to the program that does the work: `pnpm run test`,
// `npx vitest`, `python -m pytest`.
const LAUNCHERS = new Set([...INTERPRETERS, 'pnpm', 'pnpx', 'npm', 'npx', 'yarn', 'bunx', 'run', 'exec', 'dlx'])
// A test runner, or a package script named after one (`test:unit`).
const TEST_RUNNER_RE = /^(?:test|vitest|jest|mocha|pytest|rspec|phpunit)(?::\S+)?$/i

/** `vendor/bin/phpunit` -> `phpunit`, `node_modules/nuxt/bin/nuxt.mjs` -> `nuxt`. */
function programName(token: string): string {
  return (token.split(/[/\\]/).pop() ?? token).replace(/\.[A-Za-z0-9]+$/, '')
}

/**
 * The part of a command line that says what runs - programs, subcommands and
 * flags - without the arguments it was given: paths, quoted strings, and
 * `NAME=value` environment assignments. A lint run over `src/typecheck.ts` is a
 * lint run; matched against the whole line it was classified `types`, and a
 * test run over `src/lint/` was classified `lint` - which also exempted its
 * success claims from the test rules.
 *
 * A program named by its path (`vendor/bin/phpunit`), and the script an
 * interpreter runs (`node node_modules/eslint/bin/eslint.js`), are what runs,
 * so they keep their base name.
 *
 * Once a segment reaches a test runner, the rest of that segment is the
 * runner's arguments, path-like or not: `pnpm test eslint` filters to the
 * `eslint/` directory and `pnpm test -t lint` to tests named lint, and both
 * read as lint runs - whose rules then rejected every success claim on their
 * test summary. Only a test runner's: after any other program a path-free word
 * is how the kind is told - `nuxt typecheck`, `git diff`, `install
 * --frozen-lockfile`.
 */
function invocationText(command: string): string {
  const words: string[] = []
  let programNext = true
  let scriptNext = false
  // Still reading the segment's program and what launches it, flags included.
  let runnerNext = true
  let runnerArguments = false
  const read = (word: string) => {
    if (runnerArguments) return
    words.push(word)
    if (!runnerNext) return
    if (TEST_RUNNER_RE.test(word)) runnerArguments = true
    else if (!LAUNCHERS.has(word) && !word.startsWith('-')) runnerNext = false
  }
  for (const token of command.match(/'[^']*'|"(?:[^"\\]|\\.)*"|\S+/g) ?? []) {
    if (SEGMENT_SEPARATORS.has(token)) {
      words.push(token)
      programNext = true
      scriptNext = false
      runnerNext = true
      runnerArguments = false
    }
    else if (QUOTED_TOKEN_RE.test(token) || ENV_ASSIGNMENT_RE.test(token)) {
      scriptNext = false
    }
    else if (programNext || (scriptNext && PATH_LIKE_RE.test(token))) {
      const name = programName(token)
      read(name)
      scriptNext = programNext && INTERPRETERS.has(name)
      programNext = false
    }
    else {
      scriptNext = false
      if (!PATH_LIKE_RE.test(token)) read(token)
    }
  }
  return words.join(' ')
}

export type WorkKind = 'lint' | 'tests'

/** The counts a lint or test run reports about itself. Keys depend on the kind. */
export interface WorkSummary {
  kind: WorkKind
  counts: Record<string, number>
}

/** Which keys each kind's summary must carry, in the order they are written. */
export const WORK_SUMMARY_KEYS: Record<WorkKind, readonly string[]> = {
  lint: ['files', 'ignored', 'errors', 'warnings'],
  tests: ['passed', 'failed', 'skipped', 'todo'],
}

const WORK_SUMMARY_RE = /^\[SUMMARY (lint|tests): ([^\]]*)\]$/

/** One work-summary line, e.g. `[SUMMARY lint: files=7 ignored=0 errors=0 warnings=0]`. */
export function formatWorkSummary(kind: WorkKind, counts: Record<string, number>): string {
  return '[SUMMARY ' + kind + ': ' + WORK_SUMMARY_KEYS[kind].map((k) => k + '=' + (counts[k] ?? 0)).join(' ') + ']'
}

/**
 * The work summary in a run's output, or `null` when there is none or it is
 * malformed. Only the last non-blank line counts: the producer appends it after
 * the tool has finished, so a summary-shaped line the tool itself printed
 * earlier (a test that echoes one) cannot stand in for the run's own.
 */
export function parseWorkSummary(output: string): WorkSummary | null {
  const line = output
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1)
  const match = line ? WORK_SUMMARY_RE.exec(line) : null
  if (!match) return null
  const [, kind, body] = match
  const counts: Record<string, number> = {}
  for (const [, key, value] of body!.matchAll(/(\w+)=(\d+)/g)) counts[key!] = Number(value)
  if (!WORK_SUMMARY_KEYS[kind as WorkKind].every((k) => k in counts)) return null
  return { kind: kind as WorkKind, counts }
}

/**
 * How much a lint or test run actually checked, from its summary: files that
 * were linted rather than ignored, or tests that ran and passed.
 */
export function workDone(summary: WorkSummary): number {
  const c = summary.counts
  return summary.kind === 'lint' ? c.files! - c.ignored! : c.passed!
}

/**
 * The address. Deterministic: the same command, at the same commit, with the
 * same output, always yields the same id - which is what makes id equality a
 * real check rather than a random label.
 *
 * The full commit and the full output go into the hash so the id is globally
 * unambiguous; only a short, readable prefix of each is displayed or stored
 * next to it in the fence, because that is the part a human verifies by eye.
 *
 * `stepKind` is what the gatherer knows the run to be - `tests` for its test
 * step - used for the kind half when the command's text says nothing. With
 * `declared` it is used whatever the text says: the project wrote the kind
 * down in its own list of steps, where `pnpm test:types` is a typecheck
 * however much it reads like a test run.
 */
export function artifactId(command: string, commit: string, output: string, stepKind?: string, declared = false): string {
  const hash = createHash('sha256').update(command + '\0' + commit + '\0' + output).digest('hex')
  return (declared && stepKind !== undefined ? stepKind : commandKind(command, stepKind)) + '-' + hash.slice(0, 6)
}

/**
 * The kind an artifact gets: what the command is recognised as, and only
 * when it is not recognised at all, the kind of the step that ran it. In
 * that order on purpose. A project whose lint step runs its typechecker has
 * one run, and it is a typecheck - named after the step it would be two
 * artifacts with one output, and "lint reports no violations" over `tsc`.
 */
export function commandKind(command: string, stepKind?: string): string {
  const recognised = classifyCommand(command)
  return recognised === 'cmd' && stepKind !== undefined ? stepKind : recognised
}

/**
 * Renders one artifact block.
 *
 * Long output is truncated from the middle rather than the end: the last lines
 * of a test run are the ones that say whether it passed. The id, when given, is
 * computed from the *untruncated* output, so trimming the display never changes
 * the address a claim points at.
 */
export function formatArtifact(
  command: string,
  output: string,
  exitCode: number,
  opts: { id?: string; commit?: string; maxLines?: number; stopped?: StopReason } = {},
): string {
  const maxLines = opts.maxLines ?? 40
  const lines = output.replace(/\r\n/g, '\n').split('\n')
  const body =
    lines.length <= maxLines
      ? lines
      : [
          ...lines.slice(0, Math.ceil(maxLines / 2)),
          '[... ' + (lines.length - maxLines) + ' lines omitted ...]',
          ...lines.slice(-Math.floor(maxLines / 2)),
        ]
  const info = opts.id ? 'artifact:' + opts.id + (opts.commit ? '@' + opts.commit.slice(0, 7) : '') : 'artifact'
  // Longer than any backtick run in what it quotes, so quoted output that
  // prints a fence of its own stays inside the block.
  const fence = fenceFor([command, ...body].join('\n'))
  return [fence + info, '$ ' + command, ...body, formatExitLine(exitCode, opts.stopped), fence].join('\n')
}
