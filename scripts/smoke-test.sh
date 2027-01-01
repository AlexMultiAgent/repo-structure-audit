#!/usr/bin/env bash
# Smoke tests for scripts/audit-repo.mjs.
#
# Every case builds a throw-away repository, runs the audit on it and asserts
# on the output. Run locally:  bash scripts/smoke-test.sh
# CI runs the same file, so a failure here is a CI failure there.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AUDIT="$ROOT/scripts/audit-repo.mjs"

passed=0
failed=0

fail() {
  echo "SMOKE FAIL: $*" >&2
  failed=$((failed + 1))
  return 1
}

expect() {
  # expect <description> <condition-exit-code>
  if [ "$2" -ne 0 ]; then
    fail "$1"
  fi
  passed=$((passed + 1))
}

expect_match() {
  # expect_match <description> <extended-regex> <text>
  if ! grep -qE -- "$2" <<<"$3"; then
    echo "--- output ---" >&2
    printf '%s\n' "$3" >&2
    echo "-------------" >&2
    fail "$1 (missing: $2)"
  fi
  passed=$((passed + 1))
}

expect_no_match() {
  if grep -qE -- "$2" <<<"$3"; then
    echo "--- output ---" >&2
    printf '%s\n' "$3" >&2
    echo "-------------" >&2
    fail "$1 (unexpected: $2)"
  fi
  passed=$((passed + 1))
}

expect_clean() {
  # expect_clean <description> <dir>
  local output
  if ! output="$(node "$AUDIT" "$2" --fail 2>&1)"; then
    echo "--- output ---" >&2
    printf '%s\n' "$output" >&2
    echo "-------------" >&2
    fail "$1 (expected no warnings)"
  fi
  passed=$((passed + 1))
}

workdir() {
  mktemp -d
}

# --- a clean repository ----------------------------------------------------
t_clean_repo() {
  local ws; ws="$(workdir)/clean"
  mkdir -p "$ws"
  printf '# Clean\n' > "$ws/README.md"
  expect_clean "clean repository" "$ws"
}

# --- findings, --fail exit code --------------------------------------------
t_findings_and_fail_flag() {
  local ws; ws="$(workdir)/repo"
  mkdir -p "$ws/specs" "$ws/pkg/.claude"
  printf '# Old\n' > "$ws/specs/2026-01-01-old.md"
  : > "$ws/pkg/.difyignore"
  : > "$ws/stale.difypkg"
  local output
  output="$(node "$AUDIT" "$ws")"
  expect_match "archive-note finding" '\[archive-note\]' "$output"
  expect_match "packaging-exclusion finding" '\[packaging-exclusion\]' "$output"
  expect_match "root-artifacts finding" '\[root-artifacts\]' "$output"
  if node "$AUDIT" "$ws" --fail >/dev/null 2>&1; then
    fail "--fail must exit non-zero when warnings are reported"
  fi
  passed=$((passed + 1))
}

# --- ignore pattern normalization -------------------------------------------
t_normalized_ignore_patterns() {
  local ws; ws="$(workdir)/repo"
  mkdir -p "$ws/.claude" "$ws/__pycache__"
  printf '# Ignore\n**/.claude/\n**/__pycache__/**\n' > "$ws/.difyignore"
  expect_clean "normalized ignore patterns" "$ws"
}

# --- conventional docs and external repository citations --------------------
t_conventional_docs_and_external_repos() {
  local ws; ws="$(workdir)/repo"
  mkdir -p "$ws/docs" "$ws/src" "$ws/mcp"
  printf '# Clean\n' > "$ws/README.md"
  printf '# Support\n' > "$ws/SUPPORT.md"
  printf '# Index\n' > "$ws/docs/README.md"
  printf -- '- Upstream `OtherOrg/tool` (`src/upstream.ts`) — mirrored.\n' > "$ws/docs/note.md"
  printf -- '- `git diff -- src/core` matched `mcp/src/core` once.\n' >> "$ws/docs/note.md"
  expect_clean "conventional docs and external repo citations" "$ws"
}

# --- historical notes, elided and placeholder paths, code refs --------------
t_historical_notes_and_code_refs() {
  local ws; ws="$(workdir)/repo"
  mkdir -p "$ws/docs" "$ws/tools"
  printf '# Clean\n' > "$ws/README.md"
  printf 'print("ok")\n' > "$ws/tools/exists.py"
  {
    printf '# Notes\n\n'
    printf -- '- Elided path `docs/superpowers/.../2026-09-09-x.md` is fine.\n'
    printf -- '- Template path `docs/oem-results-YYYY-MM-DD.md` is fine.\n'
    printf -- '- Code refs `tools/exists.py:41,47`, `tools/exists.py:1026/1043/1081`, `tools/exists.py:filterManifestForProfile`, `tools/exists.py#symbol()` are fine.\n'
    printf -- '- `docs/old.md` no longer exists here.\n'
    printf -- '- `tools/old.py` 已不在树里。\n'
    printf '\n> OH port removed from this repository.\n> `tools/a.ps1`, `tools/b.ps1` 都不在本仓库里。\n'
  } > "$ws/docs/note.md"
  expect_clean "historical notes, elided and placeholder paths, code refs" "$ws"
  printf -- '- A genuinely missing path `tools/missing.py` still warns.\n' >> "$ws/docs/note.md"
  local output; output="$(node "$AUDIT" "$ws")"
  expect_match "missing path still reported" 'does not exist "tools/missing.py"' "$output"
}

# --- dated snapshots, historical wording and docs index ---------------------
t_dated_snapshots_and_docs_index() {
  local ws; ws="$(workdir)/repo"
  mkdir -p "$ws/docs" "$ws/scripts" "$ws/reports"
  printf '# Clean\n' > "$ws/README.md"
  printf '# Docs\n' > "$ws/docs/INDEX.md"
  printf 'x\n' > "$ws/scripts/exists.py"
  printf 'x\n' > "$ws/reports/current.md"
  printf -- '- Old link [x](missing.md) and missing `reports/missing.md`.\n' > "$ws/reports/analysis_20260819.md"
  {
    printf '# Notes\n\n'
    printf -- '- 原 `reports/old-20260819.md` 已并入主报告 → 现权威为 `reports/current.md`。\n'
    printf -- '- 当前权威为 `reports/current.md`。\n'
  } > "$ws/docs/note.md"
  expect_clean "dated snapshots, historical wording and docs index" "$ws"
}

# --- path checks still catch missing paths ----------------------------------
t_missing_paths_are_caught() {
  local ws; ws="$(workdir)/repo"
  mkdir -p "$ws/docs" "$ws/scripts"
  printf '# Clean\n' > "$ws/README.md"
  printf '# Index\n' > "$ws/docs/README.md"
  printf 'x\n' > "$ws/scripts/exists.py"
  {
    printf '# Notes\n\n'
    printf -- '- 详见/分别见 `scripts/missing-one.md`。\n'
    printf -- '- 特别说明：`scripts/missing-two.md`。\n'
    printf -- '- Supports `Windows/Linux` and a code path `cmd/tool.go`, see `scripts/missing-three.md` and `scripts/exists.py`.\n'
  } > "$ws/docs/note.md"
  local output; output="$(node "$AUDIT" "$ws")"
  expect_match "missing path one" 'does not exist "scripts/missing-one.md"' "$output"
  expect_match "missing path two" 'does not exist "scripts/missing-two.md"' "$output"
  expect_match "missing path three" 'does not exist "scripts/missing-three.md"' "$output"
}

