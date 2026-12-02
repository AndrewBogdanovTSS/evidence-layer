import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { artifactId, formatArtifact } from '../src/core/artifact'
import { gatherEvidence } from '../src/core/gather'
import {
  LARGE_UNTRACKED_BYTES,
  RUNS_KEPT,
  buildSeal,
  changedPaths,
  checkFreshness,
  checkProvenance,
  freshnessMatters,
  publishRun,
  readCurrentRun,
  readKeptRuns,
  restsOnCurrentRun,
  sourceFingerprint,
  stateDir,
  toRootRelative,
} from '../src/core/seal'
import type { EarlierRuns, Run, SourceFingerprint } from '../src/core/seal'
import { sh } from './helpers/git'
import { budget } from './helpers/budget'

function repo(files: Record<string, string> = { 'src/a.js': 'a\n' }, commit = true): string {
  const dir = mkdtempSync(join(tmpdir(), 'el-seal-'))
  sh(dir, 'init', '-q')
  sh(dir, 'config', 'user.email', 't@t')
  sh(dir, 'config', 'user.name', 't')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  if (commit) {
    sh(dir, 'add', '-A')
    sh(dir, 'commit', '-qm', 'init')
  }
  return dir
}

function fp(dir: string, excluded: string[] = ['review.md']): SourceFingerprint {
  const result = sourceFingerprint(dir, excluded)
  if ('unverifiable' in result) throw new Error(result.unverifiable)
  return result.fingerprint
}

const block = (output: string, commit = 'f8ae76a', command = 'pnpm test') => {
  const id = artifactId(command, commit, output)
  return { id, text: formatArtifact(command, output, 0, { id, commit }), command, output }
}

type Block = ReturnType<typeof block>
const produced = (blocks: Block[]) => blocks.map((b) => ({ id: b.id, command: b.command, exitCode: 0, output: b.output }))

function publish(dir: string, blocks: Block[], excluded = ['review.md']) {
  const bundle = '# Evidence bundle\n\n' + blocks.map((b) => b.text).join('\n\n') + '\n'
  return publishRun(dir, { headSha: sh(dir, 'rev-parse', 'HEAD'), source: fp(dir, excluded), excluded, bundle, artifacts: produced(blocks) })
}

const review = (b: { id: string; text: string }) => '**Claim**: the suite passes.\n**Grounding**: VERIFIED[' + b.id + ']\n\n' + b.text

describe('paths outside the repository', () => {
  it('are left out of the exclusions, including a path on another Windows drive', () => {
    const dir = repo()
    // On Windows, `relative` across drives returns the other path whole - no
    // `../` to recognise - and git then refuses it as outside the repository.
    const drive = /^([a-z]):/i.exec(dir)?.[1]?.toUpperCase()
    const elsewhere = drive ? (drive === 'Q' ? 'R' : 'Q') + ':\\elsewhere\\bundle.md' : join(dir, '..', 'elsewhere', 'bundle.md')
    expect(toRootRelative(dir, [elsewhere, join(dir, 'review.md')], dir)).toEqual(['review.md'])
    const result = sourceFingerprint(dir, [elsewhere, 'review.md'])
    expect(result).toHaveProperty('fingerprint')
  })

  it('are inside it when the repository is reached by another spelling of its path', () => {
    // Git names the top level with symlinks resolved and Windows long names;
    // a working directory can hold a symlink (macOS's /var) or an 8.3 short
    // name (C:\Users\RUNNER~1). A link to the repository makes the same
    // mismatch on every platform - a junction, which Windows allows without
    // privileges and POSIX ignores as a type.
    const dir = repo()
    const link = dir + '-link'
    symlinkSync(dir, link, 'junction')
    expect(toRootRelative(link, [join(link, 'review.md')], link)).toEqual(['review.md'])
    const gathered = fp(link).treeId
    writeFileSync(join(link, 'review.md'), '# review\n')
    expect(fp(link).treeId).toBe(gathered)
  })
})

