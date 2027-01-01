# Configurable Conventions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a repository declare its own conventions in `.repo-structure-audit.json`, so the audit script recognises them without being edited.

**Architecture:** A new module `scripts/settings.mjs` owns every convention the audit knows — the built-in defaults and the repository's declaration — and exposes one settings object the checks read from. `audit-repo.mjs` becomes a consumer: it resolves the audit root, loads the settings, and asks the settings which names are scratch dirs, which files are agent instruction files, what the line limits are. A repository's declaration extends the built-ins; it never replaces them.

**Tech Stack:** Node.js (ESM, `.mjs`), zero runtime dependencies, `JSON.parse` for the configuration, `git` for the repository root. Tests are the bash smoke suite in `scripts/smoke-test.sh`.

**Spec:** `docs/design/2027-01-01-configurable-conventions-design.md`

## Global Constraints

- The script keeps zero runtime dependencies. No YAML or TOML parser may be introduced.
- The script runs with no configuration file and behaves exactly as it does today.
- The configuration file is pure JSON: no comments, no trailing commas. A UTF-8 BOM is tolerated.
- Lists in the configuration extend the built-in defaults; numeric thresholds override them.
- A numeric threshold of `0` disables that check.
- An invalid configuration is reported on stderr and the script exits `2` before any check runs.
- The `$schema` key is accepted and ignored.
- The script must keep running as `node scripts/audit-repo.mjs [repo-root] [--fail]` from any working directory.

## Review Focus

Five input classes the spec implies that are most likely to bite someone using this:

- A configuration file that is valid JSON but has a misspelled key — the user believes their convention is honoured and it is not. Must fail loudly, not silently ignore.
- A glob the user wrote that matches a path they did not intend (`*` crossing `/`, or a pattern matching a sibling directory) — must not widen the built-in rules beyond the pattern.
- A configuration in a parent directory of the audited package — the monorepo case; must be found, and the nearest file must win.
- A threshold of `0` — the natural way to say "this limit does not apply to us"; must disable the check rather than warn about everything.
- A configuration file that is not valid JSON at all (a trailing comma, a comment) — the most likely mistake; must produce a message that names the file and the problem, not a stack trace.

---

### Task 1: The settings module

**Files:**
- Create: `scripts/settings.mjs`
- Modify: `scripts/smoke-test.sh` (add the configuration tests)

**Interfaces:**
- Consumes: nothing from later tasks.
- Produces:
  - `CONFIG_FILE_NAME` — the string `'.repo-structure-audit.json'`.
  - `createSettings({ root, configPath }: { root: string, configPath?: string | null })` → `{ settings, error }`. On success `error` is `null` and `settings` is the object described below; on failure `error` is a string listing every problem and `settings` is `null`.
  - `settings.configPath` — the file the configuration came from, or `null`.
  - `settings.isScratchDir(name: string): boolean`
  - `settings.isArchiveDir(name: string): boolean`
  - `settings.isQuarantineDir(name: string): boolean`
  - `settings.skipDirs: Set<string>`, `settings.outputDirs: Set<string>`, `settings.devDirs: Set<string>`
  - `settings.ignoreFileNames: Set<string>`, `settings.packageMarkerNames: Set<string>`
  - `settings.rootDocNames: Set<string>` — lower-cased file names.
  - `settings.agentDocPaths: Set<string>` — repository-relative paths, as written.
  - `settings.agentDocNames: Set<string>` — lower-cased basenames.
  - `settings.hiddenAgentDocs: string[]` — agent doc paths to include explicitly in the walk.
  - `settings.rootIndexNames: string[]` — `['README.md', ...agentDocPaths]`.
  - `settings.documentExtensions: Set<string>` — lower-cased, each with a leading dot.
  - `settings.agentDocLimit: number`, `settings.markdownLineLimit: number`, `settings.rootClutterThreshold: number`.

- [ ] **Step 1: Write the failing tests**

Add to `scripts/smoke-test.sh`:

```bash
# --- a repository declares its own conventions ------------------------------
t_configured_conventions_are_recognised() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs" "$repo/work" "$repo/quarantine-20261231" "$repo/scripts"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf 'x\n' > "$repo/docs/notes.md"
  printf 'x\n' > "$repo/work/scratch.log"
  printf 'x\n' > "$repo/quarantine-20261231/removed.md"
  printf 'x\n' > "$repo/scripts/run.sh"
  printf -- 'copy "docs/notes.md" "docs/out.md"\n' > "$repo/scripts/run.sh"
  cat > "$repo/.repo-structure-audit.json" <<'JSON'
{
  "scratchDirs": ["work"],
  "quarantineDirs": ["quarantine-{date}"],
  "documentExtensions": [".md", ".log"]
}
JSON
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "a configured scratch dir is recognised" '\[scratch-dir\].*work/' "$output"
  expect_no_match "a configured quarantine dir is not a scratch dir" '\[scratch-dir\].*quarantine-' "$output"
  # The built-in conventions still apply alongside the declared ones.
  mkdir -p "$repo/tmp"
  output="$(node "$AUDIT" "$repo")"
  expect_match "the built-in scratch dir is still recognised" '\[scratch-dir\].*tmp/' "$output"
}

t_invalid_configuration_is_reported() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf '{"scratchDir": ["work"], "agentDocLimit": "500 lines"}\n' > "$repo/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo" 2>&1)"
  local status=$?
  expect_match "an unknown key is reported" 'unknown key "scratchDir"' "$output"
  expect_match "a suggestion is offered" 'did you mean "scratchDirs"' "$output"
  expect_match "a bad threshold is reported" 'agentDocLimit' "$output"
  if [ "$status" -eq 0 ]; then
    fail "an invalid configuration must exit non-zero"
  fi
  passed=$((passed + 1))
}

t_configuration_is_found_in_a_parent_directory() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs" "$repo/packages/app"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf 'x\n' > "$repo/packages/app/main.py"
  printf '{"scratchDirs": ["work"]}\n' > "$repo/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo/packages/app")"
  expect_no_match "the parent configuration is used" 'invalid configuration' "$output"
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bash scripts/smoke-test.sh`
Expected: FAIL on `t_configured_conventions_are_recognised` (the `work/` directory is not recognised), on `t_invalid_configuration_is_reported` (no message), and the other two pass.

- [ ] **Step 3: Implement `scripts/settings.mjs`**

The module holds the built-in conventions and the loader. Structure:

```js
export const CONFIG_FILE_NAME = '.repo-structure-audit.json';

const BUILT_IN_SCRATCH = /^(?:_?tmp|temp|scratch)(?:[-_.]|$)|_tmp$|^(?:临时|暂存)/i;
const BUILT_IN_ARCHIVE = new Set(['plan', 'plans', 'spec', 'specs', 'archive', 'archives', 'historical']);
const BUILT_IN_QUARANTINE = /^_(?:待清理|archive|archiv|archived|历史|旧稿|旧版|备份|trash|to[-_]?delete)|^(?:archive|archived|historical|old|backup|trash|cleanup|quarantine)[-_]\d{4}[-_]?\d{0,2}[-_]?\d{0,2}/i;
```

Move into the module, unchanged in meaning: `SKIP_DIRS`, `OUTPUT_DIRS`, `DEV_DIRS`, `IGNORE_FILES`, `PACKAGE_MARKERS`, `ROOT_DOC_ALLOW`, `AGENT_DOC_FILES`, `AGENT_DOC_BASENAMES`, `AGENT_DOC_LIMIT` (800), `HUGE_MD_LIMIT` (1000), `LOOSE_DOC_EXT`.

The loader:

1. **Find the file.** With an explicit `configPath`, use it and fail if it does not exist. Otherwise walk up from `root`; the search stops after the git repository root (`git -C <root> rev-parse --show-toplevel`), or at the filesystem root outside a repository. The first `.repo-structure-audit.json` found is the only one used — it is not merged with files further up.

2. **Parse.** Strip a leading UTF-8 BOM, then `JSON.parse`. A parse failure is an error message naming the file and the parse problem.

3. **Validate.** The known keys and their kinds:

   | Key | Kind |
   |---|---|
   | `scratchDirs`, `archiveDirs`, `quarantineDirs` | list of glob strings |
   | `devDirs`, `skipDirs`, `outputDirs`, `agentDocs`, `rootDocs`, `ignoreFiles`, `packageMarkers`, `documentExtensions` | list of strings |
   | `agentDocLimit`, `markdownLineLimit`, `rootClutterThreshold` | integer ≥ 0 |

   `$schema` is accepted and ignored. An unknown key is an error; when the unknown key is within edit distance 3 of a known key, the message suggests it: `unknown key "scratchDir" (did you mean "scratchDirs"?)`. A list value that is not an array, an entry that is not a non-empty string, or a threshold that is not a non-negative integer are errors. Every problem in the file is reported, not just the first.

