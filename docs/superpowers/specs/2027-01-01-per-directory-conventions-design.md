# Per-directory conventions — design

**Date:** 2027-01-01
**Status:** approved
**Scope:** the `repo-structure-audit` skill (script + docs)

## Intent

The configuration added in the previous change is one file per repository. A monorepo
whose packages disagree cannot use it: one package calls its scratch directory `work/`,
another calls it `scratch/`, and the single file has to declare both names. The audit then
reports a directory that is perfectly ordinary in one package because the other package
uses that name.

The intent is that a repository states its conventions where they hold — a package's
configuration states that package's conventions — and the audit resolves them per file.

## Why now

This is the last of the three generalization items the TODO tracks. The first two — working
across harnesses, and not being tied to one workspace's layout — are done. What remains is
the resolution of the conventions themselves: the skill can express a convention, but only
one repository's worth of it.

## Goals

- A package can state its own conventions, and the audit applies them to that package's
  files only.
- A configuration file found further up still applies to everything not covered by a nearer
  one, so a repository-wide declaration is not lost when a package overrides part of it.
- The rules stay explainable in a sentence, and the resolution is the same everywhere the
  configuration is read.
- A repository with one configuration file behaves exactly as it does today.

## Non-goals

- **Not a way to change what a check means.** The configuration names things; the checks
  stay as they are.
- **Not a way to disable a check.** A project cannot turn a check off.
- **Not a second configuration format.** The file, the keys and the syntax stay as they are.

## Constraints

- The script keeps its zero-dependency property and stays a single runnable file.
- The built-in defaults keep applying underneath every configuration.
- A repository with one configuration file produces exactly the findings it does today.
- The configuration stays pure JSON with the same keys.

## Approaches considered

### How a nearer configuration relates to a further one

This is the decision the whole design turns on. The motivating case — two packages using
different names for the same thing — rules out one option immediately.

| Approach | Trade-off |
|---|---|
| **Per key: the nearest configuration that mentions the key wins** | A package that mentions `scratchDirs` has its own scratch directories; a key it does not mention still comes from the repository-level file. One sentence, and it generalizes the current rule. **Chosen.** |
| Lists union across the chain, nearest wins for numbers | The two packages would share every name, which is exactly the case this change exists to fix. The union cannot express "not here". Rejected. |
| The nearest configuration file replaces the further ones entirely | Simple, but a package that mentions one key silently discards every repository-wide setting it did not restate. A package adding one scratch directory would lose the repository's `agentDocLimit`. Rejected. |

### Where the chain is searched

| Approach | Trade-off |
|---|---|
| **From the file's own directory upward, then above the audited root** | A file is judged by the conventions of the place it lives. The search above the audited root keeps the behaviour a repository already relies on when a package is audited on its own. **Chosen.** |
| Only within the audited root | A package audited on its own would lose the monorepo's conventions. Rejected. |
| The audited root's configuration only | That is the behaviour this change replaces. Rejected. |

### Which keys are resolved per path

Every key. A key is a statement about the project — what a scratch directory is called, how
long an agent instruction file may be — and a project may state it differently in different
places. Resolving some keys per path and others per repository would leave the user with two
rules to learn.

The one key whose scope is inherently the root is the set of *root* documents, and it is
used only for root-level checks.

## The design

### Resolution

For a file at path `p`:

1. Collect the configurations that could apply, nearest first: the configuration in `p`'s own
   directory, then in each parent directory up to the audited root, then the configurations
   above the audited root (nearest first, up to the git repository root).
2. For each key independently, the first configuration in that list that mentions the key
   supplies the value. A key nobody mentions takes its built-in default.
3. A list is then extended with the built-in defaults, exactly as today. A number is the
   declared value; `0` still disables its check.

Because the resolution is per key, a package that mentions one key inherits the rest.

### Discovery

The audit walks the tree once. On entering a directory it reads that directory's
configuration file, if any, and merges it over the settings it inherited. The settings in
force therefore follow the tree, and the configuration files are recorded as they are found.

The same records answer a later question: which configuration governs a given file. That
lookup walks the file's ancestors and takes the nearest configuration that mentions the
key.

### Scope of each check

A check about the repository as a whole — the root documents, the root directory map, the
root clutter — uses the settings of the audited root. A check about a particular file or
directory — the agent instruction file size, the archive note, the stale path in a script —
uses the settings of that file's or directory's own place in the tree.

The packaging checks follow the package they concern: a package's developer directories are
the ones its own configuration names.

### The explicit `--config` flag

`--config <path>` names the configuration for the audited tree as a whole. It replaces the
search above the audited root and sits at the outermost layer of the chain; configurations
inside the tree still apply to the packages that declare them, because they are nearer.

### Errors

Every configuration file that is found is validated, wherever it is. An invalid one is
reported with its own path and its own problems, and the script exits `2` without running a
check — the same rule as before, applied to each file rather than to one.

## Testing

- A smoke test asserts that a package's configuration applies to that package and not to its
  sibling.
- A smoke test asserts that a key the package does not mention still comes from the
  repository-level file.
- A smoke test asserts that a key nobody mentions still takes its built-in default.
- A smoke test asserts that an invalid configuration in a subdirectory is reported with its
  path.
- The existing 124 assertions continue to pass, unchanged.

## What is left to the builder

Implement the resolution, apply it at each check, and add the tests. The decisions above are
settled; the mechanics are the builder's.