describe('sourceFingerprint', () => {
  it('ignores the review being written, and a commit of unchanged content - but not an edit to code', () => {
    const dir = repo()
    const gathered = fp(dir).treeId

    writeFileSync(join(dir, 'review.md'), '# review\n')
    expect(fp(dir).treeId).toBe(gathered)

    writeFileSync(join(dir, 'src/b.js'), 'b\n')
    const withB = fp(dir).treeId
    expect(withB).not.toBe(gathered)
    sh(dir, 'add', 'src/b.js')
    sh(dir, 'commit', '-qm', 'b')
    expect(fp(dir).treeId).toBe(withB)

    writeFileSync(join(dir, 'src/a.js'), 'changed\n')
    expect(fp(dir).treeId).not.toBe(withB)
  })

  it('never touches the real index', () => {
    const dir = repo()
    writeFileSync(join(dir, 'src/new.js'), 'n\n')
    const before = readFileSync(join(dir, '.git', 'index'))
    fp(dir)
    expect(readFileSync(join(dir, '.git', 'index')).equals(before)).toBe(true)
    expect(sh(dir, 'status', '--porcelain')).toContain('?? src/new.js')
  })

  it('works in a repository with no commits and no index file yet', () => {
    const dir = repo({ 'a.js': 'a\n' }, false)
    expect(existsSync(join(dir, '.git', 'index'))).toBe(false)
    expect(fp(dir).treeId).toMatch(/^[0-9a-f]{40}$/)
    expect(existsSync(join(dir, '.git', 'index'))).toBe(false)
  })

  it('records a large untracked file by metadata and calls the coverage partial', () => {
    const dir = repo()
    writeFileSync(join(dir, 'dump.bin'), '')
    truncateSync(join(dir, 'dump.bin'), LARGE_UNTRACKED_BYTES + 1)
    const result = fp(dir)
    expect(result.largeUntracked.map((f) => f.path)).toEqual(['dump.bin'])
    expect(result.coverage).toBe('partial')
    expect(sh(dir, 'cat-file', '-p', result.treeId + ':')).not.toContain('dump.bin')
  })

  it('is unverifiable in a sparse checkout rather than guessing', () => {
    const dir = repo()
    sh(dir, 'config', 'core.sparseCheckout', 'true')
    expect(sourceFingerprint(dir)).toEqual({ unverifiable: expect.stringContaining('core.sparseCheckout') })
  })

  it('keeps its state per worktree, where git puts it', () => {
    const dir = repo()
    const wt = dir + '-wt'
    sh(dir, 'worktree', 'add', '-q', wt)
    expect(readFileSync(join(wt, '.git'), 'utf8')).toMatch(/^gitdir: /)
    // Through `realpathSync.native`: git answers with an absolute path in its
    // own spelling, which on Windows is long names where `tmpdir()` has short.
    const state = stateDir(wt)
    expect(state && join(realpathSync.native(dirname(state)), basename(state))).toBe(
      join(realpathSync.native(join(dir, '.git', 'worktrees', basename(wt))), 'evidence-layer'),
    )
    expect(fp(wt).treeId).toBe(fp(dir).treeId)
  })
})

