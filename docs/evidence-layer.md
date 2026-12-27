# The evidence layer

Commands that each turn one kind of claim into something that could be proved
wrong, one that checks whether anything runs them, a runtime gate that runs
them when an agent says it is done, and a journal that gives the whole layer a
clock. The README lists them.

None of the checking logic is specific to any one project. It is four layers:
a portable core under [`src/core/`](../src/core) that knows only markdown, git
and `package.json`; two adapters under [`src/adapters/`](../src/adapters), the
only files allowed to know a stack - Node's test reporters in one, the report
formats a test step leaves behind in the other; one file per agent host under
[`src/hosts/`](../src/hosts), which speaks that host's hook protocol and
nothing else; and the consuming project's own config, which is not a schema
file but the arguments its wrapper scripts pass in. This repository's
[`scripts/`](../scripts) is the worked example of that last layer, and
[`README.md`](../README.md) is the portability contract.

This page is the reasoning. The runnable version is
[`examples/plain-node-project/README.md`](../examples/plain-node-project/README.md):
a project with one function and three tests, where every check below can be
watched firing against files you can read in a minute. And
[`using-it.md`](using-it.md) is the order of work in a project of your own:
what to set up once, what to do on each change, and what to do when a check
fails.

**The rule every check below is graded against**: the honest path has to be
cheaper than the convenient one - fewer tokens, fewer separate decisions, less
distance from the trajectory you are already on. Measured, not assumed: a
grounded review costs 2.16x the characters of an unbacked one in its findings
section ([`docs/phase0-audit.md`](phase0-audit.md)), which is why addressing an artifact
(below) ships with a skeleton generator and would not ship without one.

## Why

This package enforces the thing it cares most about. The boundary between the
portable core and everything else is not a convention here -
[`test/boundary.test.ts`](../test/boundary.test.ts) fails the build when
anything under `src/core/` imports something that is neither a Node builtin nor
one of its own siblings, for the reason its header gives:

> a layer separation enforced by good intentions is worth nothing

Everything else ran on trust. The README asserted a test count, a build size and
a set of pinned versions; all were true when written, and none had a clock. A
review of a change here could assert anything at all about what it had read and
what it had run, in prose that reads identically whether or not any of it
happened.

The gap between those two states is the whole subject. A claim is worth something
when you can name, in advance, what would prove it wrong. **Falsifiable** does not
mean fragile or fake-able; it means testable. A claim that survives every possible
observation is not strong, it is empty.

## The tour

Run these in order. Each takes seconds.

### 1. `pnpm check:docs` - does the README still tell the truth?

The smallest possible version of the whole idea, and the one with no AI anywhere
in the story. A README is a pile of assertions written once and trusted forever.
This checks them: the test count in the README against the suite the runner
actually reports, the engine range against `package.json`, the "zero runtime
dependencies" claim against the dependency list, the documented commands
against the CLI's own `--help`, every relative link against the filesystem,
and the action release the README and the example's workflow pin against the
package's version - a ref written once keeps recommending the release it was
written in, so `pnpm release` rewrites it and this fails when it was not.

Watch the command row when `dist/` is not on disk. It reports `unverifiable` -
not a pass. **Five outcomes, never two.** A checker that reports success when it
could not run manufactures confidence out of nothing.

Then try this, because a check nobody has seen fail is indistinguishable from a
check that cannot fail: change the test count in the README's "The suite is **N
tests**" sentence by one and run it again.

Note where this script lives: [`scripts/check-docs.ts`](../scripts/check-docs.ts),
not in the package. Every claim it makes is a fact about *this* repository, and
a fact about one repository has no business inside a package that claims to
work on any of them.

Its sibling [`scripts/check-deps.ts`](../scripts/check-deps.ts) (`pnpm
check:deps`) makes the same kind of claim about the other direction: not "does
the README match the package," but "is every dependency the package declares
actually used." It never reports an `error`, only `pass` or `warning` - "no
textual reference found" is a heuristic over free text, weaker evidence than a
command that actually failed, so the honest ceiling on its own confidence is a
warning, not a build-breaking claim.

### 2. The check only you can write

There is a slot here, and this package deliberately does not fill it.

"The refactor is behaviour-preserving" is one of the most common sentences in
software and one of the least backed, because backing it by hand is tedious.
Backing it by machine is one command - but *which* command is a fact about your
project, not about Node. The repository this package was extracted from replayed
three recorded games through its engine and compared them against stored
fingerprints. Yours will be something else: a golden-file diff, a schema
snapshot, a size budget, a contract test.

Whatever it is, it belongs in your `scripts/`, it reports the same five levels,
and it exits by the same contract. What this package gives you is the plumbing
to make it fit - `run`, `capture`, `report`, `exitCodeFor`, `formatArtifact`,
`artifactId` - so the check you write is a dozen lines of your own facts rather
than a dozen lines of argument parsing and output formatting.

Then put its command on the project's list of steps (step 3), under a kind of
your own. From there it is sealed with the rest, and a claim can cite it.

The moment a check like that is smuggled into `src/core/`, the package stops
being portable and starts being one project's tooling with a wider README.

### 3. `evidence-layer gather --base <ref>` - gather before you write

Runs the diff summary and the project's checks, and writes them into `evidence.local.md` as artifact blocks a review
can cite - alongside the working tree's own `git status`, reported for the
same reason the guard below exists: the checks read the tree as it
sits, not the diff, so anything sitting on top of the reviewed commit
shaped their result without ever appearing in it.

The checks are the project's own list, `evidenceLayer.steps` in `package.json`
(or `steps` in `evidence-layer.json`, where there is no `package.json`):

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | yes | Which step it is. Unique, lower-case letters, digits and hyphens. `diff`, `uncommitted` and `tree` are taken |
| `kind` | yes | Which rules a claim over it is held to: `lint`, `types`, `tests`, `lockfile`, `audit`, or a word of the project's own, in lower-case letters. `cmd`, `diff`, `tree` and `engine` are taken |
| `command` | yes | One command line |
| `reader` | no | Where a `tests` step's counts are read from: `vitest`, `node-test`, `pytest`, or `{ "junit": path }` |
| `timeoutMs` | no | Default 300 000 |
| `on` | no | `"ci"`: the step runs only under `--all`, and the bundle says so when it did not |
| `why` | no | For whoever reads the list. Never printed |

