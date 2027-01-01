# Per-directory Conventions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a package declare its own conventions, and have the audit apply them to that package's files only.

**Architecture:** `scripts/settings.mjs` keeps a map of the configuration files it finds, keyed by the directory that holds them. It resolves the settings for a directory by walking the chain of configurations from that directory upward — nearest first — and taking, for each key independently, the first configuration that mentions it. The audit script's tree walk registers each configuration file it passes, so the settings in force follow the tree. A check about the repository as a whole uses the root's settings; a check about a particular file or directory uses the settings of the place it lives.

**Tech Stack:** Node.js (ESM, `.mjs`), zero runtime dependencies. Tests are the bash smoke suite in `scripts/smoke-test.sh`.

**Spec:** `docs/superpowers/specs/2027-01-01-per-directory-conventions-design.md`

## Global Constraints

- The script keeps zero runtime dependencies and stays a single runnable file.
- The built-in defaults keep applying underneath every configuration.
- The configuration file, its keys and its syntax do not change.
- A list extends the built-in defaults; a number overrides the built-in value; `0` disables its check.
- An invalid configuration is reported with its own path and its own problems, and the script exits `2` before any check runs.
- The built-in values do not change: a repository with one configuration file produces exactly the findings it does today.

## Review Focus

Five input classes the spec implies that are most likely to bite someone using this:

- A package's configuration that mentions one key — the repository's other keys must still apply. Per-key resolution, not per-file replacement.
- Two sibling packages using the same directory name for different things — each package's own configuration must govern its own files.
- A configuration file in a directory that the walk skips (a scratch directory, a hidden directory) — it must not be found, and must not change any finding.
- An invalid configuration in a subdirectory — it must be reported with its own path, not attributed to the root.
- A package that mentions no configuration at all — it must inherit the repository's declarations unchanged.

---

### Task 1: Resolve settings per directory

**Files:**
- Modify: `scripts/settings.mjs`
- Modify: `scripts/smoke-test.sh` (add the resolution tests)

**Interfaces:**
- Consumes: nothing from later tasks.
- Produces, from `createSettings({ root, configPath })`:
  - `settings.error` — a string when the configuration named by `--config`, or the ones above the audited root, is invalid; otherwise `null`.
  - `settings.registerConfig(dirRelPath, filePath)` — records the configuration file found in that directory and validates it. An invalid one is added to `settings.configErrors` as `{ path, problems }`.
  - `settings.configErrors` — the array of invalid configurations found inside the tree.
  - `settings.settingsAt(dirRelPath)` — the settings in force for the contents of that directory. Each returned object has the same shape as the settings object described in the previous change: `isScratchDir(name)`, `isArchiveDir(name)`, `isQuarantineDir(name)`, `skipDirs`, `outputDirs`, `devDirs`, `ignoreFileNames`, `packageMarkerNames`, `rootDocNames`, `agentDocNames`, `documentExtensions`, `hiddenAgentDocs`, `rootIndexNames`, `agentDocLimit`, `markdownLineLimit`, `rootClutterThreshold`.
  - `settings.rootSettings` — the settings in force for the contents of the audited root.

- [ ] **Step 1: Write the failing tests**

Add to `scripts/smoke-test.sh`:

```bash
# --- a package declares its own conventions ---------------------------------
t_package_conventions_are_scoped_to_the_package() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/alpha" "$repo/packages/beta"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf 'x\n' > "$repo/packages/alpha/scratch.log"
  printf 'x\n' > "$repo/packages/beta/work.log"
  printf '{"scratchDirs": ["scratch"]}\n' > "$repo/packages/alpha/.repo-structure-audit.json"
  printf '{"scratchDirs": ["work"]}\n' > "$repo/packages/beta/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "the package's own scratch dir is recognised" '\[scratch-dir\].*packages/alpha/scratch' "$output"
  expect_match "the sibling package's own scratch dir is recognised" '\[scratch-dir\].*packages/beta/work' "$output"
}

t_a_package_inherits_the_keys_it_does_not_mention() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/alpha"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  for i in $(seq 1 900); do printf 'line %s\n' "$i"; done > "$repo/CLAUDE.md"
  printf '{"scratchDirs": ["work"]}\n' > "$repo/.repo-structure-audit.json"
  printf '{"agentDocLimit": 500}\n' > "$repo/packages/alpha/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo/packages/alpha")"
  expect_match "the package's own limit applies" '\[agent-doc-size\]' "$output"
  # The repository-level key the package does not mention still applies.
  printf '{"scratchDirs": ["work"]}\n' > "$repo/.repo-structure-audit.json"
  output="$(node "$AUDIT" "$repo/packages/alpha")"
  expect_no_match "an inherited scratch dir is not reported in the package" '\[scratch-dir\].*work/' "$output"
}

t_an_invalid_package_configuration_names_its_own_path() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/alpha"
  printf '# Clean\n' > "$repo/README.md"
  printf '{"scratchDir": ["work"]}\n' > "$repo/packages/alpha/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo" 2>&1)"
  expect_match "the invalid file is named" 'packages/alpha.*repo-structure-audit' "$output"
  expect_match "the problem is reported" 'unknown key "scratchDir"' "$output"
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bash scripts/smoke-test.sh`
Expected: FAIL — the package configurations are not read at all, so neither scratch directory is recognised and the invalid one is not reported.

- [ ] **Step 3: Implement the resolution in `scripts/settings.mjs`**

Replace the single-file lookup with:

1. **`findConfigsAbove(root, explicitPath)`** — collect every configuration at or above the audited root, nearest first, stopping after the git repository root. With an explicit `configPath`, that one file replaces the whole search.