describe('sourceFingerprint moves for every change git can see, and names it', () => {
  // DEC-0005: editing any non-ignored file always moves the fingerprint. An
  // edit is one kind of change; these are the others a working tree has.
  const cases: [string, (dir: string) => void, string[], { skip?: boolean }?][] = [
    ['a deleted tracked file', (dir) => rmSync(join(dir, 'src/a.js')), ['src/a.js']],
    ['a renamed file - as its old path and its new one', (dir) => renameSync(join(dir, 'src/a.js'), join(dir, 'src/b.js')), ['src/a.js', 'src/b.js']],
    ['a deleted directory, every file in it', (dir) => rmSync(join(dir, 'src'), { recursive: true }), ['src/a.js', 'src/nested/c.js']],
    ['a deleted untracked file', (dir) => rmSync(join(dir, 'notes.txt')), ['notes.txt']],
    ['a symbolic link pointed elsewhere', (dir) => (rmSync(join(dir, 'link')), symlinkSync('src/nested/c.js', join(dir, 'link'))), ['link']],
    // Git records only the executable bit, and only where `core.fileMode` is
    // on - the default on POSIX; Windows has no bit to record, so no change.
    // Skipped there rather than left out, so the suite is one size everywhere
    // and the README's test count holds on every platform.
    ['a file made executable', (dir) => chmodSync(join(dir, 'src/a.js'), 0o755), ['src/a.js'], { skip: process.platform === 'win32' }],
  ]

  for (const [what, change, named, opts] of cases) {
    it(what, opts ?? {}, () => {
      const dir = repo({ 'src/a.js': 'a\n', 'src/nested/c.js': 'c\n' })
      symlinkSync('src/a.js', join(dir, 'link'))
      writeFileSync(join(dir, 'notes.txt'), 'untracked, not ignored\n')
      const before = fp(dir)
      change(dir)
      const after = fp(dir)
      expect(after.treeId).not.toBe(before.treeId)
      expect(changedPaths(dir, before, after)).toEqual(named)
    })
  }

  it('comes back to the same id when the change is undone, and does not move for an ignored file', () => {
    const dir = repo({ 'src/a.js': 'a\n', '.gitignore': 'build/\n' })
    const before = fp(dir).treeId
    renameSync(join(dir, 'src/a.js'), join(dir, 'src/b.js'))
    renameSync(join(dir, 'src/b.js'), join(dir, 'src/a.js'))
    expect(fp(dir).treeId).toBe(before)
    mkdirSync(join(dir, 'build'))
    writeFileSync(join(dir, 'build/out.js'), 'generated\n')
    expect(fp(dir).treeId).toBe(before)
  })

  // An edit that keeps a file's size, made in the second git last wrote the
  // index, matches every stat field Linux git compares - it reads timestamps
  // to the second. git rereads such a file only because its entry is not
  // older than the index ("racily clean"). A throwaway copy of the index
  // stamped with the moment it was copied is newer than that entry once the
  // copy falls in the next second, and the edit reads as no change: the seal
  // called changed code fresh, intermittently, in example.test.ts on Linux CI.
  // So the timing is made to happen rather than faked with utimes: commit and
  // edit inside one second, fingerprint in the next. Where git compares
  // sub-second times (git for Windows) it holds either way.
  it('moves for a same-size edit made in the second the index was written', () => {
    const waitUntil = (ready: () => boolean) => {
      while (!ready()) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
    }
    waitUntil(() => Date.now() % 1000 < 100)
    const dir = repo({ 'src/a.js': 'n + 1\n' })
    const before = fp(dir).treeId
    writeFileSync(join(dir, 'src/a.js'), 'n + 2\n')
    const second = Math.floor(statSync(join(dir, '.git', 'index')).mtimeMs / 1000)
    waitUntil(() => Math.floor(Date.now() / 1000) > second)
    expect(fp(dir).treeId).not.toBe(before)
  })

  it('makes a sealed run stale for a rename, naming both paths', () => {
    const dir = repo({ 'src/a.js': 'a\n' })
    const b = block('Tests 1 passed (1)')
    publish(dir, [b])
    renameSync(join(dir, 'src/a.js'), join(dir, 'src/renamed.js'))
    const current = readCurrentRun(dir)
    const finding = 'run' in current ? checkFreshness(dir, current.run) : null
    expect(finding).toMatchObject({ level: 'error', code: 'seal/stale' })
    expect(finding!.detail).toContain('src/a.js')
    expect(finding!.detail).toContain('src/renamed.js')
  })
})

describe('changedPaths', () => {
  it('names nested files in full, non-ASCII paths unquoted, and large untracked files', () => {
    const dir = repo({ 'src/core/a.ts': 'a\n', 'docs/ü.md': 'u\n' })
    const before = fp(dir)
    writeFileSync(join(dir, 'src/core/a.ts'), 'changed\n')
    writeFileSync(join(dir, 'docs/ü.md'), 'changed\n')
    writeFileSync(join(dir, 'big.log'), '')
    truncateSync(join(dir, 'big.log'), LARGE_UNTRACKED_BYTES + 1)
    expect(changedPaths(dir, before, fp(dir))).toEqual(['big.log', 'docs/ü.md', 'src/core/a.ts'])
  })
})

