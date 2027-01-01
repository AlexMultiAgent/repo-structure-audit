# Composed configuration sources — design

**Date:** 2027-01-01
**Status:** approved
**Scope:** the `repo-structure-audit` skill (script + docs + tests)

## Intent

A repository whose conventions come from two independent sources — a team-wide file and a
product-wide file — can already compose them: `extends` takes an array, and each key is
resolved independently. What could not be composed was the command line: `--config` given
twice silently used only the first file, and the second path could be mistaken for the
audit root.

The intent is that every place a configuration can be named accepts several, composed
under the same precedence rule the rest of the configuration follows.

## What was already there (verified before building)

Empirical checks against the previous release confirmed:

- `extends` naming two files works: each key resolves independently, the first named wins
  where they overlap.
- A file included through another (three-deep nesting) works.
- A diamond (two files including the same base) works without a spurious cycle report.
- Swapping the order of two `extends` entries swaps which file wins — the precedence is
  the order, as documented.

So the gap was not in the resolution; it was that nothing locked the behaviour in, and the
`--config` flag contradicted it.

## Goals

- `--config` may be given more than once; the files compose in the order given.
- The multi-source composition is locked in by tests, so it cannot regress silently.
- The precedence rule stays one sentence: files compose in the order given, the first wins.

## Non-goals

- **No new syntax.** No `includes:` key, no glob patterns in `extends` (a glob in
  `extends` stays an error — the file it names does not exist).
- **No merge strategies per key.** The nearest-mention-wins rule stays universal.

## The design

### The `--config` flag

`--config <path>` may be repeated. The files are composed in the order given; for each
key, the first file that mentions it wins. The flag replaces the search above the audited
root, exactly as a single `--config` did; configurations inside the tree still apply to
the packages that declare them, because they are nearer.

The argument parser collects every `--config` and its value, and excludes both from the
candidates for the audit root. A `--config` whose value is missing or another flag is an
error, as before.

### The settings interface

`createSettings` takes `configPaths` (an array) instead of `configPath` (a single path).
`findConfigsAbove` resolves each named file and returns them in the given order; a file
that does not exist is an error naming that file.

## Testing

- A smoke test asserts two `extends` files compose: each carries one key, and both apply.
- A smoke test asserts the first named `extends` file wins over the later one.
- A smoke test asserts a file included through another applies.
- A smoke test asserts two `--config` files compose, with the observable-convention trick
  (a limit *higher* than built-in makes the second file's effect distinguishable from the
  default — a lower limit would look identical to the built-in one).
- A smoke test asserts the first `--config` wins where the two overlap.

## What is left to the builder

None. The decisions above are settled.