# --- packaging exclusions: file-level patterns and negations ---------------
t_packaging_exclusion_patterns() {
  local ws; ws="$(workdir)/repo"
  mkdir -p "$ws/.claude" "$ws/tmp"
  git -C "$ws" init -q
  printf 'tmp/\n' > "$ws/.gitignore"
  printf '# Clean\n' > "$ws/README.md"
  printf '.claude/settings.local.json\ntmp/\n!tmp/\n' > "$ws/.vscodeignore"
  local output; output="$(node "$AUDIT" "$ws")"
  expect_match ".claude not excluded by a file-level pattern" 'WARN \[packaging-exclusion\] .claude/ exists' "$output"
  expect_match "negated directory re-included" 'WARN \[packaging-exclusion\] tmp/ exists' "$output"
  printf '.claude/**\ntmp/\n' > "$ws/.vscodeignore"
  expect_clean "directory patterns exclude" "$ws"
}

# --- git checks from a repository subdirectory ------------------------------
t_git_checks_from_subdirectory() {
  local ws; ws="$(workdir)/repo"
  mkdir -p "$ws/pkg/tmp"
  git -C "$ws" init -q
  printf 'tmp/\n__pycache__/\n' > "$ws/.gitignore"
  printf '# Pkg\n' > "$ws/pkg/README.md"
  local output; output="$(node "$AUDIT" "$ws/pkg")"
  expect_match "git-ignored scratch dir is info" 'INFO \[scratch-dir\].*git-ignored' "$output"
  expect_clean "git-ignored subdirectory" "$ws/pkg"
}

# --- document workspace optimization checks ---------------------------------
t_document_workspace_optimization() {
  local ws; ws="$(workdir)/ws"
  mkdir -p "$ws/20260903_planning" "$ws/2026_summary" "$ws/20261013_research" "$ws/tmp"
  printf 'x\n' > "$ws/20260903_planning/notes.pdf"
  printf 'x\n' > "$ws/2026_summary/notes.pdf"
  printf 'x\n' > "$ws/20261013_research/notes.pdf"
  for i in $(seq -w 1 10); do printf 'x\n' > "$ws/note-$i.md"; done
  local output; output="$(node "$AUDIT" "$ws")"
  expect_match "directory map missing" '\[directory-map\]' "$output"
  expect_match "root clutter detected" '\[root-clutter\] 10 loose documents' "$output"
  expect_match "scratch dir not registered" '\[scratch-dir\].*not registered' "$output"
  mkdir "$ws/01_material"
  mv "$ws"/note-*.md "$ws/01_material/"
  {
    printf '# Directory map\n\n'
    printf -- '- `01_material/`\n- `20260903_planning/`\n- `2026_summary/`\n- `20261013_research/`\n- `tmp/`\n'
  } > "$ws/README.md"
  output="$(node "$AUDIT" "$ws")"
  expect_match "scratch dir registered" '\[scratch-dir\].*registered in README.md' "$output"
  expect_clean "organized document workspace" "$ws"
}

# --- directory maps beyond numbered workspaces ------------------------------
t_directory_maps_beyond_numbered() {
  local ws; ws="$(workdir)/ws"
  mkdir -p "$ws/20260903_planning" "$ws/2026_summary" "$ws/unregistered"
  printf 'x\n' > "$ws/20260903_planning/notice.pdf"
  printf 'x\n' > "$ws/2026_summary/report 20261218.docx"
  printf -- '# Map\n\n- `20260903_planning/`\n- `2026_summary/`\n' > "$ws/README.md"
  local output; output="$(node "$AUDIT" "$ws")"
  expect_match "unregistered top-level dir" '\[unregistered-dir\].*unregistered/' "$output"
  printf -- '- `unregistered/`\n' >> "$ws/README.md"
  expect_clean "registered document workspace" "$ws"

  local code; code="$(workdir)/code"
  mkdir -p "$code/src" "$code/tests"
  printf 'x\n' > "$code/src/a.js"
  printf 'x\n' > "$code/tests/a.test.js"
  printf -- '- `src/`\n' > "$code/README.md"
  expect_clean "non-git code snapshot is not a document workspace" "$code"

  local gitws; gitws="$(workdir)/gitws"
  mkdir -p "$gitws/01_material" "$gitws/02_briefs"
  git -C "$gitws" init -q
  output="$(node "$AUDIT" "$gitws")"
  expect_match "numbered folders inside a git repo need a map" 'WARN \[directory-map\]' "$output"
  printf -- '- `01_material/`\n- `02_briefs/`\n' > "$gitws/README.md"
  expect_clean "numbered workspace with a map" "$gitws"
}

# --- directory map in CLAUDE.md and root-clutter counting -------------------
t_map_in_claude_md() {
  local ws; ws="$(workdir)/alt"
  mkdir -p "$ws/01_material" "$ws/tmp"
  printf 'x\n' > "$ws/01_material/a.docx"
  printf -- '# Rules\n\n- `01_material/`\n- `tmp/`\n' > "$ws/CLAUDE.md"
  local output; output="$(node "$AUDIT" "$ws")"
  expect_match "scratch dir registered in CLAUDE.md" 'INFO \[scratch-dir\].*registered' "$output"
  expect_clean "directory map in CLAUDE.md" "$ws"

  local rc; rc="$(workdir)/rc"
  mkdir -p "$rc"
  printf '# Map\n' > "$rc/README.md"
  for i in 1 2 3 4 5 6 7 8 9; do printf 'x\n' > "$rc/draft$i.docx"; done
  output="$(node "$AUDIT" "$rc")"
  expect_no_match "README.md is not a loose document" '\[root-clutter\]' "$output"
}

# --- paths with spaces and whitespace separated dates ----------------------
t_paths_with_spaces_and_dates() {
  local ws; ws="$(workdir)/ws"
  mkdir -p "$ws/01_material"
  printf 'x\n' > "$ws/01_material/report 20261218.docx"
  printf 'x\n' > "$ws/01_material/table.xlsx"
  printf -- '# Map\n\n- `01_material/`\n' > "$ws/README.md"
  {
    printf -- '- 两段路径 `01_material/report 20261218.docx 和 01_material/table.xlsx`。\n'
    printf -- '- 命令 `01_material/build.sh 打包`。\n'
    printf -- '- 正则 `01_material/\\d+\\.docx`。\n'
  } > "$ws/01_material/notes.md"
  printf -- '- [old](missing.md)\n' > "$ws/01_material/analysis_20260819.md"
  printf -- '- [old](missing.md)\n' > "$ws/01_material/20261020_report.md"
  expect_clean "dated snapshots stay exempt" "$ws"
  printf -- '- [old](missing.md)\n' > "$ws/01_material/20261218 notes.md"
  printf -- '- [old](missing.md)\n' > "$ws/01_material/notes 20261218.md"
  printf -- '- 现行稿 `01_material/report 20261218.docx`。\n- 过期 `01_material/report 20261219.docx`。\n- 反斜杠过期 `01_material\\missing.docx`。\n- 过期文件夹 `01_material/old folder/`。\n' >> "$ws/01_material/notes 20261218.md"
  printf 'x\r\ny\n' >> "$ws/01_material/notes 20261218.md"
  local output; output="$(node "$AUDIT" "$ws")"
  expect_match "whitespace separated date is audited" '\[broken-link\].*01_material/notes 20261218.md:1' "$output"
  expect_match "leading date with space is audited" '\[broken-link\].*01_material/20261218 notes.md:1' "$output"
  expect_match "mixed line endings reported" '\[mixed-line-endings\] 01_material/notes 20261218.md' "$output"
  expect_match "stale path with spaces" 'does not exist "01_material/report 20261219.docx"' "$output"
  expect_match "stale path with backslash" 'does not exist "01_material\\missing.docx"' "$output"
  expect_match "stale folder" 'does not exist "01_material/old folder/"' "$output"
  expect_no_match "dated snapshot exemption kept" 'analysis_20260819.md:' "$output"
  expect_no_match "dated snapshot exemption kept" '20261020_report.md:' "$output"
}