4. **Compile the globs.** `*` matches any run of characters except `/`; `**` matches across `/`; `?` matches one character; `{date}` expands to `\d{4}-\d{2}-\d{2}`, `\d{4}_\d{2}_\d{2}` or `\d{8}`. Every other character is literal. The result is anchored at both ends and matched case-insensitively.

5. **Merge.** Every list is the union of the built-in values and the declared ones. Every threshold takes the declared value when present, otherwise the built-in one.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bash scripts/smoke-test.sh`
Expected: the three new tests PASS; all previous tests still pass.

- [ ] **Step 5: Commit**

```bash
git add scripts/settings.mjs scripts/smoke-test.sh
git commit -m "feat: load repository conventions from a configuration file"
```

---

### Task 2: The audit script consumes the settings

**Files:**
- Modify: `scripts/audit-repo.mjs`
- Modify: `scripts/smoke-test.sh` (add the `--print-config` and threshold tests)

**Interfaces:**
- Consumes: `createSettings`, `CONFIG_FILE_NAME` from `scripts/settings.mjs` (Task 1).
- Produces: `audit-repo.mjs` accepts `--config <path>` and `--print-config`; with `--print-config` it prints the effective settings as JSON and exits `0` without running any check.

- [ ] **Step 1: Write the failing tests**

Add to `scripts/smoke-test.sh`:

```bash
t_print_config_reports_the_effective_settings() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf '{"scratchDirs": ["work"], "agentDocLimit": 500}\n' > "$repo/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo" --print-config)"
  expect_match "the configuration file is reported" '\.repo-structure-audit\.json' "$output"
  expect_match "the declared scratch dir is reported" 'work' "$output"
  expect_match "the declared threshold is reported" '500' "$output"
}