A field the version does not know, a repeated name or a kind that is taken
stops the gather before anything runs, with exit 2: a typo must not become a
step that quietly does not run. `--base` falls back to `evidenceLayer.base`.
With no list, the plan is what an ordinary Node project already has names for:
its `lint`, `typecheck` and `test` scripts and a pnpm lockfile check. `init
steps` writes that plan down as a first list. `--quiet` prints one line and the
last 20 lines of each failed step, for a commit hook
([DEC-0015](decisions/0015-a-project-lists-its-own-steps.md)).

Two more sections are opt-in, and only for a script that calls
`gatherEvidence` with the default plan, because neither makes
the same kind of claim as the rest of the bundle: a coverage summary, parsed
out of whatever the test step already printed if you supply a parser (see
`adapters/node-default`'s `parseCoverageSummary` for the one reporter format
recognised out of the box); and `audit: true`, which runs `pnpm
audit` and labels it point-in-time, because unlike a lint violation or a
failing test, a fresh advisory against an unpinned transitive dependency can
appear with no code change at all.

The problem this solves is not dishonesty. Anyone writing a review - person or
model - reliably uses evidence already in front of them and unreliably chooses to
go and get it halfway through composing a sentence. Gathering is off the path
they are on. So run it first, with something that is not the reviewer.

It refuses to run if the working tree is not at the commit you asked about,
because evidence gathered at the wrong commit describes a different codebase than
the review does.