describe('runs', () => {
  it('publishes a run and reads back the same seal and bundle', () => {
    const dir = repo()
    const b = block('ok')
    const run = publish(dir, [b])
    const current = readCurrentRun(dir)
    expect('run' in current && current.run.seal.runId).toBe(run.seal.runId)
    expect(Object.keys(run.seal.artifacts)).toEqual([b.id])
  })

  it('says nothing was gathered rather than pretending, and refuses an edited bundle', () => {
    const dir = repo()
    expect(readCurrentRun(dir)).toEqual({ none: expect.stringContaining('no evidence') })
    const run = publish(dir, [block('ok')])
    writeFileSync(join(run.dir, 'bundle.md'), run.bundle + 'tampered\n')
    expect(readCurrentRun(dir)).toEqual({ broken: expect.stringContaining('edited after it was gathered') })
  })

  it('refuses a pointer that tries to leave the runs directory', () => {
    const dir = repo()
    publish(dir, [block('ok')])
    writeFileSync(join(stateDir(dir)!, 'current.json'), JSON.stringify({ schemaVersion: 1, runId: '../../x' }))
    expect(readCurrentRun(dir)).toEqual({ broken: 'current.json names an invalid run id' })
  })

  it('refuses a seal of the wrong shape', () => {
    const dir = repo()
    const run = publish(dir, [block('ok')])
    writeFileSync(join(run.dir, 'seal.json'), JSON.stringify({ schemaVersion: 2 }))
    expect(readCurrentRun(dir)).toEqual({ broken: expect.stringContaining('malformed seal') })
  })

  it('keeps the newest runs and the current one, and the last to finish is current', () => {
    const dir = repo()
    let last
    for (let i = 0; i < RUNS_KEPT + 2; i++) last = publish(dir, [block('ok ' + i)])
    const runs = readdirSync(join(stateDir(dir)!, 'runs'))
    expect(runs).toHaveLength(RUNS_KEPT)
    const current = readCurrentRun(dir)
    expect('run' in current && current.run.seal.runId).toBe(last!.seal.runId)
  })

  it('seals only the artifacts the gatherer produced, not a block that merely parses out of the bundle', () => {
    const dir = repo()
    const a = block('one')
    const stray = block('printed by a command', 'f8ae76a', 'pnpm lint')
    const seal = buildSeal({ headSha: 'x', source: fp(dir), excluded: [], bundle: a.text + '\n\n' + stray.text, artifacts: produced([a]) }, '20261018T000000000Z-000000')
    expect(Object.keys(seal.artifacts)).toEqual([a.id])
  })

  it('refuses two different artifacts under one short id instead of losing one', () => {
    const dir = repo()
    const a = block('one')
    const forged = a.text.replace('one', 'two')
    expect(() =>
      buildSeal({ headSha: 'x', source: fp(dir), excluded: [], bundle: a.text + '\n\n' + forged, artifacts: produced([a]) }, '20261018T000000000Z-000000'),
    ).toThrow(/share the id/)
  })
})

describe('freshnessMatters', () => {
  it('reads the kind from the sealed id, so a test run under an unrecognised command still goes stale', () => {
    expect(freshnessMatters('npm run check', 'tests-a3f91c')).toBe(true)
    expect(freshnessMatters('npm run check')).toBe(false)
    expect(freshnessMatters('git diff --stat a...b', 'diff-a3f91c')).toBe(false)
  })
})

describe('checkProvenance', () => {
  it('passes a block the gatherer wrote, including one with empty output', () => {
    const dir = repo()
    const b = block('ok')
    const empty = block('', 'f8ae76a', 'git status --porcelain=v1 --untracked-files=all')
    const run = publish(dir, [b, empty])
    const md = review(b) + '\n\n**Claim**: the tree is clean.\n**Grounding**: VERIFIED[' + empty.id + ']\n\n' + empty.text
    expect(checkProvenance(md, 'review.md', run).map((f) => f.level)).toEqual(['pass', 'pass'])
  })

  it('fails a block edited after it was gathered', () => {
    const dir = repo()
    const b = block('Tests 3 passed (3)')
    const run = publish(dir, [b])
    const found = checkProvenance(review(b).replace('3 passed (3)', '4 passed (4)'), 'review.md', run)
    expect(found[0]!.level).toBe('error')
    expect(found[0]!.detail).toContain('edited after it was gathered')
  })

  it('fails a block the gatherer never produced in this run', () => {
    const dir = repo()
    const run = publish(dir, [block('ok')])
    const found = checkProvenance(review(block('handwritten')), 'review.md', run)
    expect(found[0]!.detail).toContain('produced no artifact')
  })

  it('does not count trailing spaces, or CRLF line endings, as an edit', () => {
    const dir = repo()
    const b = block('ok')
    const run = publish(dir, [b])
    const reformatted = review({ ...b, text: b.text.split('\n').map((l) => l + '  ').join('\r\n') })
    expect(checkProvenance(reformatted, 'review.md', run)[0]!.level).toBe('pass')
  })
})