# --- lock files, backups and empty directories ------------------------------
t_lock_files_backups_empty_dirs() {
  local ws; ws="$(workdir)/ws"
  mkdir -p "$ws/01_material/emptied" "$ws/02_briefs" "$ws/_check_tmp/empty"
  printf 'x\n' > "$ws/01_material/report.docx"
  printf 'x\n' > "$ws/01_material/~\$report.docx"
  printf 'x\n' > "$ws/01_material/.~lock.report.docx#"
  printf 'x\n' > "$ws/01_material/draft.bak"
  printf 'x\n' > "$ws/02_briefs/a.pdf"
  printf -- '- `01_material/`\n- `02_briefs/`\n- `_check_tmp/`\n' > "$ws/README.md"
  local output; output="$(node "$AUDIT" "$ws")"
  expect_match "office lock file" 'INFO \[lock-file\].*01_material/~\$report.docx' "$output"
  expect_match "libreoffice lock file" 'INFO \[lock-file\].*01_material/\.~lock\.report\.docx#' "$output"
  expect_match "backup file" 'WARN \[backup-file\].*01_material/draft.bak' "$output"
  expect_match "empty directory" 'INFO \[empty-dir\].*01_material/emptied/' "$output"
  expect_no_match "scratch directory is not part of the layout" '\[empty-dir\].*_check_tmp' "$output"
  rm "$ws/01_material/~\$report.docx" "$ws/01_material/.~lock.report.docx#" "$ws/01_material/draft.bak"
  rmdir "$ws/01_material/emptied"
  expect_clean "cleaned workspace" "$ws"

  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs" "$repo/cache/empty"
  git -C "$repo" init -q
  printf '*.bak\ncache/\n' > "$repo/.gitignore"
  printf 'x\n' > "$repo/docs/notes.bak"
  output="$(node "$AUDIT" "$repo")"
  expect_no_match "git-ignored backup is not reported" '\[backup-file\]' "$output"
  expect_no_match "git-ignored empty dir is not reported" '\[empty-dir\]' "$output"
  expect_clean "git-ignored developer output" "$repo"
}

# --- sync conflict copies ---------------------------------------------------
t_sync_conflict_copies() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf 'same\n' > "$repo/docs/notes.md"
  printf 'same\n' > "$repo/docs/notes_冲突文件_37311_20261231120000.md"
  printf 'different\n' > "$repo/docs/report.md"
  printf 'different copy\n' > "$repo/docs/report_冲突文件_37311_20261231120001.md"
  printf 'x\n' > "$repo/docs/conflict-handling-notes.md"
  printf 'x\n' > "$repo/docs/file.sync-conflict-20261231-120000-ABC.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "byte-identical conflict copy" 'byte-identical to notes.md' "$output"
  expect_match "differing conflict copy" 'differs from report.md' "$output"
  expect_match "syncthing conflict copy" 'file.sync-conflict-20261231-120000-ABC.md' "$output"
  expect_no_match "a normal document mentioning conflict files is not flagged" '\[sync-conflict\].*conflict-handling-notes' "$output"
}

# --- git-ignored docs, dated folders and tracked scratch exception ----------
t_git_ignored_docs_and_dated_folders() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs/smoke/2026-09-15-ble" "$repo/knowledge" "$repo/tmp_run" "$repo/app/src/main/res/drawable/_archived"
  git -C "$repo" init -q
  printf 'knowledge/\ntmp_run/\n' > "$repo/.gitignore"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf 'x\n' > "$repo/tmp_run/tool.ps1"
  printf '<shape/>\n' > "$repo/app/src/main/res/drawable/_archived/ic_old.xml"
  git -C "$repo" add -f tmp_run/tool.ps1 >/dev/null 2>&1
  printf -- '- [broken](missing.md)\n' > "$repo/knowledge/README.md"
  printf -- '- [old](../../../missing.md)\n' > "$repo/docs/smoke/2026-09-15-ble/README.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "tracked scratch dir is info" 'INFO \[scratch-dir\].*git-ignored.*tmp_run' "$output"
  expect_clean "git-ignored docs tree and dated folder" "$repo"
}

# --- code references must not match a different extension -------------------
t_code_ref_extension_is_exact() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs" "$repo/scripts"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf 'x\n' > "$repo/scripts/deploy.js"
  printf 'x\n' > "$repo/scripts/Widget.kt"
  # `docs/notes.md` must not resolve because `docs/notes.py` exists.
  printf 'x\n' > "$repo/docs/notes.py"
  {
    printf '# Notes\n\n'
    printf -- '- See `scripts/deploy.ts`.\n'
    printf -- '- See `docs/notes.md`.\n'
    printf -- '- Class `scripts/Widget` and member `scripts/Widget.refresh` resolve.\n'
  } > "$repo/docs/note.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "a different extension does not resolve" 'does not exist "scripts/deploy.ts"' "$output"
  expect_no_match "a class mention resolves to its source file" 'does not exist "scripts/Widget"' "$output"
  expect_no_match "a member mention resolves to its source file" 'does not exist "scripts/Widget.refresh"' "$output"
}

# --- the directory map may live in any agent instruction file ---------------
t_directory_map_in_agent_doc() {
  local ws; ws="$(workdir)/ws"
  mkdir -p "$ws/01_material" "$ws/02_briefs"
  printf 'x\n' > "$ws/01_material/a.docx"
  printf 'x\n' > "$ws/02_briefs/b.docx"
  printf -- '# Rules\n\n- `01_material/`\n' > "$ws/CLAUDE.md"
  local output; output="$(node "$AUDIT" "$ws")"
  expect_match "a folder missing from the CLAUDE.md map is reported" '\[unregistered-dir\].*02_briefs/' "$output"
  printf -- '- `02_briefs/`\n' >> "$ws/CLAUDE.md"
  expect_clean "CLAUDE.md directory map" "$ws"
}

# --- registration needs a whole path segment --------------------------------
t_registration_needs_a_whole_segment() {
  local ws; ws="$(workdir)/ws"
  mkdir -p "$ws/temp" "$ws/app" "$ws/docs"
  printf 'x\n' > "$ws/app/notes.pdf"
  printf 'x\n' > "$ws/docs/notes.md"
  # `docs/` is named as a whole segment, so the README is a directory map.
  # `temp` and `app` appear only inside longer words and must not register.
  printf -- '# Map\n\n- `docs/`\n\nThe HTML template engine is used.\nThe application layer lives in docs/.\n' > "$ws/README.md"
  local output; output="$(node "$AUDIT" "$ws")"
  expect_match "a substring does not register a scratch dir" '\[scratch-dir\].*not registered: temp/' "$output"
  expect_match "a substring does not register a top-level dir" '\[unregistered-dir\].*app/' "$output"
  expect_no_match "a whole segment registers a top-level dir" '\[unregistered-dir\].*docs/' "$output"
}

