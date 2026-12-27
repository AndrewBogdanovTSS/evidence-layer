---
id: DEC-0015
status: accepted
date: 2026-12-26
supersedes: null
invariants:
  - With a list of steps, exactly the listed steps are planned, and each is in the bundle as run, or as not run with a reason; enforced by `pnpm test`.
  - An unknown field in a step, a repeated name, or a name or kind this package keeps for itself stops the gather before anything runs, with exit 2; enforced by `pnpm test`.
  - A listed step's id carries its declared kind, and the bundle says when the command reads as another of the five kinds with rules; enforced by `pnpm test`.
  - A claim that names one of the five kinds and cites a block of a project's own kind is an error, and a stale block of such a kind blocks the gate as a stale test run does; enforced by `pnpm test`.
  - `gather --quiet` prints one line when every step that ran passed, and says on it when a step did not run or the run was not sealed; enforced by `pnpm test`.
  - `governance` traces a trigger that runs `evidence-layer gather` to every command that gather runs, and to a step marked for CI only through `--all`; enforced by `pnpm test`.
review_by: 2027-12-26
enforce_owner: Andrii Bohdanov
---

# DEC-0015: a project lists its own steps, and one command runs them

For 0.23.0. It settles the shape that items 2.1 and 2.2 of
[the roadmap](../plans/review-and-roadmap-2026-11.md) ask for, because a
project builds on that shape from the day it ships.

## Context

`gatherEvidence` plans four steps - lint, typecheck, lockfile, test - and an
optional audit. A build, a package check, a browser run or a size budget
cannot be one of them. So it cannot be sealed, and a claim about it is
`UNVERIFIED` or rests on a block built by hand (finding B4). Gathering also
costs every project a script (finding D4).

Two projects need more than the four:

- **The consumer** keeps a gather of its own: lint on the changed files, one
  typecheck per build variant, the tests near the change.
- **A Nuxt module being planned** wants one list that a commit hook, CI and a
  person all run, and that grows with the code. An agent should read one line
  and never choose which checks to run.

Measured on 2026-12-26 at `5b85ecf`, on Windows:

1. **A guess from the command is often wrong for a project's own scripts.**

   | Command                 | What it does         | Read as |
   |-------------------------|----------------------|---------|
   | `pnpm test:types`       | checks types         | `tests` |
   | `vp check --no-lint`    | checks types         | `lint`  |
   | `pnpm test:size`        | checks a size budget | `tests` |
   | `pnpm audit:licenses`   | checks licences      | `audit` |
   | `vp pack`, `nuxt build` | builds               | `cmd`   |

   The kind of the step does not correct it. `commandKind` uses that kind only
   when the command reads as `cmd`.
2. **"All tests pass." over a passing `vp pack` block has no finding.**
   `kindProblem` compares only the five kinds it has words for. Over a
   `lint-...` block the same sentence is `claims/kind-mismatch`.
3. **A block of any other kind may be stale.** `freshnessMatters` is true for
   lint, types and tests alone.
4. **A kind has only the letters a to z.** `ARTIFACT_ID_RE` does not read
   `e2e-a3f91c` or `size-limit-a3f91c` as an id.
5. **The gather is quick enough for a commit hook, and too talkative.** On a
   project using Vite+, run through `git hook run post-commit`, the four steps
   and 473 tests took 5 to 6 s. One line of output needed `console.log` turned
   off around the call.

Points 2 and 3 are harmless while only the four steps exist. With steps of a
project's own they become the easy way to back a claim with the wrong run.

## Decision

### 1. The list is data, in the manifest

```json
{
  "evidenceLayer": {
    "base": "origin/main",
    "steps": [
      { "name": "lint", "kind": "lint", "command": "pnpm lint" },
      { "name": "types", "kind": "types", "command": "pnpm test:types" },
      { "name": "unit", "kind": "tests", "command": "pnpm test:unit", "reader": "vitest" },
      { "name": "package", "kind": "package", "command": "pnpm package-check",
        "why": "A broken exports entry reached npm once." },
      { "name": "browser", "kind": "tests", "command": "pnpm test:browser",
        "reader": { "junit": "reports/browser.xml" }, "timeoutMs": 600000, "on": "ci" }
    ]
  }
}
```

A project without a `package.json` puts the same object in
`evidence-layer.json`. Steps in both files are bad usage, exit 2.

| Field       | Required | Meaning                                                                                 |
|-------------|----------|-----------------------------------------------------------------------------------------|
| `name`      | yes      | Which step it is. Unique, `[a-z][a-z0-9-]*`. `diff`, `uncommitted` and `tree` are taken |
| `kind`      | yes      | Which rules a claim over it is held to. Letters a to z                                  |
| `command`   | yes      | One command line, run the way a planned step runs today                                 |
| `reader`    | no       | Counts for a `tests` step: `vitest`, `node-test`, `pytest`, or `{ "junit": path }`      |
| `timeoutMs` | no       | Default 300 000, as today                                                               |
| `on`        | no       | `"ci"` leaves the step out unless the caller passes `--all`                             |
| `why`       | no       | For whoever reads the list. Never printed                                               |

Inside a step, an unknown field, a missing one or a repeated name is bad
usage. A typo must not turn into a step that quietly does not run. Other keys
of `evidenceLayer` are left alone: this package's own manifest declares its
`outputFormats` and `claimsAgainst` there.

`steps` **replaces** the default plan. What the file lists is what runs.
Without `steps` nothing changes: the four planned steps, as today.

### 2. A name says which step, a kind says which rules

