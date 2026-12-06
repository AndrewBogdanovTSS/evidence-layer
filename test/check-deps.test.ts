/**
 * `check:deps` exempts `@arethetypeswrong/core` because the build turns it on
 * as tsdown's `attw` option, never by the package's name. The exemption has to
 * follow the forms that turn it on - it went stale once when `attw: true`
 * became an options object - and still has to fail when the option is gone or
 * off, or it is an unconditional pass.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkDependency } from '../scripts/check-deps'

const ATTW = '@arethetypeswrong/core'
const dirs: string[] = []

/** The level `check:deps` gives attw against a `tsdown.config.ts` of `config`, or none when null. */
function levelFor(config: string | null): string {
  const repo = mkdtempSync(join(tmpdir(), 'check-deps-'))
  dirs.push(repo)
  if (config !== null) writeFileSync(join(repo, 'tsdown.config.ts'), config)
  return checkDependency(ATTW, repo, '').level
}

const config = (attw: string): string => `export default defineConfig({\n  publint: true,\n  ${attw}\n})\n`

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('check:deps attw exemption', () => {
  it('passes attw turned on as `true` or as an options object', () => {
    expect(levelFor(config('attw: true,'))).toBe('pass')
    expect(levelFor(config("attw: { level: 'error' },"))).toBe('pass')
    expect(levelFor(config('attw: {\n    profile: "node16",\n  },'))).toBe('pass')
  })

  it('warns when the option is removed, turned off, commented out or the file is gone', () => {
    expect(levelFor(config(''))).toBe('warning')
    expect(levelFor(config('attw: false,'))).toBe('warning')
    expect(levelFor(config('// attw: true,'))).toBe('warning')
    expect(levelFor(null)).toBe('warning')
  })

  it("passes this repository's own build config", () => {
    expect(checkDependency(ATTW, join(import.meta.dirname, '..'), '').level).toBe('pass')
  })
})