# --- ordinary directories are not archives ----------------------------------
t_ordinary_dirs_are_not_archives() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/spec" "$repo/old_code"
  printf '# Clean\n' > "$repo/README.md"
  printf 'x\n' > "$repo/spec/note.md"
  printf -- '- [broken](missing.md)\n' >> "$repo/spec/note.md"
  printf 'x\n' > "$repo/old_code/keep.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "an ordinary spec directory is not an archive" '\[archive-note\]' "$output"
  expect_match "links inside an ordinary spec directory are audited" '\[broken-link\].*spec/note.md' "$output"
}

# --- an ordinary capitalised pair is not a repository citation -------------
t_capitalised_pair_is_not_a_repo_citation() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs" "$repo/src"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf 'x\n' > "$repo/src/real.ts"
  printf -- '- 参考 Api/Response 的说明，见 `src/missing.js`。\n' > "$repo/docs/note.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "a capitalised word pair does not suppress the check" 'does not exist "src/missing.js"' "$output"
}

# --- repository-root absolute links ----------------------------------------
t_root_absolute_links() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Doc\n' > "$repo/docs/x.md"
  printf -- '- [spec](/docs/x.md)\n' > "$repo/README.md"
  expect_clean "root-absolute link resolves" "$repo"
}

# --- link targets with spaces and angle brackets ---------------------------
t_link_targets_with_spaces() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf -- '- [gone](report 2027.docx)\n- [gone](<report 2027.docx>)\n' > "$repo/docs/note.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "link target with spaces is checked" '\[broken-link\].*report 2027.docx' "$output"
  expect_match "angle-bracket link target is checked" '\[broken-link\].*<report 2027.docx>' "$output"
}

# --- line counting must not overshoot by one -------------------------------
t_line_counting_boundary() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  for i in $(seq 1 800); do printf 'line %s\n' "$i"; done > "$repo/CLAUDE.md"
  expect_clean "800 lines is not over the limit" "$repo"
  for i in $(seq 1 801); do printf 'line %s\n' "$i"; done > "$repo/CLAUDE.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "801 lines is over the limit" '\[agent-doc-size\]' "$output"
}

# --- a profiles directory is not a tool profile tree ------------------------
t_profiles_dir_is_not_a_tool_profile() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/profiles"
  printf '# Clean\n' > "$repo/README.md"
  : > "$repo/profiles/zero.docx"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "zero-byte file in profiles/ is reported" '\[empty-file\].*profiles/zero.docx' "$output"
}

# --- a file name that merely contains "backup" is not historical ----------
t_backup_named_file_is_not_historical() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf 'a\r\nb\n' > "$repo/docs/backup-plan.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "a current file with backup in its name is audited" '\[mixed-line-endings\] docs/backup-plan.md' "$output"
}

# --- a missing root path fails with a message, not a stack trace -----------
t_missing_root_path() {
  local output
  output="$(node "$AUDIT" "$(workdir)/does-not-exist" 2>&1)"
  expect_match "missing root reports a clear error" 'does not exist' "$output"
  expect_no_match "missing root does not print a stack trace" 'at Object.' "$output"
}

# --- root clutter counts documents, not build files ------------------------
t_root_clutter_counts_documents_only() {
  local ws; ws="$(workdir)/ws"
  mkdir -p "$ws"
  printf '# Map\n' > "$ws/README.md"
  for i in 1 2 3 4 5 6 7 8 9 10 11; do printf '{}\n' > "$ws/config-$i.json"; done
  local output; output="$(node "$AUDIT" "$ws")"
  expect_no_match "build files are not loose documents" '\[root-clutter\]' "$output"
}

# --- hard-coded paths in scripts and quarantine READMEs --------------------
t_stale_paths_in_scripts_and_quarantine_readmes() {
  local ws; ws="$(workdir)/ws"
  mkdir -p "$ws/docs" "$ws/scripts" "$ws/_cleanup_20261231" "$ws/archive"
  printf '# Map\n\n- `docs/`\n- `scripts/`\n- `_cleanup_20261231/`\n- `archive/`\n' > "$ws/README.md"
  printf '# Index\n' > "$ws/docs/README.md"
  printf 'x\n' > "$ws/docs/present.md"
  printf 'x\n' > "$ws/_cleanup_20261231/removed.md"
  # The report was moved into the archive, but the script still points at the
  # old location.
  printf 'x\n' > "$ws/archive/report.md"
  printf -- 'copy "docs/present.md" "docs/out.md"\ncopy "docs/report.md" "docs/out.md"\n' > "$ws/scripts/run.sh"
  printf -- 'copy "_cleanup_20261231/removed.md" "docs/restored.md"\n' > "$ws/scripts/restore.sh"
  local output; output="$(node "$AUDIT" "$ws")"
  expect_match "stale script path reported" '\[stale-script-path\].*docs/report.md' "$output"
  expect_no_match "existing script path not reported" '\[stale-script-path\].*docs/present.md' "$output"
  expect_no_match "a not-yet-created output is not reported" '\[stale-script-path\].*docs/out.md' "$output"
  expect_no_match "existing quarantine path not reported" '\[stale-script-path\].*_cleanup_20261231/removed.md' "$output"
  # A path into a quarantine directory that no longer exists breaks the
  # restore instructions, so it is reported even when nothing has that name.
  printf -- 'copy "_cleanup_20261231/missing.md" "docs/restored.md"\n' > "$ws/scripts/restore.sh"
  output="$(node "$AUDIT" "$ws")"
  expect_match "stale quarantine path reported" '\[stale-quarantine-path\].*_cleanup_20261231/missing.md' "$output"
}

t_stale_script_paths() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs" "$repo/scripts" "$repo/dist" "$repo/archive"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf 'x\n' > "$repo/docs/present.md"
  # The file was moved: the script still points at its old location.
  printf 'x\n' > "$repo/archive/moved.md"
  printf 'cp "docs/present.md" "docs/out.md"\ncp "docs/moved.md" "docs/out.md"\n' > "$repo/scripts/tool.sh"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "moved script target reported" '\[stale-script-path\].*docs/moved.md' "$output"
  expect_no_match "existing script target not reported" '\[stale-script-path\].*docs/present.md' "$output"
  expect_no_match "a not-yet-created output is not reported" '\[stale-script-path\].*docs/out.md' "$output"
}

# --- agent instruction files are recognised across harnesses ----------------
t_agent_docs_across_harnesses() {
  local ws; ws="$(workdir)/ws"
  mkdir -p "$ws/docs" "$ws/.github"
  printf '# Clean\n' > "$ws/README.md"
  printf '# Index\n' > "$ws/docs/README.md"
  printf '# Rules\n\n- `docs/`\n' > "$ws/AGENTS.md"
  printf '# Rules\n\n' > "$ws/GEMINI.md"
  printf '# Rules\n\n' > "$ws/.github/copilot-instructions.md"
  printf 'x\n' > "$ws/docs/notes.md"
  # AGENTS.md is a directory map: `docs/` is registered.
  local output; output="$(node "$AUDIT" "$ws")"
  expect_no_match "an AGENTS.md map registers a top-level dir" '\[unregistered-dir\]' "$output"
  expect_clean "agent docs across harnesses" "$ws"

  # An oversized agent instruction file is reported whichever harness it
  # belongs to.
  local big; big="$(workdir)/big"
  mkdir -p "$big/docs"
  printf '# Clean\n' > "$big/README.md"
  printf '# Index\n' > "$big/docs/README.md"
  for i in $(seq 1 900); do printf 'line %s\n' "$i"; done > "$big/AGENTS.md"
  output="$(node "$AUDIT" "$big")"
  expect_match "an oversized AGENTS.md is reported" '\[agent-doc-size\] AGENTS.md' "$output"
}