describe('checkFreshness', () => {
  it('passes until the code changes, and names what changed', () => {
    const dir = repo()
    const run = publish(dir, [block('ok')])
    writeFileSync(join(dir, 'review.md'), 'written after gathering\n')
    expect(checkFreshness(dir, run).level).toBe('pass')

    writeFileSync(join(dir, 'src/a.js'), 'edited after the tests ran\n')
    const stale = checkFreshness(dir, run)
    expect(stale.level).toBe('error')
    expect(stale.detail).toContain('src/a.js')
  })

  it('stays fresh across a commit that records content which did not change', () => {
    const dir = repo()
    writeFileSync(join(dir, 'src/b.js'), 'b\n')
    const run = publish(dir, [block('ok')])
    sh(dir, 'add', '-A')
    sh(dir, 'commit', '-qm', 'b')
    expect(checkFreshness(dir, run).level).toBe('pass')
  })

  it('is unverifiable, not a pass, when part of the source is only compared by metadata', () => {
    const dir = repo()
    writeFileSync(join(dir, 'dump.bin'), '')
    truncateSync(join(dir, 'dump.bin'), LARGE_UNTRACKED_BYTES + 1)
    const run = publish(dir, [block('ok')])
    expect(checkFreshness(dir, run).level).toBe('unverifiable')
    // Same size, new mtime: the metadata moved, so this is a change, not a gap.
    utimesSync(join(dir, 'dump.bin'), new Date(), new Date(Date.now() + 60_000))
    expect(checkFreshness(dir, run).level).toBe('error')
  })
})

describe('a citation from an earlier kept run (DEC-0010, C3)', () => {
  const earlier = (dir: string, current: Run): EarlierRuns => ({
    runs: readKeptRuns(dir, undefined, current.seal.runId),
    fingerprint: (excluded) => sourceFingerprint(dir, excluded),
    repo: dir,
  })
  const codes = (findings: { level: string; code: string }[]) => findings.map((f) => [f.level, f.code])

  it('passes when that run saw the files as they are now - a re-gather that changed nothing breaks no citation', () => {
    const dir = repo()
    // Same suite, same files, another second on the clock: a new id.
    const first = block('ok in 1.2s')
    publish(dir, [first])
    const current = publish(dir, [block('ok in 1.4s')])
    const findings = checkProvenance(review(first), 'review.md', current, earlier(dir, current))
    expect(codes(findings)).toEqual([['pass', 'seal/earlier-run']])
    expect(findings[0]!.detail).toContain('an earlier gather, of the files as they are now')
    // Each such citation was judged against its own run, so the current run's freshness is not asked on its behalf.
    expect(restsOnCurrentRun(findings)).toBe(false)
    // Without the kept runs handed over, it is what it was before 0.20.0.
    expect(codes(checkProvenance(review(first), 'review.md', current))).toEqual([['error', 'seal/not-gathered']])
  })

  it('is stale, naming the paths, when the code changed after that run', () => {
    const dir = repo()
    const first = block('ok in 1.2s')
    publish(dir, [first])
    writeFileSync(join(dir, 'src/a.js'), 'edited after the first gather\n')
    const current = publish(dir, [block('ok in 1.4s')])
    const [finding, ...rest] = checkProvenance(review(first), 'review.md', current, earlier(dir, current))
    expect(rest).toEqual([])
    expect(finding).toMatchObject({ level: 'error', code: 'seal/stale' })
    expect(finding!.detail).toContain('src/a.js')
    expect(finding!.fix).toContain('restamp review.md')
  })

  it('says so, as flaky, when the current run ran the same command over the same files and ended differently', () => {
    const dir = repo()
    const green = block('ok')
    publish(dir, [green])
    const redId = artifactId('pnpm test', 'f8ae76a', '1 failed')
    const red = { id: redId, text: formatArtifact('pnpm test', '1 failed', 1, { id: redId, commit: 'f8ae76a' }), command: 'pnpm test', output: '1 failed' }
    const current = publish(dir, [red])
    const findings = checkProvenance(review(green), 'review.md', current, earlier(dir, current))
    expect(codes(findings)).toEqual([['pass', 'seal/earlier-run'], ['flaky', 'seal/disagreeing-runs']])
    expect(findings[1]!.detail).toContain('exit 0')
    expect(findings[1]!.detail).toContain('exit 1')
    expect(findings[1]!.fix).toContain(redId)
  })

  it('still fails a block edited after the earlier run wrote it, and reads every kept run that holds together', () => {
    const dir = repo()
    const first = block('ok in 1.2s')
    const firstRun = publish(dir, [first])
    const current = publish(dir, [block('ok in 1.4s')])
    const edited = review(first).replace('ok in 1.2s', 'ok in 0.2s')
    expect(codes(checkProvenance(edited, 'review.md', current, earlier(dir, current)))).toEqual([['error', 'seal/edited']])
    expect(readKeptRuns(dir).map((r) => r.seal.runId).sort()).toEqual([firstRun.seal.runId, current.seal.runId].sort())
    // A run whose bundle was edited on disk backs nothing, and is left out.
    writeFileSync(join(firstRun.dir, 'bundle.md'), 'tampered')
    expect(readKeptRuns(dir).map((r) => r.seal.runId)).toEqual([current.seal.runId])
  })
})