2. **`registerConfig(dirRelPath, filePath)`** — read the file, strip a BOM, parse it, validate it with the existing `validateConfig`, and store the declared values in a map keyed by `dirRelPath`. An invalid file is pushed to `configErrors` with its path and its problems; it is not stored.

3. **`settingsAt(dirRelPath)`** — build the chain of configurations for that directory: the configuration in the directory itself, then in each ancestor up to the audited root, then the ones above the audited root — nearest first. For each key independently, the first configuration in the chain that mentions it supplies the value; a key nobody mentions takes its built-in default. A list is then extended with the built-in defaults; a number is the declared value.

   Cache the result per directory. The cache is safe because a directory's chain is fixed once the walk has passed its ancestors.

4. **`rootSettings`** — `settingsAt('')`.

5. Keep `CONFIG_KEYS` exported and unchanged, so the schema parity test still holds.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bash scripts/smoke-test.sh`
Expected: the three new tests PASS; all previous tests still pass.

- [ ] **Step 5: Commit**

```bash
git add scripts/settings.mjs scripts/smoke-test.sh
git commit -m "feat: resolve the conventions per directory"
```

---

### Task 2: The audit script applies the settings in force

**Files:**
- Modify: `scripts/audit-repo.mjs`
- Modify: `scripts/smoke-test.sh` (add the scope tests)

**Interfaces:**
- Consumes: `registerConfig`, `settingsAt`, `rootSettings`, `configErrors` from `scripts/settings.mjs` (Task 1).
- Produces: `audit-repo.mjs` accepts `--config <path>` and `--print-config` as before; `--print-config` reports the effective settings for the audited root and the configuration files that were found.

- [ ] **Step 1: Write the failing tests**

Add to `scripts/smoke-test.sh`:

```bash
# --- the settings in force follow the tree ----------------------------------
t_a_package_configuration_does_not_leak_into_a_sibling() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/alpha" "$repo/packages/beta"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf 'x\n' > "$repo/packages/beta/work.log"
  printf '{"scratchDirs": ["work"]}\n' > "$repo/packages/alpha/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "a sibling does not inherit the package's scratch dir" '\[scratch-dir\].*packages/beta/work' "$output"
}
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bash scripts/smoke-test.sh`
Expected: FAIL — the whole repository currently uses one set of settings, so the sibling inherits the package's `work`.

- [ ] **Step 3: Wire the audit script to the resolved settings**

Change the tree walk so that it registers each configuration file it passes and uses the settings in force for the directory it is in:

```js
function walk(dir, out = [], dirs = null, relPath = '') {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  // A configuration file in this directory governs the directory's contents.
  const configEntry = entries.find((entry) => entry.isFile() && entry.name === CONFIG_FILE_NAME);
  if (configEntry) settings.registerConfig(relPath, join(dir, configEntry.name));
  const childSettings = settings.settingsAt(relPath);
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!shouldSkipDir(entry.name, childSettings)) {
        if (dirs) dirs.push(full);
        walk(full, out, dirs, relPath ? `${relPath}/${entry.name}` : entry.name);
      }
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}
```

`shouldSkipDir` takes the settings in force rather than reading a global.

Then use the settings in force at each check:

- The root-level checks — the root documents, the root directory map, the root clutter, the root scratch directories — use `settings.rootSettings`.
- The archive scan classifies each directory with the settings of its parent, so a directory's own configuration governs its contents rather than its own name.
- The agent instruction file size, the large-markdown check and the stale path in a script use the settings of the directory holding the file.
- The packaging checks use the settings of the package directory.
- The package marker search uses the settings of the directory it is looking in.

After the walk, report any invalid configuration found inside the tree and exit `2` before running a check.

`--print-config` reports the effective settings for the audited root and the list of configuration files that were found.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bash scripts/smoke-test.sh`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/audit-repo.mjs scripts/smoke-test.sh
git commit -m "feat: apply the conventions of the place a file lives"
```

---

### Task 3: Document it

**Files:**
- Modify: `README.md`
- Modify: `SKILL.md`

**Interfaces:**
- Consumes: the behaviour fixed in Tasks 1 and 2.
- Produces: the user-facing description of the resolution.

- [ ] **Step 1: Document the resolution in `README.md`**

In the Configuration section, replace the "Where the file is found" paragraph with the per-key rule: a configuration applies to the files under the directory that holds it; for each key the nearest configuration that mentions it wins; the built-in defaults apply underneath everything. Say that a package's configuration file therefore governs its own package, and that `--config` replaces the search above the audited root and sits at the outermost layer.

- [ ] **Step 2: Document the resolution in `SKILL.md`**

In section 1, state that a configuration file in a subdirectory governs that subdirectory, so the agent must read the configuration that applies to a file before reporting a convention it does not recognise.

- [ ] **Step 3: Run the tests to verify they pass**

Run: `bash scripts/smoke-test.sh`
Expected: all tests PASS.

- [ ] **Step 4: Commit**

```bash
git add README.md SKILL.md
git commit -m "docs: describe how the conventions are resolved"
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
Expected: exit `0`.

- [ ] **Step 3: Audit the repositories in the workspace**

Run the audit over each repository in the workspace and confirm the warning counts are unchanged from before this feature.

- [ ] **Step 4: Update `TODO.md`**

Mark the per-directory item as done, describing the resolution rule.

- [ ] **Step 5: Commit**

```bash
git add TODO.md
git commit -m "docs: record the per-directory conventions as done"
```

- [ ] **Step 6: Push and open a pull request**

Push the branch and open a pull request so the ubuntu CI run verifies the new tests. Merge only after that run is green.
