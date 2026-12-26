/**
 * `evidence-layer gather` - run the project's checks, all of them, the same
 * ones every time.
 *
 * The steps are the project's own list (`core/step-list.ts`), or the four the
 * zero-config plan knows when it has none. What this command adds is what the
 * core may not know - which report reader a name in the list stands for - and
 * the two things that make it fit a commit hook: one line instead of a log,
 * and an exit code that says whether a step failed.
 *
 * There is no `--skip`. Leaving a check out is a change to a file somebody
 * reviews, not a flag whoever is gathering passes (DEC-0015). An option this
 * command does not know is refused for the same reason: `--skip lint`, read
 * as nothing, would look like it had worked.
 *
 * Exit codes: 0 every step that ran passed - 1 a step failed (the bundle is
 * still written), or it could not gather - 2 bad usage, or a list that does
 * not read.
 */
import { summariseJUnit, summariseNodeTest, summarisePytest, summariseVitest } from '../adapters/test-reports'
import { EXIT, help, parseArgs, usage } from '../core/cli'
import { gatherEvidence, stepFailed } from '../core/gather'
import type { GatherResult, GatherStep, Summariser } from '../core/gather'
import { readStepList } from '../core/step-list'
import type { ListedStep, ReaderName } from '../core/step-list'

const HELP = `
evidence-layer gather [--base <ref>] [--head <ref>] [--out <file>] [--repo <path>] [--all] [--quiet]

Runs the project's checks and writes them as addressed artifact blocks, with
ready-made claims to cite them. The checks are the steps listed under
\`evidenceLayer.steps\` in package.json (or in evidence-layer.json where there
is no package.json); with no list, the project's lint, typecheck and test
scripts and a lockfile check.

  --base    the baseline ref (default: \`evidenceLayer.base\`)
  --head    the commit under review (default HEAD) - it has to be checked out
  --out     output file (default evidence.local.md - keep it out of git)
  --repo    repository root (default: current directory)
  --all     also run the steps marked "on": "ci"
  --quiet   print one line, and the end of a failed step's output

exit 0 = every step that ran passed, 1 = a step failed (the bundle is still
written) or could not gather, 2 = bad usage or a list that does not read
`

const OPTIONS = ['base', 'head', 'out', 'repo', 'all', 'quiet', 'help']
/** How much of a failed step's output \`--quiet\` prints: a test runner's own summary and the failure above it. */
const TAIL_LINES = 20

const READERS: Record<ReaderName, () => Summariser> = { vitest: summariseVitest, 'node-test': summariseNodeTest, pytest: summarisePytest }

/** A list entry as the gatherer takes it. A step left for CI stays in the plan with its reason, so the bundle says it did not run. */
export function toGatherStep(step: ListedStep, all: boolean): GatherStep {
  const { name, kind, command, reader, timeoutMs } = step
  return {
    name,
    kind,
    command,
    ...(timeoutMs !== undefined && { timeoutMs }),
    ...(reader !== undefined && { reader: typeof reader === 'string' ? READERS[reader]() : summariseJUnit(reader.junit) }),
    ...(step.on === 'ci' && !all && { skipReason: 'marked `"on": "ci"` - `--all` runs it' }),
  }
}

/**
 * The gather in one line, and the end of what each failed step printed. What
 * could make the line misleading is on it too: a step that did not run, a
 * tree with changes the commit does not have, a run that could not be sealed.
 */
export function quietReport(result: Pick<GatherResult, 'steps' | 'treeClean' | 'notSealedBecause'>, seconds: number): string {
  const failed = result.steps.filter(stepFailed)
  const outcome = (step: GatherResult['steps'][number]) => ('skipReason' in step ? 'not run' : stepFailed(step) ? 'FAILED' : 'ok')
  const notes = [
    ...(result.treeClean ? [] : ['the tree has changes that are not committed']),
    ...(result.notSealedBecause !== undefined ? ['not sealed: ' + result.notSealedBecause] : []),
  ]
  const line =
    'evidence ' + (failed.length > 0 ? 'FAILED' : 'ok') + ' in ' + seconds.toFixed(1) + 's: ' + result.steps.map((s) => s.name + ' ' + outcome(s)).join(', ') +
    notes.map((n) => ' - ' + n).join('')
  const tails = failed.flatMap((step) => {
    if ('skipReason' in step) return []
    const lines = step.output.trimEnd().split('\n')
    const shown = lines.slice(-TAIL_LINES)
    return ['', step.name + ', exit ' + step.exitCode + (step.stopped ? ' (' + step.stopped + ')' : '') + (shown.length < lines.length ? ', last ' + shown.length + ' lines' : '') + ':', ...shown]
  })
  return [line, ...tails].join('\n')
}

export async function run(argv: string[]): Promise<void> {
  const args = parseArgs(argv)
  if (args.help) help(HELP)
  const unknown = Object.keys(args).filter((key) => key !== '_' && !OPTIONS.includes(key))
  if (unknown.length > 0) console.error('unknown option: ' + unknown.map((k) => '--' + k).join(', '))
  if (unknown.length > 0 || (args._ as string[]).length > 0) usage(HELP)

  const text = (key: string): string | undefined => (typeof args[key] === 'string' ? args[key] : undefined)
  const repo = text('repo') ?? process.cwd()
  const read = readStepList(repo)
  if ('problems' in read) {
    console.error('the list of steps does not read, so nothing ran:\n' + read.problems.map((p) => '  ' + p).join('\n'))
    process.exit(EXIT.usage)
  }
  const base = text('base') ?? read.base
  if (base === undefined) {
    console.error('no baseline: pass --base, or set `evidenceLayer.base` in package.json')
    usage(HELP)
  }

  const quiet = args.quiet === true
  const started = performance.now()
  let result: GatherResult
  try {
    result = await gatherEvidence({
      repo,
      base,
      head: text('head'),
      out: text('out'),
      ...(read.list && { steps: read.list.steps.map((s) => toGatherStep(s, args.all === true)) }),
      ...(quiet && { log: () => {} }),
    })
  } catch (err) {
    console.error((err as Error).message)
    process.exit(EXIT.failed)
  }
  const failed = result.steps.filter(stepFailed).map((s) => s.name)
  if (quiet) console.log(quietReport(result, (performance.now() - started) / 1000))
  else if (failed.length > 0) console.error('failed: ' + failed.join(', ') + ' - the bundle records how')
  process.exit(failed.length > 0 ? EXIT.failed : EXIT.ok)
}