# --- stale script paths must not fire on ordinary script content -----------
t_stale_script_paths_stay_quiet() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs" "$repo/scripts" "$repo/app/assets" "$repo/app/src/main/res/values"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf 'x\n' > "$repo/docs/present.md"
  printf 'x\n' > "$repo/app/assets/tokens.txt"
  printf 'x\n' > "$repo/app/src/main/res/values/strings.xml"
  {
    printf -- 'SRC="docs/.../tokens.txt"\n'
    printf -- 'ID="id\\"\n'
    printf -- 'log "the missing file yue/v1_asr_pipeline.sh is required"\n'
    printf -- 'cp "docs/present.md" "docs/out.md"\n'
    printf -- 'python3 "scripts/train.py" --model "app/assets/tokens.txt"\n'
    # Prose that ends in a file name is not a path.
    printf -- 'print("Source: app/src/main/res/values/strings.xml")\n'
    # A path whose own directory no longer exists is a renamed tree, not a
    # moved file — this check does not claim to detect that.
    printf -- 'cp "gone/entirely/old-name.txt" "out.txt"\n'
  } > "$repo/scripts/run.sh"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "an elided path is not reported" '\[stale-script-path\].*\.\.\.' "$output"
  expect_no_match "a shell fragment is not reported" '\[stale-script-path\].*id' "$output"
  expect_no_match "prose naming a path is not reported" '\[stale-script-path\].*v1_asr_pipeline' "$output"
  expect_no_match "an output path is not reported" '\[stale-script-path\].*docs/out.md' "$output"
  expect_no_match "an existing path is not reported" '\[stale-script-path\].*docs/present.md' "$output"
  expect_no_match "prose ending in a file name is not reported" '\[stale-script-path\].*strings.xml' "$output"
  expect_no_match "a path under a vanished directory is not reported" '\[stale-script-path\].*old-name.txt' "$output"
}

# --- a monorepo package refers to its own paths ----------------------------
t_stale_script_paths_in_a_monorepo() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/plugin/scripts" "$repo/packages/plugin/tests"
  printf 'x\n' > "$repo/packages/plugin/package.json"
  printf 'x\n' > "$repo/packages/plugin/scripts/package.py"
  printf -- 'from "scripts/package.py" import build\n' > "$repo/packages/plugin/tests/test_build.py"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "a package-relative path resolves" '\[stale-script-path\].*scripts/package.py' "$output"
}

# --- a shippable package needs an ignore file ------------------------------
t_missing_packaging_ignore_file() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/src" "$repo/.claude"
  printf '{"name":"ext","engines":{"vscode":"^1.90.0"}}\n' > "$repo/package.json"
  printf '# Ext\n' > "$repo/README.md"
  printf 'x\n' > "$repo/src/e.ts"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "a package without an ignore file is reported" '\[packaging-exclusion\].*no .vscodeignore' "$output"
  printf '.claude/\n' > "$repo/.vscodeignore"
  expect_clean "an ignore file covers the developer dir" "$repo"

  # An ordinary library package is not packaged this way and needs no
  # ignore file.
  local lib; lib="$(workdir)/lib"
  mkdir -p "$lib/src" "$lib/.claude"
  printf '{"name":"lib"}\n' > "$lib/package.json"
  printf '# Lib\n' > "$lib/README.md"
  printf 'x\n' > "$lib/src/l.ts"
  output="$(node "$AUDIT" "$lib")"
  expect_no_match "a plain library package needs no ignore file" '\[packaging-exclusion\]' "$output"
}

# --- link targets that are URLs, not paths ----------------------------------
t_angle_bracket_urls_are_not_paths() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf -- '- [docs](<https://example.com/docs>)\n- [mail](<mailto:team@example.com>)\n' > "$repo/docs/note.md"
  printf -- '[ref]: <https://example.com/ref>\n' >> "$repo/docs/note.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "an angle-bracket URL is not a path" '\[broken-link\]' "$output"
}

# --- a gitignored path that does not exist is still ignored -----------------
t_gitignored_missing_path_is_ignored() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs"
  git -C "$repo" init -q
  printf '*.log\ndocs/logs/\n' > "$repo/.gitignore"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf -- '- See the log `docs/app.log`.\n- See `docs/logs/app.log`.\n' > "$repo/docs/note.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "a gitignored log is not reported" '\[inline-path\].*app.log' "$output"
}

# --- lowercase member mentions resolve to their source file -----------------
t_lowercase_member_mentions_resolve() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs" "$repo/src"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf 'x\n' > "$repo/src/util.ts"
  printf -- '- Call `src/util.parse` to parse the payload.\n' > "$repo/docs/note.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "a lowercase member mention resolves" '\[inline-path\].*util.parse' "$output"
}

# --- CJK names are registered by Chinese prose too --------------------------
t_cjk_registration() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/01_material" "$repo/docs"
  printf '# Map\n\n- 01_material说明\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "a CJK name followed by prose is registered" '\[unregistered-dir\].*01_material' "$output"
}

# --- an archive directory keeps its exemption -------------------------------
t_archive_directory_keeps_its_exemption() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs/archive"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf '# Archive\n' > "$repo/docs/archive/README.md"
  printf -- '- [old](missing.md)\n' > "$repo/docs/archive/notes.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "links in an archive are not audited" '\[broken-link\]' "$output"
}

# --- agent doc names are allowed at the root --------------------------------
t_agent_doc_names_are_allowed_at_the_root() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf '# Q\n' > "$repo/QWEN.md"
  printf '# A\n' > "$repo/AGENTS.local.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "QWEN.md is a conventional root doc" '\[root-docs\].*QWEN.md' "$output"
  expect_no_match "AGENTS.local.md is a conventional root doc" '\[root-docs\].*AGENTS.local.md' "$output"
}

# --- a copy destination is not a stale reference ---------------------------
t_copy_destination_is_not_stale() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs" "$repo/src" "$repo/scripts"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf 'x\n' > "$repo/src/out.md"
  printf 'x\n' > "$repo/docs/present.md"
  printf -- 'cp "docs/present.md" "docs/out.md"\n' > "$repo/scripts/run.sh"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "a copy destination is not a stale reference" '\[stale-script-path\].*docs/out.md' "$output"
}

# --- an archive README may use any historical wording ----------------------
t_archive_readme_wording() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs/archive"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Deprecated files\n' > "$repo/docs/archive/README.md"
  printf 'x\n' > "$repo/docs/archive/notes.md"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "a deprecated archive README is accepted" '\[archive-note\]' "$output"
}

# --- a path outside the project is not a project path -----------------------
t_parent_relative_paths_are_ignored() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/src" "$repo/scripts" "$repo/docs"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf 'x\n' > "$repo/src/data.md"
  printf -- 'cp "../shared/data.md" "out.md"\n' > "$repo/scripts/run.sh"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "a path outside the project is not reported" '\[stale-script-path\]' "$output"
}

