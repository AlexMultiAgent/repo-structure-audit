# Per-entry exemption — design

**Date:** 2027-01-01
**Status:** approved
**Scope:** the `repo-structure-audit` skill (script + schema + docs + tests)

## Intent

`except` waives a whole convention at a path: exempting `scratchDirs` at `packages/legacy`
makes every scratch name inert there, including the built-in `tmp`. A repository that
wants to waive one declared name but keep the others cannot.

The intent is that an exemption can name the entry it waives.

## Goals

- An exemption may target one declared entry, leaving the other entries and the built-ins
  active at the exempt path.
- The two forms compose: a whole-key waiver in one configuration, a per-entry waiver in
  another, both applying.
- A per-entry waiver never touches the built-ins — that is what the whole-key form is for.

## Non-goals

- **No waiver of a built-in by name.** The per-entry form targets declared entries; the
  built-in scratch names are a regular expression, not a list of names, so there is no
  entry to name. A repository wanting a built-in waived uses the whole-key form.
- **No validation that the waived entry exists.** Another configuration in the chain may
  declare the same entry string, so a waiver for an entry this file does not declare is
  not necessarily dead configuration.

## Approaches considered

### How the per-entry form is written

| Approach | Trade-off |
|---|---|
| **Object form: `"except": {"scratchDirs": {"work": ["packages/legacy"]}}`** | The waiver names the entry it waives, reading "work, except here". The array form stays for the whole-key case. **Chosen.** |
| A `"waive"` key inside the entry list (`"scratchDirs": [{"name": "work", "except": [...]}]`) | Changes the shape of the declaration keys and every consumer. Rejected. |
| A magic `"all"` entry key | A third form and a reserved word inside a user-controlled namespace. Rejected — an early draft of the tests invented it and it was removed. |

### What the entry name matches

| Approach | Trade-off |
|---|---|
| **The waiver key is the raw entry string, matched as a glob** | `"work"` waives the entry `work`; a waiver key may itself be a glob (`"shed*"`), reusing the machinery the declarations already have. **Chosen.** |
| Exact string match only | A waiver could not cover a family of entries (`"shed*"`) without listing each. Rejected — but note the common case is exact, and the glob is the same syntax the entry itself uses. |

## The design

### The two forms

`except` sub-values take either form. The two forms never combine within a single
configuration file — an `except` sub-value is an array or an object — so a file that
wants both holds one and lets an ancestor configuration or `extends` hold the other.
Across the chain they compose by union, which the merge already does:

```json
// at the repository root
{ "scratchDirs": ["work"], "except": { "scratchDirs": ["packages/a"] } }
```

```json
// at packages/ — waives one entry, one package deeper
{ "except": { "scratchDirs": { "work": ["b"] } } }
```

### Matching

The waiver key is the raw entry string, matched as a glob against the candidate name,
when the candidate directory's path is covered by the waiver's paths. The entry patterns
are compiled once per settings object and cached.

### Resolution

Unchanged: exemptions union across the whole chain. A per-entry waiver is a narrowing of
a narrowing — still monotone.

### Consumers

All five exemptable conventions check per-entry waivers: the three glob keys in their
matchers, `skipDirs` in `shouldSkipDir`, and `devDirs` in both packaging consumers. A
per-entry dev-dir waiver filters the dev-dir list per package, so an exemption naming
`custom-dev` at `packages/b` leaves that package's other dev dirs reported.

## Testing

- A per-entry waiver audits the waived entry at the exempt path, while a sibling entry
  stays active there and the entry stays active elsewhere.
- The built-ins stay active at a per-entry exempt path.
- Per-entry waivers work for `skipDirs` and `devDirs`.
- A whole-key waiver in one file and a per-entry waiver in another compose by union.
- A per-entry waiver whose paths are not an array is reported.
- The full suite keeps passing; the workspace audits unchanged.