describe('gatherEvidence publishes a sealed run', () => {
  const skipAll = ['typecheck', 'lockfile', 'test']

  it('seals a gather whose steps left the tree alone, leaving out the bundle and the review', async () => {
    const dir = repo()
    const out = join(dir, 'evidence.local.md')
    const result = await gatherEvidence({
      repo: dir,
      base: 'HEAD',
      out,
      skip: skipAll,
      plan: { lintCommand: () => 'node -e "process.stdout.write(\'lint ok\')"' },
    })
    expect(result.sealed).toBe(true)
    expect(result.treeChanged).toEqual([])
    const current = readCurrentRun(dir)
    expect('run' in current && current.run.seal.runId).toBe(result.runId)
    expect('run' in current && current.run.seal.excluded).toEqual(toRootRelative(dir, [out, join(dir, 'review.md')], dir))
    expect('run' in current && current.run.bundle).toBe(readFileSync(out, 'utf8'))
  })

  it('does not seal a gather whose step wrote into the tree, and says which step and which file', async () => {
    const dir = repo()
    const out = join(dir, 'evidence.local.md')
    const result = await gatherEvidence({
      repo: dir,
      base: 'HEAD',
      out,
      skip: skipAll,
      plan: { lintCommand: () => 'node -e "require(\'fs\').writeFileSync(\'src/generated.js\', \'x\')"' },
    })
    expect(result.sealed).toBe(false)
    expect(result.treeChanged).toEqual(['src/generated.js'])
    expect(readFileSync(out, 'utf8')).toContain('- during lint: `src/generated.js`')
    expect(readCurrentRun(dir)).toEqual({ none: expect.any(String) })
  })

  it('leaves the previous run current when a later gather is not sealed', async () => {
    const dir = repo()
    const out = join(dir, 'evidence.local.md')
    const good = await gatherEvidence({ repo: dir, base: 'HEAD', out, skip: [...skipAll, 'lint'] })
    await gatherEvidence({
      repo: dir,
      base: 'HEAD',
      out,
      skip: skipAll,
      plan: { lintCommand: () => 'node -e "require(\'fs\').writeFileSync(\'src/generated.js\', \'x\')"' },
    })
    const current = readCurrentRun(dir)
    expect('run' in current && current.run.seal.runId).toBe(good.runId)
    rmSync(join(dir, 'src/generated.js'))
  })
})

describe('checkProvenance - a block from an earlier gather', () => {
  it('names the kept run it came from and the current id for the same command', () => {
    const dir = repo()
    const old = block('Tests 3 passed (3)')
    const kept = publish(dir, [old])
    const now = block('Tests 4 passed (4)')
    const run = publish(dir, [now])
    const found = checkProvenance(review(old), 'review.md', run)
    expect(found[0]).toMatchObject({ level: 'error', code: 'seal/not-gathered' })
    expect(found[0]!.detail).toContain('run ' + kept.seal.runId)
    expect(found[0]!.detail).toContain(now.id)
  })

  it('still says "by hand" when no kept run produced the block', () => {
    const dir = repo()
    const run = publish(dir, [block('ok')])
    const found = checkProvenance(review(block('handwritten', 'f8ae76a', 'pnpm lint')), 'review.md', run)
    expect(found[0]!.detail).toContain('written by hand')
    expect(found[0]!.detail).not.toContain('current run\'s')
  })
})

