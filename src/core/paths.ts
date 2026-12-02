/**
 * One directory, one spelling.
 *
 * The claim it makes falsifiable: two paths that name the same place compare
 * equal. They often do not as strings - git reports a repository's top level
 * with symlinks resolved and, on Windows, with long names, while Node's
 * `tmpdir()` and a shell's working directory may hold a symlink (macOS's
 * `/var`) or an 8.3 short name (`C:\Users\RUNNER~1`). Compared as written, a
 * file inside the repository reads as outside it.
 *
 * What it deliberately does not do: touch git, or decide what is inside what.
 * It only canonicalises; callers compare.
 */
import { existsSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

/** A path with every symlink in its existing part resolved, and the part that does not exist yet reattached. */
export function realish(path: string): string {
  let existing = resolve(path)
  const rest: string[] = []
  while (!existsSync(existing)) {
    const parent = dirname(existing)
    if (parent === existing) break
    rest.unshift(basename(existing))
    existing = parent
  }
  let real = existing
  try {
    // `.native`: the JavaScript implementation resolves symlinks but leaves a
    // Windows short name as written, which is half of what is needed here.
    real = realpathSync.native(existing)
  } catch {
    // Unreadable: compare the path as given rather than failing the write check.
  }
  return join(real, ...rest)
}