t_a_threshold_of_zero_disables_the_check() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  for i in $(seq 1 900); do printf 'line %s\n' "$i"; done > "$repo/CLAUDE.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "the built-in limit applies by default" '\[agent-doc-size\]' "$output"
  printf '{"agentDocLimit": 0}\n' > "$repo/.repo-structure-audit.json"
  output="$(node "$AUDIT" "$repo")"
  expect_no_match "a threshold of zero disables the check" '\[agent-doc-size\]' "$output"
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bash scripts/smoke-test.sh`
Expected: FAIL — `--print-config` is not a recognised flag, and the threshold is not honoured.

- [ ] **Step 3: Wire `audit-repo.mjs` to the settings**

Replace the current argument handling with one that understands `--config <path>` and `--print-config` alongside the existing positional root and `--fail`. The root argument is still the first argument that is not a flag and not a flag's value.

After the root is resolved and checked, load the settings:

```js
const { settings, error } = createSettings({ root, configPath });
if (error) {
  console.error(error);
  process.exit(2);
}
if (printConfig) {
  console.log(JSON.stringify(settings, null, 2));
  process.exit(0);
}
```

Then read every convention from `settings` instead of the module constant: `SKIP_DIRS` → `settings.skipDirs`, `SCRATCH_DIR.test(name)` → `settings.isScratchDir(name)`, `ARCHIVE_DIR_NAMES.has(...)` → `settings.isArchiveDir(...)`, `QUARANTINE_DIR.test(name)` → `settings.isQuarantineDir(name)`, `ROOT_DOC_ALLOW` → `settings.rootDocNames`, `ROOT_INDEX_NAMES` → `settings.rootIndexNames`, `HIDDEN_AGENT_DOCS` → `settings.hiddenAgentDocs`, `AGENT_DOC_BASENAMES` → `settings.agentDocNames`, `AGENT_DOC_LIMIT` → `settings.agentDocLimit`, `HUGE_MD_LIMIT` → `settings.markdownLineLimit`, `LOOSE_DOC_EXT` → `settings.documentExtensions`, `DEV_DIRS` → `settings.devDirs`, `IGNORE_FILES` → `settings.ignoreFileNames`, `PACKAGE_MARKERS` → `settings.packageMarkerNames`, `OUTPUT_DIRS` → `settings.outputDirs`, and the root-clutter count `10` → `settings.rootClutterThreshold`.

The convention constants are removed from `audit-repo.mjs`; they live in `settings.mjs`.

A threshold of `0` disables its check: the agent-doc-size, large-markdown and root-clutter checks are skipped when their limit is `0`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bash scripts/smoke-test.sh`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/audit-repo.mjs scripts/smoke-test.sh
git commit -m "feat: read every convention from the repository settings"
```

---

### Task 3: The schema, and the documentation

**Files:**
- Create: `schema/repo-structure-audit.schema.json`
- Create: `docs/README.md`
- Modify: `README.md`
- Modify: `SKILL.md`
- Modify: `scripts/smoke-test.sh` (add the schema-parity test)

**Interfaces:**
- Consumes: the key names and kinds fixed in Task 1.
- Produces: `schema/repo-structure-audit.schema.json`, whose `properties` are exactly the configuration keys the script accepts.

- [ ] **Step 1: Write the failing test**

Add to `scripts/smoke-test.sh`:

```bash
t_schema_and_script_agree_on_the_keys() {
  local schema="$ROOT/schema/repo-structure-audit.schema.json"
  if [ ! -f "$schema" ]; then
    fail "the schema file is missing"
  fi
  local script_keys
  script_keys="$(node -e "
    const src = require('fs').readFileSync('$ROOT/scripts/settings.mjs', 'utf8');
    const match = src.match(/const CONFIG_KEYS = \{([\s\S]*?)\n\};/);
    if (!match) { process.exit(1); }
    const keys = [...match[1].matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]);
    console.log(keys.sort().join('\n'));
  ")"
  if [ -z "$script_keys" ]; then
    fail "the script does not export its configuration keys"
  fi
  local schema_keys
  schema_keys="$(node -e "
    const schema = require('$schema');
    console.log(Object.keys(schema.properties).sort().join('\n'));
  ")"
  if [ "$script_keys" != "$schema_keys" ]; then
    fail "the schema and the script disagree on the configuration keys"
  fi
  passed=$((passed + 1))
}
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bash scripts/smoke-test.sh`
Expected: FAIL — the schema file does not exist.

- [ ] **Step 3: Write the schema**

`schema/repo-structure-audit.schema.json` is a JSON Schema (draft 2020-12) with an object whose `properties` are the configuration keys, `$schema` allowed and not typed, `additionalProperties` false, and each property typed as an array of strings or a non-negative integer.

Export the key list from `settings.mjs` as `CONFIG_KEYS`, an object mapping each key to its kind, so the parity test can read it.

- [ ] **Step 4: Write `docs/README.md`**

An index of the documentation tree, following the skill's own advice: one line per subdirectory, linking its entry file.

- [ ] **Step 5: Document the configuration in `README.md`**

Add a "Configuration" section: the file name, the discovery rule, the complete key table with defaults and kinds, the glob syntax including `{date}`, the rule that lists extend and numbers override, that `0` disables a check, that an invalid file exits `2`, and the `--config` and `--print-config` flags.

- [ ] **Step 6: Document the configuration in `SKILL.md`**

In section 1 (run the check), state that a repository may declare its conventions in `.repo-structure-audit.json` and that the agent must read that file before reporting a convention it does not recognise.

- [ ] **Step 7: Run the tests to verify they pass**

Run: `bash scripts/smoke-test.sh`
Expected: all tests PASS.

- [ ] **Step 8: Commit**

```bash
git add schema/repo-structure-audit.schema.json docs/README.md README.md SKILL.md scripts/settings.mjs scripts/smoke-test.sh
git commit -m "docs: document the configuration and add a JSON schema"
```

---

### Task 4: The whole change, verified

**Files:**
- Modify: `TODO.md`

**Interfaces:**
- Consumes: everything from Tasks 1 to 3.
- Produces: the final state of the branch.

- [ ] **Step 1: Run the whole test suite**

Run: `bash scripts/smoke-test.sh`
Expected: every test PASS.

- [ ] **Step 2: Audit the skill's own repository**

Run: `node scripts/audit-repo.mjs . --fail`
Expected: exit `0`. The new `docs/` directory must have the index `docs/README.md`, and `schema/` must not trip any check.

- [ ] **Step 3: Audit the repositories in the workspace**

Run the audit over each repository in the workspace directory and confirm the warning counts are unchanged from before this feature: a repository without a configuration file must produce exactly the same findings as before.

- [ ] **Step 4: Update `TODO.md`**

Mark the two configuration items in `TODO.md` as done, describing what the configuration file is and where it is documented.

- [ ] **Step 5: Commit**

```bash
git add TODO.md
git commit -m "docs: record the configuration feature as done"
```

- [ ] **Step 6: Push and open a pull request**

Push the branch and open a pull request so the ubuntu CI run verifies the new configuration tests, exactly as the previous change did. Merge only after that run is green.
