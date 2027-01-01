# Per-path exemption — design

**Date:** 2027-01-01
**Status:** approved
**Scope:** the `repo-structure-audit` skill (script + schema + docs + tests)

## Intent

The configuration names conventions, but a repository cannot say "everywhere except this
one directory": a `scratchDirs` entry applies under every directory the declaring
configuration covers. The workaround — a config file in the exception's own directory
declaring an empty list — splits the rule across two files and puts the exception far
from the rule it modifies.

The intent is that the rule and its exception live in one file: the declaring
configuration also names the paths the convention does not apply to.

## What was already there (verified before building)

The workaround works: a package config declaring `scratchDirs: []` overrides the root's
declaration for its subtree. The gap is structural, not functional — one rule, two files.

## Goals

- The rule and its exception live in one file.
- The exception covers the path itself and its subtree.
- The exception silences the whole convention at that path — declared and built-in alike.
- The configuration cannot be made unsound: an unknown sub-key or a non-object `except`
  is an error, like every other configuration problem.

## Non-goals

- **Not per-path exemptions for every key.** `outputDirs` is matched against the first
  segment of a path literal in a script, which has no directory of its own; exempting it
  by path has no meaning. The other five directory-name keys are covered.
- **No un-exempt.** An exemption only narrows; there is no syntax to re-enable a
  convention at a path an ancestor exempted. YAGNI — the package config can restate the
  convention for its own subtree if it truly disagrees.
- **No glob in exempt paths.** A path is a path. The subtree rule makes globs redundant
  for the motivating case.

## Approaches considered

### How the exception is expressed

| Approach | Trade-off |
|---|---|
| **A top-level `except` object keyed by convention** | One new key; the sub-key is the convention being waived, so the file reads "scratchDirs, except here". **Chosen.** |
| Per-entry object form, `{"work": {"except": [...]}}` inside the list | Changes the shape of existing keys and every consumer of them. Rejected. |
| A separate top-level list of `{path, key}` pairs | Reads as a second configuration language. Rejected. |
| `except` as a sibling of `extends` with the same per-key nearest-wins resolution | One package's `except` would silently discard the root's exemptions it does not restate — the exact failure mode the per-key resolution exists to avoid... for declarations. For exemptions the opposite holds: they only narrow, so unioning them is monotone and safe. **Union chosen** (see below). |

### How exemptions resolve down the chain

| Approach | Trade-off |
|---| paths union across the chain | Exemptions only narrow, so unioning is monotone: every configuration's narrowing applies, and a package cannot accidentally re-enable what the root waived. Predictable, and the rule is one sentence. **Chosen.** |
| Nearest-wins like every other key | A package config that mentions `except` for one key would silently discard the root's exemptions for the other keys. Rejected. |
| Nearest-wins per sub-key | Same problem, narrower. Rejected. |

## The design

### The `except` key

`except` maps a convention key to the paths it does not apply to:

```json
{
  "scratchDirs": ["work"],
  "except": { "scratchDirs": ["packages/legacy/work"] }
}
```

Each path is relative to the configuration file that declares it — the same rule
`extends` follows — and covers the path itself and everything below it. At an exempt
path the convention is inert: the declared globs do not match and neither do the
built-ins. Exemptions are supported for the directory-name conventions: `scratchDirs`,
`archiveDirs`, `quarantineDirs`, `skipDirs` and `devDirs`.
`outputDirs` is deliberately excluded: it is matched against the first segment of a
path literal in a script, which has no directory of its own.

### Resolution

`except` is resolved at load time: each path is turned into an audit-root-relative path
using the declaring file's own directory as the base. The chain merge unions the
exemption maps across the whole chain — every configuration's narrowing applies. This is
the one place the chain does not resolve nearest-wins, and the reason is direction:
declarations assert, exemptions only narrow, so unioning is monotone and a package
cannot accidentally re-enable what the root waived.

### Validation

`except` must be an object. A sub-key not in the exemptable set is an error with a
suggestion (`unknown key "except.scratchDir" (did you mean "except.scratchDirs"?)`), a
sub-value that is not an array of non-empty strings is an error — the same rule every
other key follows. The schema carries the same five sub-keys; the parity test asserts
the top-level keys stay in agreement.

## Testing

- An excepted path is audited while the same-named directory elsewhere still follows the
  convention.
- The exemption covers the subtree.
- A built-in convention is waived at an exempt path.
- An exempted quarantine directory's contents are audited.
- An exempted dev dir is not reported by the packaging check.
- An unknown sub-key and a non-object `except` are reported.
- The full suite keeps passing; the workspace audits unchanged.