# --- a Dify plugin is recognised by its manifest ----------------------------
t_dify_plugin_manifest_detection() {
  local plugin; plugin="$(workdir)/plugin"
  mkdir -p "$plugin/tmp" "$plugin/provider"
  printf 'version: 0.0.1\ntype: plugin\nauthor: x\nname: mytool\n' > "$plugin/manifest.yaml"
  printf 'x\n' > "$plugin/provider/p.yaml"
  local output; output="$(node "$AUDIT" "$plugin")"
  expect_match "a Dify plugin without an ignore file is reported" '\[packaging-exclusion\].*no \.vscodeignore or \.difyignore' "$output"

  # A manifest that merely mentions plugins is not a Dify plugin.
  local other; other="$(workdir)/other"
  mkdir -p "$other/tmp" "$other/src"
  printf 'name: mytool\nspec:\n  plugins:\n    - foo\n' > "$other/manifest.yaml"
  printf 'x\n' > "$other/src/a.py"
  output="$(node "$AUDIT" "$other")"
  expect_no_match "a manifest mentioning plugins is not a plugin" '\[packaging-exclusion\]' "$output"
}

# --- a package declares its own conventions ---------------------------------
# A directory a package calls scratch is skipped by the audit; one it does not
# call scratch is audited. A broken link inside shows which happened.
t_package_conventions_are_scoped_to_the_package() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/alpha/work" "$repo/packages/beta/work"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/alpha/work/notes.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/beta/work/notes.md"
  printf '{"scratchDirs": ["work"]}\n' > "$repo/packages/alpha/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "the package's own scratch dir is skipped" '\[broken-link\].*packages/alpha/work' "$output"
  expect_match "a sibling that does not call it scratch is audited" '\[broken-link\].*packages/beta/work' "$output"
}

t_a_package_inherits_the_keys_it_does_not_mention() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/alpha/work"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  for i in $(seq 1 900); do printf 'line %s\n' "$i"; done > "$repo/packages/alpha/CLAUDE.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/alpha/work/notes.md"
  printf '{"scratchDirs": ["work"]}\n' > "$repo/.repo-structure-audit.json"
  printf '{"agentDocLimit": 500}\n' > "$repo/packages/alpha/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "the package's own limit applies" '\[agent-doc-size\].*packages/alpha/CLAUDE.md' "$output"
  # The package mentions only one key, so it inherits the repository's others:
  # `work` is still a scratch directory there, and is not audited.
  expect_no_match "the inherited scratch dir is still skipped" '\[broken-link\].*packages/alpha/work' "$output"
}

t_an_invalid_package_configuration_names_its_own_path() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/alpha"
  printf '# Clean\n' > "$repo/README.md"
  printf '{"scratchDir": ["work"]}\n' > "$repo/packages/alpha/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo" 2>&1)"
  expect_match "the invalid file is named" 'packages.alpha.*repo-structure-audit' "$output"
  expect_match "the problem is reported" 'unknown key "scratchDir"' "$output"
}

t_a_package_configuration_does_not_leak_into_a_sibling() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/alpha" "$repo/packages/beta/work"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/beta/work/notes.md"
  printf '{"scratchDirs": ["work"]}\n' > "$repo/packages/alpha/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "a sibling does not inherit the package's scratch dir" '\[broken-link\].*packages/beta/work' "$output"
}

# --- a shared configuration can be included rather than repeated -----------
t_a_shared_configuration_can_be_included() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/config" "$repo/packages/beta/work" "$repo/packages/alpha"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/beta/work/notes.md"
  # The shared conventions live in one file; the package includes it rather
  # than repeating them.
  printf '{"scratchDirs": ["work"]}\n' > "$repo/config/audit-base.json"
  printf '{"extends": ["../../config/audit-base.json"]}\n' > "$repo/packages/beta/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "the included scratch dir is skipped" '\[broken-link\].*packages/beta/work' "$output"
  # A package that does not include it is unaffected.
  printf -- '- [gone](missing.md)\n' > "$repo/packages/alpha/notes.md"
  output="$(node "$AUDIT" "$repo")"
  expect_match "a package that does not include it is audited" '\[broken-link\].*packages/alpha/notes' "$output"
}

t_the_including_file_wins_over_the_included_one() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/config" "$repo/packages/beta/work" "$repo/packages/beta/other"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/beta/work/notes.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/beta/other/notes.md"
  printf '{"scratchDirs": ["work"]}\n' > "$repo/config/audit-base.json"
  printf '{"extends": ["../../config/audit-base.json"], "scratchDirs": ["other"]}\n' > "$repo/packages/beta/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "the including file's own convention wins" '\[broken-link\].*packages/beta/work' "$output"
  expect_no_match "the included convention does not apply" '\[broken-link\].*packages/beta/other' "$output"
}

t_a_broken_include_is_reported() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/beta"
  printf '# Clean\n' > "$repo/README.md"
  printf '{"extends": ["../../config/missing.json"]}\n' > "$repo/packages/beta/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo" 2>&1)"
  expect_match "a missing included file is reported" 'extends' "$output"
  expect_match "the missing file is named" 'missing.json' "$output"
}

t_an_include_cycle_is_reported() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/config" "$repo/packages/beta"
  printf '# Clean\n' > "$repo/README.md"
  printf '{"extends": ["../config/a.json"]}\n' > "$repo/config/a.json"
  printf '{"extends": ["../../config/a.json"]}\n' > "$repo/packages/beta/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo" 2>&1)"
  expect_match "an include cycle is reported" 'cycle' "$output"
}

# --- the configuration is composed from several files ----------------------
t_two_included_files_are_composed() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/config" "$repo/packages/beta/work" "$repo/packages/alpha"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/beta/work/notes.md"
  for i in $(seq 1 900); do printf 'line %s\n' "$i"; done > "$repo/packages/beta/CLAUDE.md"
  for i in $(seq 1 900); do printf 'line %s\n' "$i"; done > "$repo/packages/alpha/CLAUDE.md"
  # Two independent sources, each carrying one convention. A limit that is
  # higher than the built-in one is what makes the second source observable.
  printf '{"scratchDirs": ["work"]}\n' > "$repo/config/team.json"
  printf '{"agentDocLimit": 2000}\n' > "$repo/config/product.json"
  printf '{"extends": ["../../config/team.json", "../../config/product.json"]}\n' > "$repo/packages/beta/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "the first source's convention applies" '\[broken-link\].*packages/beta/work' "$output"
  expect_no_match "the second source's convention applies" '\[agent-doc-size\].*packages/beta/CLAUDE.md' "$output"
  # A package that does not include them keeps the built-in limit.
  expect_match "a package that does not include them keeps the built-in limit" '\[agent-doc-size\].*packages/alpha/CLAUDE.md' "$output"
}

t_the_first_included_file_wins_over_the_later_one() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/config" "$repo/packages/beta/work" "$repo/packages/beta/shed"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/beta/work/notes.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/beta/shed/notes.md"
  printf '{"scratchDirs": ["work"]}\n' > "$repo/config/team.json"
  printf '{"scratchDirs": ["shed"]}\n' > "$repo/config/product.json"
  printf '{"extends": ["../../config/team.json", "../../config/product.json"]}\n' > "$repo/packages/beta/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "the first named file's convention wins" '\[broken-link\].*packages/beta/work' "$output"
  expect_match "the later file's convention does not apply" '\[broken-link\].*packages/beta/shed' "$output"
}

