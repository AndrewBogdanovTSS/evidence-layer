/**
 * The words an artifact id may open with, and whose each one is.
 *
 * The claim it makes falsifiable: none - this is plumbing, kept in one place
 * so the gatherer, the claim checks and the gate agree on which kinds carry
 * rules, which this package keeps for itself, and that any other word is a
 * project's own ([DEC-0015](../../docs/decisions/0015-a-project-lists-its-own-steps.md)).
 *
 * Not exported from the package: a project names a kind in its step list, and
 * nothing outside has to ask what a word means.
 */

/** The kinds a claim's words, counts and outcome are held to. */
export const RULE_KINDS: readonly string[] = ['lint', 'types', 'tests', 'lockfile', 'audit']

/** The kinds this package gives its own blocks: a command it did not recognise, the diff, the tree's status, an engine fingerprint. */
export const PACKAGE_KINDS: readonly string[] = ['cmd', 'diff', 'tree', 'engine']

/** Whether `kind` is a word a project chose - neither one with rules nor one this package uses. */
export const isOwnKind = (kind: string): boolean => !RULE_KINDS.includes(kind) && !PACKAGE_KINDS.includes(kind)