Five kinds carry rules: `lint`, `types`, `tests`, `lockfile`, `audit`. Several
steps may share one, so unit and browser tests are both `tests`, and both are
held to their counts. Any other word is the project's own kind. `cmd`, `diff`,
`tree` and `engine` are refused, because the package already uses them.

The suggested claim names the step, so that two `tests` steps do not offer the
same sentence: "Test step `unit` ran 71 passing tests and reports no
failures." For a kind of the project's own: "Step `package` exits 0." The name
is in a code span after the word "step", and there it is not read as the
claim's own words - a step called `test-size` says nothing about tests.

### 3. The declared kind wins, and a disagreement is said

For a listed step the declared kind becomes the first half of the id. When the
command reads as another of the five kinds, the bundle says so under the
step's heading: "Declared `types`; the command reads as `tests`."

The default plan keeps today's order, where a recognised command beats the
step. That order has its reason: a project whose lint step runs its
typechecker has one typecheck, not a lint run.

### 4. A kind of the project's own is not a way around the rules

- A claim that names one of the five kinds and cites a block of the project's
  own kind is `claims/kind-mismatch`, an error. `cmd` stays as it is: there
  the gatherer said it did not know.
- A step of the project's own kind has to be fresh. The gate treats a stale
  `package` block as it treats a stale `tests` block. `lockfile` and `audit`
  keep the rule they had: neither is about the source.

### 5. One command: `evidence-layer gather`

- `--base <ref>`, otherwise `evidenceLayer.base`. With neither, exit 2.
- `--all` also runs the steps marked `"on": "ci"`. Without it the bundle lists
  them as not run, with that reason.
- `--quiet` prints one line, `evidence ok in 5.1s: lint ok, types ok, unit ok`,
  and for each failed step the last 20 lines of its output. What would make the
  line misleading is on it too: a step that did not run, changes that are not
  committed, a run that could not be sealed. The bundle is the same either way.
- Exit 0 when every step that ran passed, 1 when one failed, 2 on bad usage.
- There is no `--skip`. Leaving a step out is a change to a reviewed file, not
  a flag somebody passes. An option the command does not know is refused, so
  `--skip` cannot look as if it had worked.
- `evidence-layer init steps` writes a first list from the scripts it finds.

### 6. Governance and the gate read the same list

- A workflow or hook that runs `evidence-layer gather` reaches the command of
  every listed step. A step marked `"on": "ci"` is reached only through a
  trigger that passes `--all`. An invariant can then say "enforced by
  `pnpm test:unit`" and be traced.
- The gate names `evidence-layer gather` as the way to gather when there is a
  list and the project named no command of its own - no `evidenceLayer.gather`
  and no `evidence` script.

### 7. The same shape in the library

`gatherEvidence({ steps })` takes `name`, `kind`, `command` and `timeoutMs` as
the list does. There a step may also have `args`, an array that no shell reads,
`env`, and a `skipReason`. Its `reader` is a `Summariser` function: the names
belong to the command, because the core knows no report format. `steps`
together with `plan`, `summaries` or `audit` throws. No new runtime export.

This is where computed steps belong: a script that knows which files changed
builds the array and passes it.

## Does it fit the consumer?

[The roadmap of 2026-11-16](../plans/roadmap-2026-11-16.md) says that if the
consumer's scoped gather cannot be written as this configuration, the
configuration is wrong. Held to that sentence:

| What the consumer runs                                 | As configuration         | Through the library                              |
|--------------------------------------------------------|--------------------------|--------------------------------------------------|
| Lint on the changed files                              | No                       | Yes, with `args`                                 |
| One typecheck per build variant, chosen from the diff  | Only the fixed full list | Yes, one step per variant with `env`             |
| Those typechecks in parallel, each in its own worktree | No                       | No. Steps run one after another, in one checkout |
| Tests near the change                                  | No                       | Yes, with `args`                                 |

So the configuration alone fails the test, and this record changes the test: **a fixed list is configuration, a computed one is a script over the
same steps.** Putting `{files}` placeholders and path filters into JSON would
build a small language before one project has tried the plain list. Both can be
added later without breaking anybody, because an unknown field is refused
today.

Parallel worktrees stay the consumer's own.

## Options not taken

- **A `.ts` or `.js` configuration file.** It could compute steps. The gate
  and `governance` would then have to run a project's code to learn what its
  checks are, and `governance` reads files on purpose.
- **Steps added after the four.** A project without a linter would still carry
  a skipped lint step, and the list would not be the whole truth.
- **`kind` optional, guessed from the command.** Point 1 above is what the
  guess gives.
- **Refusing a kind that disagrees with the command.** `pnpm test:types` could
  then not be listed without renaming the script.
- **A `pass` for a step left out by `on`.** It did not run, so the bundle says
  so.

## Consequences

- No id changes for a project without `steps`. Moving to a list can change the
  kind half of an id, and the finding's `fix` names the new one.
- A block that already carries a kind of the project's own - from
  `artifactId`'s fourth argument - can now get `claims/kind-mismatch` on a
  claim that passed. The notes for 0.23.0 say so
  first, under "What you may have to do".
- `evidenceLayer.steps`, `evidenceLayer.base` and the flags of `gather` join
  the list in [`compatibility.md`](../compatibility.md).
- This repository gathers from the list, and `scripts/gather-evidence.ts` is
  removed. Its `--skip` and `--audit` go with it.

## Left for later

- Counts for Oxlint and other linters, error counts for typechecks, coverage.
- `governance` reading `.vite-hooks/`.
- A line in the bundle when the list lost a step since the base. It would make
  a weakened list visible in every review.
- `{files}` and path filters in the configuration.