t_an_included_file_can_include_another() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/config" "$repo/packages/beta/deep"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/beta/deep/notes.md"
  printf '{"scratchDirs": ["deep"]}\n' > "$repo/config/base.json"
  printf '{"extends": ["base.json"]}\n' > "$repo/config/team.json"
  printf '{"extends": ["../../config/team.json"]}\n' > "$repo/packages/beta/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_no_match "a file included through another applies" '\[broken-link\].*packages/beta/deep' "$output"
}

# --- the configuration is composed from several --config files --------------
t_the_config_flag_can_be_given_more_than_once() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/beta/work"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/beta/work/notes.md"
  for i in $(seq 1 900); do printf 'line %s\n' "$i"; done > "$repo/packages/beta/CLAUDE.md"
  printf '{"scratchDirs": ["work"]}\n' > "$repo/a.json"
  printf '{"agentDocLimit": 2000}\n' > "$repo/b.json"
  local output; output="$(node "$AUDIT" "$repo" --config "$repo/a.json" --config "$repo/b.json")"
  expect_no_match "the first named file applies" '\[broken-link\].*packages/beta/work' "$output"
  expect_no_match "the second named file applies too" '\[agent-doc-size\].*packages/beta/CLAUDE.md' "$output"
}

t_the_first_config_flag_wins() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/beta/work" "$repo/packages/beta/shed"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/beta/work/notes.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/beta/shed/notes.md"
  printf '{"scratchDirs": ["work"]}\n' > "$repo/a.json"
  printf '{"scratchDirs": ["shed"]}\n' > "$repo/b.json"
  local output; output="$(node "$AUDIT" "$repo" --config "$repo/a.json" --config "$repo/b.json")"
  expect_no_match "the first --config wins" '\[broken-link\].*packages/beta/work' "$output"
  expect_match "the later --config does not apply" '\[broken-link\].*packages/beta/shed' "$output"
}

# --- a convention can be waived for one path --------------------------------
# The rule and its exception live in the same file: `work` is scratch
# everywhere except under packages/legacy.
t_an_excepted_path_is_not_scratch() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/legacy/work" "$repo/packages/keep/work"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/legacy/work/notes.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/keep/work/notes.md"
  printf '{"scratchDirs": ["work"], "except": {"scratchDirs": ["packages/legacy/work"]}}\n' > "$repo/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "the excepted path is audited" '\[broken-link\].*packages/legacy/work' "$output"
  expect_no_match "the other path is still scratch" '\[broken-link\].*packages/keep/work' "$output"
}

t_an_except_path_covers_its_subtree() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/legacy/work" "$repo/packages/legacy/deeper/work"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/legacy/work/notes.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/legacy/deeper/work/notes.md"
  printf '{"scratchDirs": ["work"], "except": {"scratchDirs": ["packages/legacy"]}}\n' > "$repo/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "a dir under the exempt subtree is audited" '\[broken-link\].*packages/legacy/work' "$output"
  expect_match "a deeper dir under it is audited too" '\[broken-link\].*packages/legacy/deeper/work' "$output"
}

t_an_except_applies_to_built_in_conventions_too() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/legacy/tmp"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/legacy/tmp/notes.md"
  printf '{"except": {"scratchDirs": ["packages/legacy"]}}\n' > "$repo/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "a built-in scratch dir inside the exempt path is audited" '\[broken-link\].*packages/legacy/tmp' "$output"
}

t_an_excepted_quarantine_dir_is_audited() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/legacy/quarantine-20260101" "$repo/packages/keep/quarantine-20260101"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/legacy/quarantine-20260101/notes.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/keep/quarantine-20260101/notes.md"
  printf '{"except": {"quarantineDirs": ["packages/legacy"]}}\n' > "$repo/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "the excepted quarantine dir's links are audited" '\[broken-link\].*packages/legacy/quarantine' "$output"
  expect_no_match "the other quarantine dir is still exempt" '\[broken-link\].*packages/keep/quarantine' "$output"
}

t_an_excepted_dev_dir_is_not_a_developer_dir() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/a/custom-dev" "$repo/packages/b/custom-dev"
  printf '{"name":"x","engines":{"vscode":"^1.90.0"}}\n' > "$repo/packages/a/package.json"
  printf '{"name":"y","engines":{"vscode":"^1.90.0"}}\n' > "$repo/packages/b/package.json"
  printf '# Clean\n' > "$repo/README.md"
  printf 'x\n' > "$repo/packages/a/custom-dev/blob.txt"
  printf 'x\n' > "$repo/packages/b/custom-dev/blob.txt"
  printf '{"devDirs": ["custom-dev"], "except": {"devDirs": ["packages/b"]}}\n' > "$repo/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "the first package's dev dir is reported" '\[packaging-exclusion\].*packages/a/ has no' "$output"
  expect_no_match "the excepted package's dev dir is not reported" '\[packaging-exclusion\].*packages/b/' "$output"
}

t_an_invalid_except_is_reported() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf '{"except": {"scratchDir": ["work"]}}\n' > "$repo/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo" 2>&1)"
  expect_match "an unknown except sub-key is reported" 'unknown key "except.scratchDir"' "$output"
  printf '{"except": ["work"]}\n' > "$repo/.repo-structure-audit.json"
  output="$(node "$AUDIT" "$repo" 2>&1)"
  expect_match "an except that is not an object is reported" '"except" must be an object' "$output"
}

# --- an exemption can target one entry, not the whole key -------------------
# Waiving `work` at a path leaves every other scratch name — declared or
# built-in — active there.
t_a_per_entry_exemption_waives_only_that_entry() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/legacy/work" "$repo/packages/legacy/shed" "$repo/packages/keep/work"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/legacy/work/notes.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/legacy/shed/notes.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/keep/work/notes.md"
  printf '{"scratchDirs": ["work", "shed"], "except": {"scratchDirs": {"work": ["packages/legacy"]}}}\n' > "$repo/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "the waived entry is audited at the exempt path" '\[broken-link\].*packages/legacy/work' "$output"
  expect_no_match "the other declared entry still applies there" '\[broken-link\].*packages/legacy/shed' "$output"
  expect_no_match "the waived entry still applies elsewhere" '\[broken-link\].*packages/keep/work' "$output"
}

t_a_per_entry_exemption_leaves_the_built_ins_active() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/legacy/work" "$repo/packages/legacy/tmp"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/legacy/work/notes.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/legacy/tmp/notes.md"
  printf '{"scratchDirs": ["work"], "except": {"scratchDirs": {"work": ["packages/legacy"]}}}\n' > "$repo/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "the waived entry is audited there" '\[broken-link\].*packages/legacy/work' "$output"
  expect_no_match "the built-in scratch name is still skipped there" '\[broken-link\].*packages/legacy/tmp' "$output"
}

t_a_per_entry_exemption_works_for_skip_and_dev_dirs() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/a/deps" "$repo/packages/b/deps" "$repo/packages/b/custom-dev"
  printf '{"name":"y","engines":{"vscode":"^1.90.0"}}\n' > "$repo/packages/b/package.json"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/a/deps/notes.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/b/deps/notes.md"
  printf 'x\n' > "$repo/packages/b/custom-dev/blob.txt"
  printf '{"skipDirs": ["deps"], "devDirs": ["custom-dev"], "except": {"skipDirs": {"deps": ["packages/b"]}, "devDirs": {"custom-dev": ["packages/b"]}}}\n' > "$repo/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "the waived skip entry is audited there" '\[broken-link\].*packages/b/deps' "$output"
  expect_no_match "the skip entry still applies elsewhere" '\[broken-link\].*packages/a/deps' "$output"
  expect_no_match "the waived dev entry is not reported there" '\[packaging-exclusion\].*packages/b/' "$output"
}

