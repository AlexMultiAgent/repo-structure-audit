# Shared conventions — design

**Date:** 2027-01-01
**Status:** approved
**Scope:** the `repo-structure-audit` skill (script + docs)

## Intent

A monorepo whose packages share most of their conventions has to repeat the shared part
in every package file, because a configuration can only be found in the directory that
holds it or in one of its ancestors. A shared file somewhere else — `config/audit-base.json`
— is out of reach of every package, so each package copies what it needs.

The intent is that a configuration can include another, so the shared part is written
once and named where it is needed.

## Why now

This is the last of the generalization items. The others — working across harnesses,
not being tied to one workspace's layout, and resolving the conventions per directory
— are done. What remains is the composition of configuration files with each other.

## Goals

- Conventions shared by several packages live in one file, included where they are needed.
- The precedence between a configuration and the one it includes is predictable.
- A file that includes itself is reported, not followed.
- A repository with one configuration file behaves exactly as it does today.

## Non-goals

- **Not a change to what the settings mean.** The keys, their kinds and their defaults
  are untouched; `extends` only says where a configuration's values come from.
- **Not a general rule engine.** A configuration still names things.

## Constraints

- The script keeps its zero-dependency property and stays a single runnable file.
- The configuration stays pure JSON with the same keys, plus one.
- The built-in defaults keep applying underneath every configuration.

## Approaches considered

### How the included file is reached

| Approach | Trade-off |
|---|---|
| **A path relative to the configuration file that names it** | The reference is read where it is written, and a file can be moved with the package that includes it. **Chosen.** |
| A path relative to the audit root | Every package would spell the shared file the same way, and moving the shared file breaks every reference. Rejected. |
| A path relative to the current working directory | Depends on where the audit was started from. Rejected. |

### How the included file and the including one are combined

| Approach | Trade-off |
|---|---|
| **The including file wins per key; the first file named wins over the later ones** | The same rule the directory chain already uses — the nearest configuration that mentions a key supplies its value. One rule, not two. **Chosen.** |
| The including file replaces the included one entirely | A package could not add one key of its own to a shared set without restating the set. Rejected. |
| The included file wins | The file naming another one would have less effect than the one named. Rejected. |

## The design

### The `extends` key

`extends` names other configuration files, as an array of paths relative to the
configuration file that names them:

```json
// at packages/beta/.repo-structure-audit.json
{ "extends": ["../../config/audit-base.json"] }
```

The named files are read and validated like any other configuration. Their values join
the chain directly after the file that names them, so the naming file is nearer than
what it names and wins.

### Precedence

The chain of configurations for a file, nearest first, is:

1. the configuration in the file's own directory,
2. the files it extends, in the order they are listed,
3. the configuration in each ancestor directory, and its extensions,
4. the configurations above the audited root, and their extensions.

Each key is then resolved on its own: the nearest configuration that mentions it
supplies its value, and a key nobody mentions takes the built-in default. This is the
rule the directory chain already used, extended to the files a configuration names.

### Errors

A named file that does not exist, is invalid, or forms a cycle is reported with the
configuration that named it, and the script exits `2` without running a check — the
same rule the other configuration problems follow. A cycle is detected by following the
references and noticing a file that is already being loaded, so a configuration cannot
include itself directly or through another file.

## Testing

- A smoke test asserts that a package including a shared file gets its conventions, and
  that a package that does not include it is unaffected.
- A smoke test asserts that the including file wins over the file it includes.
- A smoke test asserts that a missing included file is reported by name.
- A smoke test asserts that an include cycle is reported.
- The existing 138 assertions continue to pass, unchanged.

## What is left to the builder

Implement the resolution, apply it at each check, and add the tests. The decisions
above are settled; the mechanics are the builder's.