describe('gatherEvidence - what it calls the change', () => {
  const skipAll = ['typecheck', 'lockfile', 'test']

  it('counts uncommitted and untracked changes in the plan, and shows them in a block of their own', async () => {
    const dir = repo({ 'src/a.js': 'a\n', 'src/c.js': 'c\n' })
    writeFileSync(join(dir, 'src/a.js'), 'edited\n')
    writeFileSync(join(dir, 'src/new.js'), 'new\n')
    writeFileSync(join(dir, 'review.md'), '# review\n')
    const out = join(dir, 'evidence.local.md')
    let planned: string[] = []
    const result = await gatherEvidence({
      repo: dir,
      base: 'HEAD',
      out,
      skip: skipAll,
      plan: { lintCommand: (files) => ((planned = files), 'node -e "process.stdout.write(\'lint ok\')"') },
    })
    expect(result.changedFiles).toEqual(['src/a.js', 'src/new.js'])
    expect(result.committedFiles).toEqual([])
    expect(planned).toEqual(['src/a.js', 'src/new.js'])
    const bundle = readFileSync(out, 'utf8')
    expect(bundle).toContain('- Files in diff: 2')
    const section = (name: string) => new RegExp('## ' + name + '\\n\\n```artifact:[^\\n]*\\n\\$ ([^\\n]*)\\n([\\s\\S]*?)```').exec(bundle)!
    // The committed diff keeps its command, so its id does not move.
    expect(section('diff')[1]).toMatch(/^git diff --stat [0-9a-f]{40}\.\.\.[0-9a-f]{40}$/)
    expect(section('uncommitted')[1]).toBe('git diff --stat HEAD')
    expect(section('uncommitted')[2]).toContain('src/a.js')
    expect(section('working tree')[2]).toContain('?? src/new.js')
    expect(bundle).not.toMatch(/## uncommitted[\s\S]*review\.md[\s\S]*## working tree/)
  })

  it('adds no uncommitted block on a clean tree', async () => {
    const dir = repo()
    const out = join(dir, 'evidence.local.md')
    const result = await gatherEvidence({ repo: dir, base: 'HEAD', out, skip: [...skipAll, 'lint'] })
    expect(result.changedFiles).toEqual([])
    expect(readFileSync(out, 'utf8')).not.toContain('## uncommitted')
  })

  it('records the gather command and base in the seal, and stops a step at its own timeout', async () => {
    const dir = repo()
    const out = join(dir, 'evidence.local.md')
    await gatherEvidence({
      repo: dir,
      base: 'HEAD',
      out,
      skip: ['typecheck', 'lockfile', 'test'],
      gatherCommand: 'make evidence',
      plan: { lintCommand: () => 'node -e "setTimeout(() => {}, 20000)"' },
      timeoutMs: { lint: 500 },
    })
    const current = readCurrentRun(dir)
    expect('run' in current && current.run.seal).toMatchObject({ gatherCommand: 'make evidence', base: 'HEAD' })
    expect(readFileSync(out, 'utf8')).toContain('timed out before reporting a result')
  }, budget(30_000))

  it('names the configured gather command, and prints each artifact block once', async () => {
    const dir = repo({ 'src/a.js': 'a\n', 'package.json': JSON.stringify({ scripts: { evidence: 'node gather.js' } }) })
    const out = join(dir, 'evidence.local.md')
    // Two steps running one command - this repository's own lint and typecheck
    // - give one artifact, which is still printed only once.
    const check = () => 'node -e "process.stdout.write(\'checked\')"'
    const result = await gatherEvidence({
      repo: dir,
      base: 'HEAD',
      out,
      skip: ['lockfile', 'test'],
      plan: { lintCommand: check, typecheckCommand: check },
    })
    const bundle = readFileSync(out, 'utf8')
    expect(bundle).toContain('Generated by `npm run evidence` against HEAD.')
    const current = readCurrentRun(dir)
    const ids = 'run' in current ? Object.keys(current.run.seal.artifacts) : []
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) expect(bundle.split('```artifact:' + id).length - 1, id).toBe(1)
    expect(result.sealed).toBe(true)

    await gatherEvidence({ repo: dir, base: 'HEAD', out, skip: [...skipAll, 'lint'], gatherCommand: 'make evidence' })
    expect(readFileSync(out, 'utf8')).toContain('Generated by `make evidence` against HEAD.')
  })
})