t_a_whole_key_and_a_per_entry_exemption_combine() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/packages/a/work" "$repo/packages/b/work" "$repo/packages/keep/work"
  git -C "$repo" init -q
  printf '# Clean\n' > "$repo/README.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/a/work/notes.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/b/work/notes.md"
  printf -- '- [gone](missing.md)\n' > "$repo/packages/keep/work/notes.md"
  # The root waives the whole convention at packages/a; packages/ waives one
  # entry at packages/b. Both narrowings apply.
  printf '{"scratchDirs": ["work"], "except": {"scratchDirs": ["packages/a"]}}\n' > "$repo/.repo-structure-audit.json"
  printf '{"except": {"scratchDirs": {"work": ["b"]}}}\n' > "$repo/packages/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo")"
  expect_match "the whole-key path audits the dir" '\[broken-link\].*packages/a/work' "$output"
  expect_match "the per-entry path audits the dir too" '\[broken-link\].*packages/b/work' "$output"
  expect_no_match "elsewhere the entry still applies" '\[broken-link\].*packages/keep/work' "$output"
}

t_an_invalid_per_entry_exemption_is_reported() {
  local repo; repo="$(workdir)/repo"
  mkdir -p "$repo/docs"
  printf '# Clean\n' > "$repo/README.md"
  printf '# Index\n' > "$repo/docs/README.md"
  printf '{"except": {"scratchDirs": {"work": "packages/legacy"}}}\n' > "$repo/.repo-structure-audit.json"
  local output; output="$(node "$AUDIT" "$repo" 2>&1)"
  expect_match "a per-entry waiver whose paths are not an array is reported" 'except.scratchDirs."work"' "$output"
}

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
  printf -- 'copy "docs/notes.md" "docs/out.md"\n' > "$repo/scripts/run.sh"
  printf '{\n  "scratchDirs": ["work"],\n  "quarantineDirs": ["quarantine-{date}"]\n}\n' > "$repo/.repo-structure-audit.json"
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

# --- print the effective settings -------------------------------------------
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

# --- a threshold of zero disables the check ---------------------------------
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

# --- the schema and the script agree on the keys ----------------------------
t_schema_and_script_agree_on_the_keys() {
  local schema="$ROOT/schema/repo-structure-audit.schema.json"
  if [ ! -f "$schema" ]; then
    fail "the schema file is missing"
  fi
  local script_keys
  script_keys="$(node --input-type=module -e '
    import { readFileSync } from "node:fs";
    const src = readFileSync(process.argv[1], "utf8");
    const match = src.match(/const CONFIG_KEYS = \{([\s\S]*?)\n\};/);
    if (!match) process.exit(1);
    const keys = [...match[1].matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]);
    console.log(keys.sort().join("\n"));
  ' "$ROOT/scripts/settings.mjs")"
  if [ -z "$script_keys" ]; then
    fail "the script does not export its configuration keys"
  fi
  local schema_keys
  schema_keys="$(node --input-type=module -e '
    import { readFileSync } from "node:fs";
    const schema = JSON.parse(readFileSync(process.argv[1], "utf8"));
    console.log(Object.keys(schema.properties).sort().join("\n"));
  ' "$schema")"
  if [ "$script_keys" != "$schema_keys" ]; then
    fail "the schema and the script disagree on the configuration keys"
  fi
  passed=$((passed + 1))
}

for test in \
  t_clean_repo \
  t_findings_and_fail_flag \
  t_normalized_ignore_patterns \
  t_conventional_docs_and_external_repos \
  t_historical_notes_and_code_refs \
  t_dated_snapshots_and_docs_index \
  t_missing_paths_are_caught \
  t_packaging_exclusion_patterns \
  t_git_checks_from_subdirectory \
  t_document_workspace_optimization \
  t_directory_maps_beyond_numbered \
  t_map_in_claude_md \
  t_paths_with_spaces_and_dates \
  t_lock_files_backups_empty_dirs \
  t_sync_conflict_copies \
  t_git_ignored_docs_and_dated_folders \
  t_code_ref_extension_is_exact \
  t_directory_map_in_agent_doc \
  t_registration_needs_a_whole_segment \
  t_ordinary_dirs_are_not_archives \
  t_capitalised_pair_is_not_a_repo_citation \
  t_root_absolute_links \
  t_link_targets_with_spaces \
  t_line_counting_boundary \
  t_profiles_dir_is_not_a_tool_profile \
  t_backup_named_file_is_not_historical \
  t_missing_root_path \
  t_root_clutter_counts_documents_only \
  t_stale_paths_in_scripts_and_quarantine_readmes \
  t_stale_script_paths \
  t_stale_script_paths_stay_quiet \
  t_stale_script_paths_in_a_monorepo \
  t_missing_packaging_ignore_file \
  t_agent_docs_across_harnesses \
  t_angle_bracket_urls_are_not_paths \
  t_gitignored_missing_path_is_ignored \
  t_lowercase_member_mentions_resolve \
  t_cjk_registration \
  t_archive_directory_keeps_its_exemption \
  t_agent_doc_names_are_allowed_at_the_root \
  t_copy_destination_is_not_stale \
  t_archive_readme_wording \
  t_parent_relative_paths_are_ignored \
  t_dify_plugin_manifest_detection \
  t_configured_conventions_are_recognised \
  t_package_conventions_are_scoped_to_the_package \
  t_a_package_inherits_the_keys_it_does_not_mention \
  t_an_invalid_package_configuration_names_its_own_path \
  t_a_package_configuration_does_not_leak_into_a_sibling \
  t_a_shared_configuration_can_be_included \
  t_the_including_file_wins_over_the_included_one \
  t_a_broken_include_is_reported \
  t_an_include_cycle_is_reported \
  t_two_included_files_are_composed \
  t_the_first_included_file_wins_over_the_later_one \
  t_an_included_file_can_include_another \
  t_the_config_flag_can_be_given_more_than_once \
  t_the_first_config_flag_wins \
  t_an_excepted_path_is_not_scratch \
  t_an_except_path_covers_its_subtree \
  t_an_except_applies_to_built_in_conventions_too \
  t_an_excepted_quarantine_dir_is_audited \
  t_an_excepted_dev_dir_is_not_a_developer_dir \
  t_an_invalid_except_is_reported \
  t_a_per_entry_exemption_waives_only_that_entry \
  t_a_per_entry_exemption_leaves_the_built_ins_active \
  t_a_per_entry_exemption_works_for_skip_and_dev_dirs \
  t_a_whole_key_and_a_per_entry_exemption_combine \
  t_an_invalid_per_entry_exemption_is_reported \
  t_invalid_configuration_is_reported \
  t_configuration_is_found_in_a_parent_directory \
  t_print_config_reports_the_effective_settings \
  t_a_threshold_of_zero_disables_the_check \
  t_schema_and_script_agree_on_the_keys; do
  "$test"
  echo "  ok  $test"
done

echo "Smoke tests: $passed assertions passed, $failed failed."
if [ "$failed" -ne 0 ]; then
  exit 1
fi