What it calls the change is everything those steps read: the commits since the
branches diverged, plus every uncommitted edit and untracked file on top of
them - never the review or the bundle. A scoped lint or test gate is handed all
of it (`changedFiles`; the commits' part alone is `committedFiles`). The diff
block keeps describing the commits, so its id does not move with the working
tree; edits to tracked files get a `## uncommitted` block of their own (`git
diff --stat HEAD`), and new files are in the working-tree block. Sample quotes
are read at the reviewed commit, where `receipt` checks them, so only committed
files get one.

Each step runs under a timeout, 300 seconds unless `timeoutMs` says otherwise -
one number for every step, or one per step (`{ test: 900_000 }`). A step past
it is recorded as stopped, never as a result.

Exit 0 says a command ended, not that it checked anything: a linter whose
every file was ignored and a suite whose every test was skipped both exit 0.
So the gatherer ends a lint or test block with one work-summary line -
`[SUMMARY tests: passed=71 failed=0 skipped=0 todo=0]` - when it is given a
summariser for that step (`summaries: { test: summariseNodeTest() }`;
`evidence-layer/adapters/test-reports` reads JUnit XML, pytest's closing line,
vitest's and `node --test`'s totals). The line has one writer: the gatherer,
after the step has finished, from the project's own report - never the tool
being summarised, which is why only the last line of a block counts and a
test that prints a summary-shaped line cannot write its own count
([DEC-0008](decisions/0008-work-summaries-have-a-writer.md)). Those counts are
what step 4's predicates and outcome rules read.

An id says what kind of run it names - `tests-a3f91c`, `lint-...`,
`types-...` - and the rules in step 4 take the kind from there. It comes from
the command when the package recognises it, and from the step that ran it when
it does not: the gatherer knew `make check` was the test step, and guessing
again from the command's text would throw that away and switch the test rules
off. For a step on the project's list the declared kind is the kind, whatever
the command reads as: `pnpm test:types` is a typecheck. When the two disagree
the bundle says so under the step's heading.

What a step printed is redacted before any of this: the value of every
environment variable whose name says it is a secret (`GITHUB_TOKEN`,
`DB_PASSWORD`, a trailing `_KEY`) becomes `[REDACTED:<NAME>]` in the command
line and the output, and `gatherEvidence({ redact })` takes out whatever a
name does not give away. Before the id is computed, not after: a bundle goes
into a CI artifact and, folded, into a pull request comment, and a hash of the
unredacted text would be a small oracle for the secret. It knows a secret by
its name, as a CI runner's log masking does, never by its shape - a pattern
for "looks like a key" masks commit hashes and misses last month's format.

The bundle header names the command that gathers it and the base it gathered
against, and the seal records both. The runtime gate names them whenever it
tells an agent to gather: `evidenceLayer.gather` in the project's package.json
when set, otherwise the command the current run recorded, otherwise `<package
manager> run evidence` when there is an `evidence` script, otherwise
`evidence-layer gather` when the project lists its steps. A block that backs a
suggested claim is printed once, under *Suggested claims* with that claim; its
step's section points there.

A step that fails still gets its block - a failing run is evidence - and the
gather goes on. What it returns says how each one ended: `steps`, one entry per
planned step with its exit code and stop reason or the reason it was skipped,
and `stepFailed(step)` to read one. `evidence-layer gather`
exits 1 when one failed, after writing the bundle, so a CI job can run the gather *instead of* its test step rather than as well as it:
the job fails when the suite does, and the suite runs once.

### 4. `pnpm check:claims <review.md>` - is every claim backed?

A review can label each claim VERIFIED, DOCUMENTED, INFERRED or UNVERIFIED. That
convention is worth nothing on its own: a tag costs one token to write, and
anything a writer can satisfy for free carries no information.

So the tags get checked. `VERIFIED[id]` needs an artifact carrying that exact
id, collected at the reviewed commit - anywhere in the document, not just
nearby, because proximity alone had a real gap: a block copied to the wrong
place still cleared a proximity check, since that only confirms *a* block is
nearby, not that it is *the* block the claim is about. (Bare `VERIFIED` worked,
with a warning, until 2026-12-06 - `BARE_VERIFIED_CUTOVER` in
`src/core/claims.ts`, set by
[`DEC-0002`](decisions/archive/0002-evidence-layer-v2.md) - and has been an error
since 0.22.0, the first release after it.) DOCUMENTED
needs a citation. INFERRED needs its reasoning. Language that cannot be wrong -
"more robust", "behaves identically", "it works" - needs a stated effect or an
explicit UNVERIFIED. One artifact backing more than two claims is a warning:
sometimes legitimate, but usually a sign the review never gathered separate
evidence for the rest.

An address says which run; it does not say the run backs the sentence. Three
outcome rules are mechanical enough to check without reading the output for
sense:

- **A failing run backs only a claim that says it failed**
  (`claims/failing-run`). "Tests pass" over `exit: 1` is an error, and so is
  "the new parser handles unicode" over it - a sentence about something else,
  which a word list for success never caught. The claim admits the failure in
  its tag, with a predicate a clean run would not satisfy (`exit=1`,
  `failed>=1`), or in words.
- **A stopped run backs only "did not complete".** The exit line names why a
  run stopped - `exit: 124 (timeout)` - and a run the time limit killed
  reported nothing, so it backs "reports errors" no better than "passes".
- **A run that checked nothing backs no success claim.** A work summary
  showing zero work, or any errors or failures, contradicts a success claim
  over it.

An addressed tag can also say which numbers on the artifact the claim rests
on: `VERIFIED[tests-a3f91c: exit=0, passed>=71, failed=0]`. The outcome rules
infer that from the claim's wording, narrowly and in English; a predicate states
it, and the artifact can contradict it. The keys are a closed set read off the
block itself - `exit`, `stopped`, and the work-summary counts - so a predicate
checks the same way locally and in CI. Anything the checker cannot evaluate (an
unknown key, a fragment that does not parse, a count the artifact does not
carry, a bracket that is not an address) is an error rather than a predicate
quietly dropped, because a dropped predicate is a typo that passes.

Two rules read the claim's words against the block it cites, predicate or
not. A claim that names a kind of run - tests, lint, typecheck, lockfile,
audit - must cite a run of a kind it names (`claims/kind-mismatch`), checked
before the outcome rules, because a verdict on the wrong run says nothing about
the claim. And a count it states about the run ("71 passing tests", "ran 71
tests", "7 files were linted", "0 failures") must be the count the run's work
summary carries (`claims/count-mismatch`). A number no word ties to the run
("adds 3 tests") is not read, nor is any count in a sentence about what used
to be true ("fixes the 2 failing tests"), nor the number a count is taken out
of ("3 of 71 tests failed").
Both catch the citation a writer most often gets wrong, the wrong block,
without reading the output for sense.

A failing finding carries a `fix` where one is mechanical: the claim its run
does back, written as the skeleton writes it, or the grounding line with the
run's own predicates - so a writer that cannot work out the correction is
handed it. `--fix` applies the one fix that needs no judgement: every claim an
error failed is marked UNVERIFIED in the file, and the review is checked again.
It never edits a sentence or a predicate to fit its run.

Where the grade sits: on the `**Claim**:` line or within two lines of prose
below it (`lintClaims(md, file, { gradeWindow })` widens that for a review
template that puts more between them). A fenced block between the claim and
its grade is an example, not distance - its lines do not count and cannot carry
the grade - and the next `**Claim**:` ends the search, so a claim never takes
the grade of the one below it.

Not every claim is a `**Claim**:` block. A review template with a risk table
puts its claims in cells, and the table's grammar belongs to the project, not
to this package. So the project finds those claims and hands them in -
`lintClaims(md, file, { inlineClaims: [{ line, text }] })` - and they are graded
by the same address, commit, predicate, outcome and shotgun rules as the
blocks. An inline claim has no lines below it to borrow: a DOCUMENTED cell
cites inside the cell, and an INFERRED cell carries its reason beside the tag
(`[INFERRED: fewer unique URLs -> more cache reuse]`) - one clause is what a
cell can honestly hold, so that is the bar, not a numbered chain.

And a result can be stated as no claim at all. A sentence that names a kind of
run and reads as its outcome - "all 12 tests pass", "lint is clean", "ran 71
tests" - outside any `**Claim**:` line is `claims/unclaimed-result`: a warning
on its line, with the fix of stating it as a claim. Without it, the writer who
volunteers a claim can be failed and the writer who says the same thing as a
sentence cannot, which makes the convenient path the only one with no risk. A
sentence that names no kind of run ("it works now"), or that asks, plans or
instructs ("make sure the tests pass"), is not one; nor is what is inside
backticks, which is a quoted path or command (`tests/clean.test.ts`), not a
statement. It is a pattern over
English prose and will be wrong in both directions, so nothing fails on it by
default. The runtime gate counts it in a final reply, and blocks on it only
under `--strict` ([DEC-0014](decisions/0014-results-stated-as-prose.md)).

Try it on the fixtures:

```bash
pnpm check:claims examples/plain-node-project/reviews/bad-claims.md       # 6 errors, 1 warning
pnpm check:claims examples/plain-node-project/reviews/good-claims.md      # clean
pnpm check:claims examples/plain-node-project/reviews/phantom-artifact.md # ids reference nothing here
pnpm check:claims examples/plain-node-project/reviews/shotgun-artifact.md # one artifact, four claims
pnpm check:claims examples/plain-node-project/reviews/predicate-mismatch.md # the artifact says three, not four
pnpm check:claims examples/plain-node-project/reviews/count-mismatch.md   # "four passing tests", no predicate
pnpm check:claims examples/plain-node-project/reviews/kind-mismatch.md    # a lint claim over a test run
pnpm check:claims examples/plain-node-project/reviews/outcome-mismatch.md # failed, timed out, all skipped
pnpm check:claims examples/plain-node-project/reviews/fix-me.md           # three fixes to print; --fix it on a copy
```

These nine are asserted to keep behaving that way by `pnpm check:all`, which
runs each of them and checks the exit code against the one written down above.
A negative fixture that quietly starts passing is a checker that quietly
stopped working. An exit code alone would not notice a fixture failing for the
wrong reason, so `test/codes.test.ts` also holds the last four to the codes
they are named for, and to nothing else.

Read `bad-claims.md` and `good-claims.md` side by side. The repaired one is
longer, hedges more and sounds less confident - and it is the only one of the
two that could be proved wrong.

`--seal` holds every cited block to a run this checkout gathered, and so
works only where the gather ran. The current run, or an earlier kept one that
saw the files as they are now (`seal/earlier-run`) - gathering again mints
new ids even when nothing changed, and must not break every citation. After a
real change, `evidence-layer restamp <review.md>` moves the review onto the
new run: blocks replaced from the current bundle, ids rewritten in the grade
tags, never a sentence or a predicate
([DEC-0010](decisions/0010-gate-scope-and-run-identity.md)). It then checks
its own output as `--seal` does, so `passed>=71` over a run that passed 70 is
still an error: it cannot make a claim pass, only make the honest fix after an
edit one command. It does not move the Access Receipt - which commit a review
is about is the writer's to say - and `--dry-run` writes nothing.
`--bundle <file>` holds the review to a bundle file
instead - in CI, the one a gather job uploaded, wherever the review was then
written: every cited block must be, canonically, the one the bundle carries
under its id. Without one of the two, `claims` cannot tell a gathered block
from one typed by hand under an invented id: the id hashes the full output and
the block shows a trimmed one, so the id cannot be recomputed from it. It says
so rather than passing in silence - one `claims/provenance-unchecked` finding,
`unverifiable`, which `--strict` fails: a check that did not run is not a
check that passed. A
bundle is as trustworthy as where it came from - CI's own artifact, not one
committed beside the review - and carries no fingerprint of the source, so
pass `--sha` with the commit under review; without it, the review's receipt
and then the bundle's own `- Head:` line name the commit. A bundle file that
is not there is bad usage, exit 2, never a pass.

Referencing an artifact is not supposed to cost more than writing a bare tag -
see step 3 above. `pnpm evidence` computes every id and writes the
`**Claim**` / `**Grounding**: VERIFIED[id: predicates]` pair already filled
in, the predicates read off the run it gathered; the honest move is to leave
that line in place, not go looking an id up by hand. Predicates are optional in
a review written by hand, so the 2.16x author-cost baseline - measured on the
fixtures above, none of which needed them - is unchanged.

### 5. `pnpm check:receipt <review.md>` - was this written against this repo?

A review states where it read from, in a fixed block above any verdict: the
commit, the baseline, how many files the diff touched, how many were opened,
and one verbatim quote per file a claim cites. The number of files is counted
against `git diff <base>...<head>` (`receipt/diff-count-mismatch`) - compared
only with the number opened, an undercount would pass as "every file was
opened".

The quote is required **per file the review's claims actually cite**, not one
overall. A single quote proves *a* file was opened; on a thirty-file diff that
is the cheapest file to quote, not the ones the review is about - a fixture in
the origin project demonstrated the gap by accident before this rule existed
to name it. `pnpm evidence` pre-fills one quote per changed file, so deleting
the ones a review does not need is the whole edit. That makes the quotes
evidence of the checkout, not of reading: the gatherer read the file.

The check that matters most is the baseline. `git diff base...head` is only as
honest as `base`, and a local branch reference goes stale in silence: it still
looks like a mainline, the file counts still reconcile with each other, and the
review simply describes a much bigger change than the one under review. It fails
in the reassuring direction, because the diff comes out *larger*, so nothing
looks missing.

So the baseline is checked by **equality** against
`merge-base origin/<target> <head>`, never by ancestry - a stale local tip is
still an ancestor of the mainline, so an ancestry check waves it straight
through.

The gatherer writes the receipt: the branch, the head, the target, the
merge-base and the size of the diff, read from git, under *Suggested access
receipt* in the bundle. Typed by hand - two 40-character SHAs among its
fields - it was the most expensive honest step in the layer, and reviews left
it out for exactly that reason. `Files opened during review` starts at 0,
which is true until the writer says what they opened. A review with claims and
no receipt is `receipt/absent` at the runtime gate - `unverifiable`, since
which commit it describes was not checked - and its fix is the bundle's own
suggested receipt.

There are no checked-in fixtures for this one, and that is not an oversight: a
receipt names commits, so a fixture would either pin this repository's history
forever or start failing the first time it moved. Generate a real one instead -
it takes one command, and the result is a receipt about a change you actually
made:

```bash
pnpm evidence --base origin/master        # writes evidence.local.md, receipt included
pnpm check:receipt evidence.local.md      # no error, against the tree you are standing on
```

Then break it on purpose: edit the `**Baseline**` line to a commit from further
back and run it again. It reports how far behind the baseline is, rather than
that something is wrong somewhere.

### 6. `pnpm check:all` - does anything actually run these?

The one that checks the checks.

A decision record here declares its invariants and names the command that
enforces each one. This resolves those names against the package scripts and
follows the trigger graph - the git hook and the CI workflow, expanded through
the scripts they call - to find out whether anything reaches them. An invariant
nothing reaches is a finding.

The triggers are git hooks - in `.githooks/`, or declared for simple-git-hooks
in `package.json`, `.simple-git-hooks.json` or `simple-git-hooks.json` - GitHub
workflows, and Azure Pipelines files - `azure-pipelines*.yml` at the root and any YAML under
`.azure-pipelines/`, `azure-pipelines/`, `.azuredevops/` or `.pipelines/`, with
the local templates they include. A pass names the file that reached the
command; an Azure file runs only once a pipeline in Azure DevOps points at it,
which no file shows, and the pass says so. A template from another repository,
or with a computed path, cannot be read here: while one is unread, an invariant
nothing readable reaches is `governance/template-unread`, `unverifiable` -
not an error that might be wrong, and not a pass.

A trigger that runs `evidence-layer gather` reaches the command of every step
on the project's list, so an invariant can name `pnpm test:unit` itself. A step
marked `"on": "ci"` is reached only by a trigger that passes `--all`.

That matters because of the least interesting and most common failure in this
whole area: the rule was written, the tool was built, the documentation said it
was enforced, and nothing ever ran it. Ordinary repositories cannot tell a
decorative rule from a live one.

```bash
pnpm check:all                            # this repo: every invariant reachable
pnpm check:all --only reachability        # just the trigger graph, in a second

# the fixture: one invariant enforced by `npm run evidence`, one "enforced by a human"
npx evidence-layer governance --repo examples/plain-node-project --decisions examples/plain-node-project/docs/decisions
```

The runtime-composed case matters on its own: a command assembled at runtime
(string concatenation, a variable) never appears as the literal text the
scanner reads, whether or not it is genuinely wired up. An invariant can admit
this by appending `(runtime-composed trigger)` to its "enforced by" clause,
which downgrades an unreached command from a false `error` to an honest
`unverifiable` - still not a `pass`. See `governance.ts`'s `REACHABILITY_CAVEAT`.

`check:all` also prints the [governance exceptions](governance-exceptions.md)
count (active and expired, always, even at zero - see below) and records any
new [misses](decisions/archive/0002-evidence-layer-v2.md) from commit trailers on
every run.

It prints a machine-readable block on every run, **including a clean one**,
because an absent report is the only signal a reader has for "never ran".

### 6a. Governance exceptions - required before `--enforce` means anything

The day this flips from warn-only to enforcing, legitimate exceptions will
appear - "confirmed manually," "external blocker." Without a record that
becomes an oral practice, and warn-only quietly becomes permanent because
nobody can tell a considered exception from a forgotten one.

[`docs/governance-exceptions.md`](governance-exceptions.md) is a markdown
table: date, commit, issuer, check, reason, **mandatory expiry**. An exception
with no expiry is not valid. It expires at 00:00 UTC *on* its `Expires` date -
the listed day is the first one it no longer covers, in every time zone, so a
row meant to cover a day lists the day after. An expired one is a finding on every run,
regardless of warn/enforce mode - an exception nobody re-examined is not an
active decision any more. This is the one place in the layer where the honest
path is *not* supposed to be cheap: filling in a row is fast, but the issuer's
name and expiry print on every run, so silently extending an exception by
never revisiting it was never an available option.

### 6b. `flaky` - the outcome that is not a regression

A check that fails at a commit where it has already recorded a pass is not
making the same claim as a check that finds a regression - nothing about the
code changed between the two runs, only the result did. Collapsing both into
`error` teaches people to reach for `--no-verify` the first time noise looks
like signal, which is a worse outcome than the noise.

`flaky` is not an unlimited excuse: the same check flagged flaky three times
converts back to a real error automatically ("instability stopped being
noise"), so leniency has a counter, not just a name.

Some checks should never be allowed to claim it. A determinism check - a
replay, a golden file, a reproducible build - that fails with its inputs
unchanged is a *more* serious finding than an ordinary test failure, not a
lesser one, because determinism is a property the project declares about
itself. If you write one of those (step 2), do not let it return the flaky
exit code. `exitCodeFor` will not invent one; a check reports `flaky` only
because its author decided it could be.

`claims --seal` has one flaky finding of its own. A review that cites an
earlier run, while the current run of the same command over the same files
ended differently, is `seal/disagreeing-runs` and exits 3: two runs saw the
same code and disagree, which is what the word means. As an error it would
block a suite that really is flaky; left out, it would let the older, greener
run be cited in silence. Cite the current run, or find out which result
holds.

### 6c. `journal.jsonl` - the layer's own clock

The runtime gate appends every decision it makes to a journal in the
checkout's git directory; a commit fixing a bug that a review missed adds
`Missed-By: <review or PR>` to its own message, and `check:all` extracts it
into the committed `journal.jsonl` automatically. `claims`, `receipt` and
`governance` do not journal their own findings yet - what they find is in
each run's report, not in the journal.

One schema for both questions - "did this check ever find something real?" and "what got past a
clean review?" - because the layer's usefulness was otherwise a claim with no
clock, exactly like the README's test count before `check:docs` existed.

A recorded miss is derived entirely from its commit - id from the SHA's first
eight digits, `ts` from the committer date - so every checkout of the same
history writes the same line. A project can record from each pull request
branch: two branches that record the same miss add identical lines, which git
merges as one, where random ids used to make it count twice. Pass the target
branch as `recordNewMisses(repo, journal, { ref })`: a branch merged by squash
loses its own commits, so a miss read from the branch's own history would name
a commit the target never contains.

```bash
pnpm journal:report                    # per-check real/false/untagged counts, open misses
pnpm journal:tag <id> real|false       # tag a finding at fix time, not later
pnpm journal:tag <id> --caught yes|no  # could an existing check have caught this miss
pnpm journal:report --include-gate     # and the runtime gate's journal, in this checkout
pnpm journal:tag <id> real|false --gate # tag one of its blocks, or a result it saw stated as prose
```

`--include-gate` is where the layer says whether it is being used at all: of
the stops the gate saw, how many checked something. A stop with no changed
review and no `**Claim**:` line in the final reply had nothing to check, and
is counted as that - never as a pass - which is where a result stated as
prose lands. It lists each block nobody has tagged, and each stop that
reported a result outside a claim, by id. The id is never in the reason the
agent reads: the blocked party does not grade its own blocks, so tagging is a
person's job.

Every commit that fixes a bug answers the question, so that silence is not
read as "no review missed it": `Missed-By: none` is the answer for a bug no
review let through, read as an answer and recorded as nothing.

Recording started the day [`docs/decisions/archive/0002-evidence-layer-v2.md`](decisions/archive/0002-evidence-layer-v2.md)
was ratified - none of it can be reconstructed retroactively, which is why the
journal was the first thing built rather than the last. Whether six checks are
more than this project needs is a real, currently unanswerable question; it
is deferred to **30 runs against real changes**, not decided today, and a
named owner reviews the journal then rather than guessing now.

### 6d. Decision-record hygiene - the exceptions clock, extended

An exception with no expiry is not a valid exception, checked since 6a. A
decision record makes the identical promise about itself, in the same
frontmatter `readInvariants` already reads: every record here carries
`review_by`. Nothing checked that half until
[`docs/decisions/0004-decisions-and-dependencies-get-a-clock.md`](decisions/0004-decisions-and-dependencies-get-a-clock.md) -
an `accepted` record whose review date had quietly passed while it kept
sitting in the directory `readInvariants` treats as live would have been
indistinguishable from one still current.

`checkDecisionHygiene` runs as part of `evidence-layer governance` (so every
consumer gets it, not just this repository) and reports an `error` for an
`accepted` record with no valid `review_by`, or one whose date has passed -
never merely a warning, matching how an expired exception is treated. "Passed"
is the exceptions' clock too: from 00:00 UTC on the `review_by` date. A
record archived under `docs/decisions/archive/` is never scanned, on purpose:
an archived record's date is expected to be in the past, and flagging it would
be true and useless.

A `proposed` record is held the same way to `decide_by`: the date by which
it is accepted, rejected or withdrawn. Without one it is
`decisions/bad-decide-date`, and past it `decisions/undecided`, both errors -
a proposal reported as a pass on every run can stay open indefinitely, which
is the drift a review date exists to prevent.

### 7. `evidence-layer hook` - the same checks, when the agent says it is done

Everything above runs when someone runs it, and step 3 is the one an agent
skips on its own, because it is off the path. CI catches that after a person
can already read the summary. The runtime gate moves the check to the moment
the agent stops, so an unbacked claim goes back to the writer that made it,
with the fix, before anyone else reads it.

```bash
npx evidence-layer init claude --dry-run   # the hooks it would write, and nothing written
```

Three hooks, one per event. **At session start** it shows the claim grammar as
a filled-in example, lists the claims the sealed run for this commit backs,
ready to paste, and records which review files exist, so it later checks only
what this session wrote. **Before a file write** it refuses a write into its
own ledger - a guard against accidents, not a sandbox. **At stop** it runs
`claims`, `receipt` and the seal's two checks over every review file the
session changed and over the `**Claim**:` lines of the final reply, whose ids
resolve against the sealed bundle.

Two budgets keep it from becoming a trap, because a gate that traps people
gets switched off. Inside one retry episode it blocks at most twice, then lets
the stop through with the errors attached; and it fails open - if it cannot
run, the session goes on and is told why. `--keep-blocking` and
`--fail-closed` are the stricter trade for each, and `--strict` is both, with
`unverifiable` blocking too, and a result the final reply states as prose. A fresh clone with nothing installed is told the
gate is inactive and how to change that, through the hook protocol, rather
than the hook failing where nobody reads it.

`hook` always exits 0 and answers in the host's own protocol: both hosts read
an exit code as a decision, and this package's `2`, bad usage, is their
"block". Every decision goes into the gate's journal (6c) - including each
allow that checked nothing, which is never recorded as a pass. The README has
the wiring for Claude Code and Codex;
[DEC-0005](decisions/0005-runtime-gate.md) has the reasoning.

## Machine-readable output

`claims`, `receipt` and `governance` take `--format json`, `--format
github` for a GitHub Actions step - annotations titled by code, then the text,
then a job summary (see the README's section on the Action) - and `--format
azure` for an Azure Pipelines step: one logged issue per finding and a run
summary, with every piece of review text defanged, since the agent obeys a
`##vso[` anywhere in a line
([DEC-0012](decisions/0012-azure-pipelines-output.md)). With `json`,
stdout is one JSON document and nothing else - the same report `check:all`
prints between its delimiters, schema 6 - and the exit code is the one the
text mode would have given:

```json
{
  "schema": 6,
  "check": "claims",
  "mode": "default",
  "generatedAt": "2026-10-18T14:43:52.827Z",
  "summary": "1 checked - 1 failed, 0 flaky, 0 warnings, 0 unverifiable",
  "grades": { "claims": 1, "verified": 1, "documented": 0, "inferred": 0, "unverified": 0, "ungraded": 0 },
  "findings": [
    {
      "level": "error",
      "claim": "the suite runs four passing tests, including the new string case.",
      "detail": "VERIFIED[tests-333881] `passed>=4` does not hold - the artifact says passed=3",
      "file": "examples/plain-node-project/reviews/predicate-mismatch.md",
      "line": 17,
      "code": "claims/predicate-unmet",
      "fix": "replace the claim and its grounding with the lines below - or mark the claim UNVERIFIED:\n**Claim**: The test suite ran 3 passing tests and reports no failures.\n**Grounding**: VERIFIED[tests-333881: exit=0, passed>=3, failed=0]"
    }
  ]
}
```

`grades`, on a `claims` report only, counts the review's claims by the grade
each carries as written - the text report prints it under the summary line,
and a GitHub or Azure summary leads with it. A review whose every claim is
UNVERIFIED passes, rightly; `grades` is what tells it apart from one whose
claims are verified.

`fix`, present where one is mechanical, is what would settle the finding,
written to be applied as it stands: the lines to put in place of a claim -
read off the cited run, never off the claim - the row a receipt is missing,
or the command to run. Its wording may change like `detail`'s; the lines
after its first are the text to paste.

`claim` and `detail` are written for a person and will be reworded. `code` is
written for a program: it names the rule that produced the finding, and a
released code keeps its meaning - a rule whose meaning changes gets a new code
([DEC-0006](decisions/0006-reason-codes.md)). A code is not a verdict: the level
is still one of the five, and a rule that can pass or fail has one code for the
pass and one naming each way it fails. Every code, and nothing else:

| Code | Meaning |
|---|---|
| `claims/none` | the review has no `**Claim**:` lines, so nothing in it can be checked |
| `claims/untagged` | a claim carries no grounding tag |
| `claims/id-conflict` | one artifact id labels two different blocks |
| `claims/malformed-address` | a `VERIFIED[...]` bracket is not an artifact address |
| `claims/unknown-artifact` | a `VERIFIED[id]` names an artifact the document does not contain |
| `claims/wrong-commit` | the cited artifact was collected at a different commit than the review is about |
| `claims/bad-predicate` | a predicate in a `VERIFIED[id: ...]` tag cannot be checked |
| `claims/outcome-mismatch` | the cited artifact's exit code or summary contradicts what the claim says |
| `claims/failing-run` | the cited run exited non-zero, and nothing in the claim says it failed |
| `claims/predicate-unmet` | the cited artifact does not satisfy a predicate the claim states |
| `claims/kind-mismatch` | the claim names a kind of run - tests, lint, typecheck - and cites a run of another kind, a project's own kind included |
| `claims/count-mismatch` | a count the claim states is not the count the cited run's work summary carries |
| `claims/verified` | a `VERIFIED[id]` claim is backed by the artifact it names |
| `claims/no-nearby-artifact` | a bare `VERIFIED` has no artifact block close enough below it |
| `claims/verified-nearby` | a bare `VERIFIED` claim is backed by the artifact block below it |
| `claims/bare-verified` | a bare `VERIFIED` proves only that a block is nearby - an address would say which |
| `claims/documented` | a `DOCUMENTED` claim cites its source |
| `claims/uncited` | a `DOCUMENTED` claim cites nothing |
| `claims/cited-file-missing` | a `DOCUMENTED` claim cites a file in backticks that is not in the repository |
| `claims/cited-file-unchecked` | a `DOCUMENTED` claim cites a file, and the repository files could not be listed to check it |
| `claims/inferred` | an `INFERRED` claim shows a chain of two or more steps |
| `claims/short-chain` | an `INFERRED` claim shows fewer than two numbered steps |
| `claims/reasoned` | an inline `INFERRED` claim carries its reason beside the tag |
| `claims/no-reason` | an inline `INFERRED` claim is a bare tag, with no reason beside it |
| `claims/unverified` | a claim is tagged `UNVERIFIED`, which is honest, not a failure |
| `claims/shotgun` | one artifact backs more claims than one artifact should |
| `claims/vague-comparison` | a comparison that says neither to what nor measured how |
| `claims/success-without-effect` | a success word with no stated effect |
| `claims/sycophancy` | agreement offered in place of evidence |
| `claims/unclaimed-result` | a sentence reports what a run showed outside any `**Claim**:` line, where nothing checks it |
| `claims/provenance-unchecked` | the review cites artifact blocks, and neither a seal nor a bundle was given to hold them to |
| `receipt/absent` | the review has claims and no Access Receipt, so which commit it is about went unchecked |
| `receipt/missing-field` | the Access Receipt lacks a required field |
| `receipt/no-sample` | the Access Receipt has no Sample integrity line |
| `receipt/malformed-head` | the HEAD SHA is not a full 40-character commit id |
| `receipt/head-exists` | the HEAD SHA is a commit in this repository |
| `receipt/unknown-head` | the HEAD SHA is not a commit in this repository |
| `receipt/expected-commit` | the review is about the commit it was expected to be about |
| `receipt/wrong-commit` | the review is about a different commit than expected |
| `receipt/files-opened` | every file in the diff was opened |
| `receipt/files-unopened` | fewer files were opened than the diff contains |
| `receipt/diff-count` | the number of files the receipt says the diff touches is the number git diff names |
| `receipt/diff-count-mismatch` | the number of files the receipt says the diff touches is not the number git diff names |
| `receipt/base-missing` | the receipt records no base SHA or target branch |
| `receipt/no-remote-ref` | the target branch is not in this clone, so the base cannot be checked here |
| `receipt/no-merge-base` | no merge-base exists here, so the base cannot be checked |
| `receipt/base` | the base SHA is the merge-base with the target branch |
| `receipt/wrong-base` | the base SHA is not the merge-base with the target branch |
| `receipt/no-citations` | the review neither cites nor quotes any file |
| `receipt/unsampled` | a cited file has no Sample integrity quote |
| `receipt/sample-missing-file` | a sampled file does not exist at the reviewed commit |
| `receipt/sample` | a sampled file's first line is what the receipt quotes |
| `receipt/sample-mismatch` | a sampled file's first line is not what the receipt quotes |
| `receipt/citation-missing-file` | a `path:line` citation names a file that does not exist at the reviewed commit |
| `receipt/citation` | a `path:line` citation resolves |
| `receipt/citation-out-of-range` | a `path:line` citation points past the end of the file |
| `receipt/no-line-citations` | the review cites no specific lines |
| `seal/no-run` | there is no sealed run in this checkout to check against |
| `seal/broken` | the sealed run is unreadable or inconsistent |
| `seal/not-gathered` | the current run produced no artifact with this id - naming the kept run that did, and the current id for the same command, when there are ones |
| `seal/edited` | the cited block differs from the one the run wrote |
| `seal/provenance` | the cited block is the one the run wrote |
| `seal/earlier-run` | the cited block is the one an earlier kept run wrote, of the files as they are now |
| `seal/disagreeing-runs` | the cited run and the current run ran the same command over the same files and ended differently |
| `seal/unhashable` | the working directory cannot be fingerprinted here |
| `seal/stale` | the code changed after the evidence was gathered |
| `seal/partial-coverage` | what was hashed is unchanged, but part of the tree could not be hashed |
| `seal/fresh` | the code is what it was when the evidence was gathered |
| `bundle/broken` | the bundle to check against cannot be read as an evidence bundle |
| `bundle/not-gathered` | the bundle has no artifact with this id - naming the bundle's id for the same command, when it has one |
| `bundle/edited` | the cited block differs from the one in the bundle |
| `bundle/provenance` | the cited block is the one in the bundle |
| `governance/no-invariants` | no decision record declares an invariant |
| `governance/no-command` | an invariant names no runnable command |
| `governance/unknown-script` | an invariant names a script package.json does not have |
| `governance/no-manifest` | there is no readable package.json, so an invariant's script cannot be resolved |
| `governance/runtime-composed` | an invariant's trigger is composed at runtime and cannot be traced |
| `governance/template-unread` | no readable trigger runs an invariant's script, and a pipeline template that might could not be read |
| `governance/unreached` | no git hook, CI workflow or pipeline file runs an invariant's script |
| `governance/reached` | a git hook, CI workflow or pipeline file runs the invariant's script |
| `governance/new-miss` | a `Missed-By:` trailer was recorded into the journal |
| `exceptions/summary` | how many governance exceptions are active and expired |
| `exceptions/undated` | an exception has no valid expiry date |
| `exceptions/expired` | an exception has expired |
| `decisions/summary` | how many accepted decision records are current and stale |
| `decisions/no-status` | a decision record declares no status |
| `decisions/not-accepted` | a decision record is not accepted, so a review date does not apply |
| `decisions/bad-review-date` | an accepted decision record has no valid `review_by` date |
| `decisions/overdue` | an accepted decision record is past its `review_by` date |
| `decisions/current` | an accepted decision record is within its `review_by` date |
| `decisions/bad-decide-date` | a proposed decision record has no valid `decide_by` date |
| `decisions/undecided` | a proposed decision record is past its `decide_by` date |
| `decisions/pending` | a proposed decision record is within its `decide_by` date |

The table is checked against `src/core/codes.ts` by `check:docs`, both ways.

## What runs it

| Trigger | Mode |
|---|---|
| [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) on push and pull request | the suite on Node 22 and 24, the built `dist/` on bare `node` 22.0.0, 22 and 24; `check:docs`, `check:ladder` on each new commit, and `check:all --enforce` once |
| `.githooks/pre-push`, after `pnpm hooks:install` | `check:all --fast --enforce` |
| the GitHub Action, `uses: ./` in the same workflow | `claims` over a fixture review, with this commit's build |
| the GitHub Action, in a job with nothing installed | the same action fetching the published package through `npx`, on a review that passes and one that fails |
| `pr-evidence`, on every pull request | this repository's own evidence, gathered by CI at the pull request's head and uploaded as an artifact. No review is held to it yet, and the summary says so: CI's ids are not the author's, and a committed review cannot name its own commit |
| `example-evidence`, then `example-review`, in the same workflow | the example project's handoff on a standalone copy: gathered on one runner, the bundle carried as an artifact, the review held to it with `bundle:` on another |

The workflow is not merely a place to run the commands. It settles a conflict of
interest: every check here can be run by whoever wrote the change, which makes a
passing local run a *self-report* - anyone who skipped the gathering step skips
the verifying step just as easily. CI is the independent runner. Same commands,
different party.

Inside `check:all`, each check is its own named finding, so the report reads as a
list of claims that were checked rather than one opaque green tick - and some of
them assert that the **broken** fixtures are still rejected: a checker that
quietly stops finding things is worse than no checker, because nobody notices.

Afterwards `pnpm ci:summary` renders the governance report into the job
summary. That is the consumer the delimited JSON block
exists for - and when the block is missing it says **"no report"** in as many
words, because a clean report and an absent one must never look the same.

[`examples/plain-node-project/README.md`](../examples/plain-node-project/README.md)
is the runnable version, including a list of ways to make each check fail on
purpose.

`check:all` runs with `--enforce`. Its step carries `continue-on-error` only so
the summary step after it still runs, and a last step fails the job when it
failed - so a red report is a red build. A project adopting this can start
warn-only, without `--enforce`: a gate switched on before its report is clean
teaches people to route around it.

The hook is defence in depth, not a gate: anyone can pass `--no-verify`. Saying
so plainly beats implying a guarantee it cannot give.

## What this does not do

- It does not make findings correct. Access, gathered evidence and grounded
  claims are necessary, not sufficient. None of the three makes a claim true.
  [`examples/plain-node-project/reviews/shotgun-artifact.md`](../examples/plain-node-project/reviews/shotgun-artifact.md)
  is the demonstration: a real, correctly-addressed artifact backing three
  claims it says nothing about still passes, with a warning, because judging
  whether output *supports* a sentence means reading it for meaning - a
  probabilistic judgement this deterministic checker deliberately refuses to
  make.
- It does not stop someone determined to fake it. It removes the *default*
  failure, which is the one that actually happens.
- It does not judge taste. "This will be hard to maintain" is a legitimate
  review comment and always will be, untagged - an opinion outside a
  `**Claim**:` line is never graded. It just must not be dressed as a check:
  the same opinion behind a bare `VERIFIED` fails, because a tag is a promise
  regardless of what it is attached to. The one thing read outside a claim is
  a sentence that reports a run's result - "all 12 tests pass" - which is
  `claims/unclaimed-result`, a warning (step 4).
- The reachability scan reads literal command strings, so a command assembled
  at runtime is invisible to it unless the invariant self-discloses the fact
  (`(runtime-composed trigger)`) and accepts `unverifiable` instead of a guess.
  Blind spots that are written down can be calibrated against; blind spots
  that are not, cannot.
- The findings/misses journal measures a floor, not a rate: a miss nobody ever
  traced back to the review that let it through stays invisible. It supports a
  trend and a case-by-case review, never a claimed percentage of defects caught.
- `flaky` is not verified honesty, it is a hypothesis the counter polices: three
  flags on the same check converts it back to a real error automatically,
  precisely because "probably flaky" is the easiest excuse in this entire file.

## The design rules, if you copy this

1. Nothing goes in that cannot be pointed at and explained.
2. One file, one idea, small enough to read in a sitting.
3. No new dependencies. Tooling that needs its own runtime does not survive its
   first dependency review.
4. Every script says, in its first comment, which claim it makes falsifiable.
5. More outcomes than two: pass, warning, error and `unverifiable` at the
   least - `flaky` is the fifth, where a check can plausibly flip without the
   code changing. Exit `2` is bad usage and is never a pass.
6. Warn-only first, and name the person who owns the flip before you need them.
7. **The honest path must be cheaper than the convenient one** - the rule the
   other six are graded against, not a seventh alongside them. A feature that
   makes correctness cost more than a shortcut does not ship in that form; see
   why the addressed-artifact syntax shipped with a mandatory skeleton
   generator in `docs/decisions/archive/0002-evidence-layer-v2.md`.
8. Record what a check finds before you have any use for the data. It cannot
   be reconstructed after the fact, and the question "is this check worth
   keeping" is unanswerable without it.
