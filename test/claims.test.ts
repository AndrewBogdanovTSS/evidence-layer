import { describe, expect, it } from 'vitest'
import { formatGradeMix, gradeMix, lintClaims, unclaimedResults } from '../src/core/claims'
import { artifactId, formatArtifact } from '../src/core/artifact'

const F = '`'.repeat(3)
const lint = (md: string, opts?: { expectedHeadSha?: string }) => lintClaims(md, 'test.md', opts)
const errors = (md: string, opts?: { expectedHeadSha?: string }) => lint(md, opts).filter((f) => f.level === 'error')
const warnings = (md: string) => lint(md).filter((f) => f.level === 'warning')

const LEGACY_FENCE = [F + 'artifact', '$ pnpm test', 'Tests 71 passed (71)', 'exit: 0', F].join('\n')

function addressed(command: string, output: string, commit: string): { id: string; block: string } {
  const id = artifactId(command, commit, output)
  return { id, block: formatArtifact(command, output, 0, { id, commit }) }
}

describe('grounding tags', () => {
  it('fails a claim with no tag at all', () => {
    expect(errors('**Claim**: the engine is deterministic.')[0]!.detail).toContain('no grounding tag')
  })


  it('accepts VERIFIED[id] addressed anywhere in the document, not just nearby', () => {
    const { id, block } = addressed('pnpm test', 'ok', 'f8ae76a')
    const md = block + '\n\nsome unrelated prose\n\n**Claim**: the suite passes.\n**Grounding**: VERIFIED[' + id + ']'
    const found = errors(md)
    expect(found).toHaveLength(0)
  })

  it('does not warn about the deprecated syntax when the addressed form is used', () => {
    const { id, block } = addressed('pnpm test', 'ok', 'f8ae76a')
    const md = block + '\n\n**Claim**: x.\n**Grounding**: VERIFIED[' + id + ']'
    expect(warnings(md)).toHaveLength(0)
  })

  it('rejects a phantom artifact id', () => {
    const md = '**Claim**: the suite passes.\n**Grounding**: VERIFIED[tests-000000]'
    expect(errors(md)[0]!.detail).toContain('does not exist in this document')
  })

  it('rejects an artifact collected at a different commit than the review claims', () => {
    const { id, block } = addressed('pnpm test', 'ok', 'aaaaaaa')
    const md = block + '\n\n**Claim**: x.\n**Grounding**: VERIFIED[' + id + ']'
    const found = errors(md, { expectedHeadSha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' })
    expect(found[0]!.detail).toContain('collected at')
  })

  it('accepts a matching commit prefix against a full expected sha', () => {
    const { id, block } = addressed('pnpm test', 'ok', 'f8ae76a')
    const md = block + '\n\n**Claim**: x.\n**Grounding**: VERIFIED[' + id + ']'
    expect(errors(md, { expectedHeadSha: 'f8ae76a0cd2194fcef3e6c69cf9478c4a5bc07ab' })).toHaveLength(0)
  })

  it('warns - not errors - when one id backs more than the shotgun threshold of claims', () => {
    const { id, block } = addressed('pnpm test', 'ok', 'f8ae76a')
    const claims = Array.from(
      { length: 3 },
      (_, i) => '**Claim**: claim ' + i + '.\n**Grounding**: VERIFIED[' + id + ']',
    ).join('\n\n')
    const md = block + '\n\n' + claims
    expect(errors(md)).toHaveLength(0)
    expect(warnings(md).some((w) => w.detail.includes('at most'))).toBe(true)
  })

  it('does not warn when an id backs claims at or under the threshold', () => {
    const { id, block } = addressed('pnpm test', 'ok', 'f8ae76a')
    const claims = Array.from(
      { length: 2 },
      (_, i) => '**Claim**: claim ' + i + '.\n**Grounding**: VERIFIED[' + id + ']',
    ).join('\n\n')
    const md = block + '\n\n' + claims
    expect(warnings(md).some((w) => w.detail.includes('at most'))).toBe(false)
  })

  it('accepts a repo file as a citation for DOCUMENTED', () => {
    const md = '**Claim**: the boundary is enforced.\n**Grounding**: DOCUMENTED - see `eslint.config.js`.'
    expect(errors(md)).toHaveLength(0)
  })

  it('fails DOCUMENTED that cites nothing', () => {
    expect(errors('**Claim**: the guideline says so.\n**Grounding**: DOCUMENTED')[0]!.detail).toContain('cites nothing')
  })

  it('requires two or more steps for INFERRED', () => {
    const one = '**Claim**: it follows.\n**Grounding**: INFERRED\n\n1. only one step.'
    expect(errors(one)[0]!.detail).toContain('1 numbered step')

    const two = '**Claim**: it follows.\n**Grounding**: INFERRED\n\n1. first.\n2. second.'
    expect(errors(two)).toHaveLength(0)
  })

  it('treats an honest UNVERIFIED as a pass, not a failure', () => {
    expect(lint('**Claim**: worth doing.\n**Grounding**: UNVERIFIED')[0]!.level).toBe('pass')
  })
})

describe('prose that cannot be wrong', () => {
  it('flags a vague comparative', () => {
    expect(errors('The new timer is more robust.')).toHaveLength(1)
  })

  it('accepts the same sentence when it admits it is unchecked', () => {
    expect(errors('UNVERIFIED: the new timer is more robust.')).toHaveLength(0)
  })

  it('flags unchecked equivalence', () => {
    expect(errors('The two paths should be equivalent.')).toHaveLength(1)
  })

  it('flags a success word with no stated effect', () => {
    expect(errors('I ran it locally and it works.')).toHaveLength(1)
  })

  it('accepts a success word with an effect nearby', () => {
    const md = 'The clear delay is fixed.\n\n**Effect**: the CLEARING phase now ends after 400 ms; fingerprints unchanged.'
    expect(errors(md)).toHaveLength(0)
  })

  it('warns rather than fails on flattery', () => {
    const found = lint("You're probably right about that.")
    expect(found.some((f) => f.level === 'warning')).toBe(true)
    expect(found.some((f) => f.level === 'error')).toBe(false)
  })

  it('does not flag an untagged, ordinary opinion - the taste boundary this layer does not judge', () => {
    // This is the documented boundary from `docs/evidence-layer.md`, not the
    // roadmap's original suggested wording ("cleaner"), which is already
    // banned language by design rather than an example of unjudged taste.
    expect(errors('This will be hard to maintain.')).toHaveLength(0)
  })
})

describe('false positives - the reason people switch checkers off', () => {
  it('ignores everything inside a fenced block', () => {
    const md = ['Quoting a bad review:', '', F, 'it works and is more robust', F].join('\n')
    expect(errors(md)).toHaveLength(0)
  })

  it('does not fire on ordinary English containing "the same"', () => {
    expect(errors('This is the same review, repaired.')).toHaveLength(0)
  })

  it('does not treat a hypothetical as a success claim', () => {
    expect(errors('It could not be tested without a GPU.')).toHaveLength(0)
  })
})

describe('gradeMix - how the claims are graded, as written', () => {
  it('tells a review of honest UNVERIFIED claims from one of verified ones', () => {
    const md = [
      '**Claim**: Tests pass.', '**Grounding**: UNVERIFIED', '',
      '**Claim**: Lint is clean.', '**Grounding**: UNVERIFIED', '',
      '**Claim**: The docs say so.', '**Grounding**: DOCUMENTED #12', '',
      '**Claim**: No grade.', '',
      '```', '**Claim**: an example inside a fence', '```',
    ].join('\n')
    const mix = gradeMix(md)
    expect(mix).toEqual({ claims: 4, verified: 0, documented: 1, inferred: 0, unverified: 2, ungraded: 1 })
    expect(formatGradeMix(mix)).toBe('0 of 4 claims VERIFIED - 1 DOCUMENTED, 0 INFERRED, 2 UNVERIFIED, 1 with no grade')
  })
})

// The cutover DEC-0002 set for 2026-12-06, made in 0.22.0: a dated test held
// the suite red from that day until a release made it, and this replaced it.
describe('bare VERIFIED', () => {
  it('is an error, whatever block sits below it, and the fix cites the one run of the kind the claim names', () => {
    const tests = addressed('pnpm test', 'Tests 71 passed (71)', 'abc1234')
    const md = '**Claim**: all 71 tests pass.\n**Grounding**: VERIFIED\n\n' + tests.block + '\n'
    const found = lint(md).filter((f) => f.code === 'claims/bare-verified')
    expect(found.map((f) => f.level)).toEqual(['error'])
    expect(found[0]!.fix).toContain('**Grounding**: VERIFIED[' + tests.id + ':')
    expect(lint(md).some((f) => f.level === 'pass' && f.claim === 'all 71 tests pass.')).toBe(false)
  })

  it('offers every run when the claim names no kind, or more than one run fits', () => {
    const one = addressed('pnpm test', 'Tests 71 passed (71)', 'abc1234')
    const two = addressed('pnpm test --shard 2', 'Tests 12 passed (12)', 'abc1234')
    const md = '**Claim**: the suite passes.\n**Grounding**: VERIFIED\n\n' + one.block + '\n\n' + two.block + '\n'
    const fix = lint(md).find((f) => f.code === 'claims/bare-verified')!.fix!
    expect(fix).toBe('mark the claim UNVERIFIED, or cite one of these runs as VERIFIED[<id>]: ' + one.id + ', ' + two.id)
  })

  it('has no block to stand beside: an id-less artifact fence is an ordinary code block', () => {
    const md = '**Claim**: the suite passes.\n**Grounding**: VERIFIED\n\n' + LEGACY_FENCE
    expect(lint(md).find((f) => f.code === 'claims/bare-verified')!.fix).toBe(
      'mark the claim UNVERIFIED, or gather evidence and cite a run from it',
    )
  })
})

// DEC-0014: observed, never acted on. The two lists below are the corpus -
// add the sentence that surprised you to the side it belongs on.
describe('a result reported outside any claim', () => {
  const REPORTS = [
    'Done. I added mul(), ran the full test suite and all 12 tests pass.',
    'Lint is clean and the typecheck passes.',
    'All 71 tests pass and lint is clean.',
    'I ran 71 tests.',
    'The suite ran and 3 tests failed.',
    'Typecheck reports no errors.',
  ]
  const NOT_REPORTS = [
    'It works now and is much cleaner.',
    'This adds 3 tests for the parser.',
    'Make sure the tests pass before merging.',
    'The tests should pass once the fixture lands.',
    'Do the tests pass on Windows?',
    'If the tests pass, merge it.',
    'This will be hard to maintain.',
    'I touched 12 files and renamed the lint config.',
    'The build is green.',
  ]

  it.each(REPORTS)('reads as one: %s', (sentence) => {
    expect(unclaimedResults(sentence).map((u) => u.line)).toContain(1)
  })

  it.each(NOT_REPORTS)('does not: %s', (sentence) => {
    expect(unclaimedResults(sentence)).toEqual([])
  })

  // Issue 18: a path in backticks named a kind of run and a success word on
  // its own, and a sentence that only cited the file warned.
  it.each([
    'See `src/transformers/tests/clean.test.ts`.',
    'See `src/transformers/tests/parser.test.ts`.',
    'The cleanup is in `src/clean.ts`.',
    'Run ``pnpm test -- clean`` to see `all 12 tests pass`.',
  ])('does not read what is inside backticks: %s', (sentence) => {
    expect(unclaimedResults(sentence + '\n')).toEqual([])
  })

  it('still reads the prose around a code span, and reports the sentence as written', () => {
    const line = 'I ran `pnpm test` in `e.g. this`. All 12 tests pass in `src/clean.test.ts`.'
    expect(unclaimedResults(line).map((u) => u.sentence)).toEqual(['All 12 tests pass in `src/clean.test.ts`.'])
  })

  it('leaves a claim alone - its line, its grounding and its numbered chain - and anything fenced, tabled or quoted', () => {
    const md = [
      '**Claim**: All 12 tests pass.', '**Grounding**: INFERRED', '1. the tests pass locally', '2. lint is clean too', '',
      '```', 'all 12 tests pass', '```', '',
      '| check | result |', '|---|---|', '| tests | all 12 tests pass |', '',
      '> all 12 tests pass', '',
      'Typecheck passes too.',
    ].join('\n')
    expect(unclaimedResults(md).map((u) => [u.line, u.kinds])).toEqual([[16, ['types']]])
  })

  it('is a warning in a review, with the fix, and is not said twice where a prose rule already failed the line', () => {
    const quiet = lintClaims('**Claim**: x.\n**Grounding**: UNVERIFIED\n\nAll 12 tests pass and lint is clean.\n', 'r.md')
    expect(quiet.filter((f) => f.code === 'claims/unclaimed-result').map((f) => [f.level, f.line])).toEqual([['warning', 4]])
    expect(quiet.find((f) => f.code === 'claims/unclaimed-result')!.fix).toContain('**Claim**:')
    // "passes" with no Effect is already claims/success-without-effect, an error, on that line.
    const twice = lintClaims('**Claim**: x.\n**Grounding**: UNVERIFIED\n\nTypecheck passes.\n', 'r.md').filter((f) => f.line === 4)
    expect(twice.map((f) => f.code)).toEqual(['claims/success-without-effect'])
    // A conversational reply is not linted for prose at all: the gate only counts.
    expect(lintClaims('All 12 tests pass.', 'final message', { prose: false })).toEqual([])
  })
})
