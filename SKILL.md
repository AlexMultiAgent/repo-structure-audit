---
name: repo-structure-audit
description: Use when auditing, cleaning up, or reorganizing a repository's layout — stray build artifacts, scratch dirs or non-standard dated docs at the repo root, a docs/ tree without an index, an oversized agent instruction file (CLAUDE.md / AGENTS.md / …), unmarked historical plan/spec/quarantine folders, broken relative links or stale backticked paths in docs, hard-coded paths in scripts and quarantine restore instructions, regenerated caches or zero-byte truncated files, cloud-drive sync conflict copies, mixed CRLF/LF line endings, numbered or dated document-workspace folders missing from the directory map, loose root documents, empty directories or Office lock / backup files left behind after a move, or tool/dir additions that would leak into a packaged extension or plugin through a missing ignore file. Works for a single repository or a multi-repository workspace (audit each repository separately).
---

# Repository structure audit

Checks a repository's layout with a read-only script, then reorganizes it and applies
judgment-driven fixes. The script finds mechanical problems; the **structure optimization pass
(section 3)** turns findings into a cleaner layout — grouping loose root files and dated
folders into numbered stage folders, moving conflicts and caches to quarantine, and writing a
root `README.md` directory map. Moving files is a decision to confirm with the user.

Works for code repositories and for document / research workspaces that use numbered top-level
folders (`01_final/`, `02_history/`, …), date-named top-level folders (`YYYYMMDD_topic/`,
`YYYY-topic/`), dated quarantine folders (`_cleanup_YYYYMMDD/`, `_archive_YYYY-MM-DD/`) and a
root `README.md` / `CLAUDE.md` as the directory map. The script never modifies files.

The skill is harness-neutral: it works the same under Claude Code, Codex, Cursor, Gemini CLI
or any other agent runtime, and it is not tied to one repository's layout — every check keys
off conventions (numbered folders, dated snapshots, quarantine directories, agent instruction
files) rather than off a fixed list of names.

## 0. Identify the target first

Before running the check, look at the directory structure:

- **Single repository / document workspace:** the target has `.git/`, or is itself a document
  workspace (numbered folders or date/topic-named folders with no `.git/`). Audit it directly
  with section 1.
- **Non-numbered document workspace** (no `.git/`, top-level folders named by date or topic,
  e.g. `20260903_review/`, `2026_planning/`): audit it as a single workspace with section 1,
  then run the structure optimization pass (section 3) to number/group the folders and add a
  root `README.md` directory map. Do not fan out.
- **Multi-repository workspace:** the working directory has no `.git/` and holds several child
  repositories (each child has `.git/`), optionally with other folders. **Audit each repository
  separately** — run the script once per repository root, never once on the container directory
  (git-backed checks such as git-ignored caches/scratch dirs and eol index state are wrong there,
  and paths are reported relative to the wrong root). First list the discovered repositories and
  the script summary for each; then handle findings per repository.
- **Agent fan-out:** when a workspace has multiple repositories (rule of thumb: 3+ repositories,
  or several with non-trivial findings), propose fanning out independent read-only audit
  sub-agents — one per repository plus one for the skill/tooling — and ask the user whether to
  fan out. Keep sub-agents read-only (audit, classify findings, propose exact fixes); apply edits
  yourself or after the user confirms. For one or two clean repositories, a direct pass is fine.
- Report results per repository (a table of WARN/INFO counts with one-line verdicts) rather than
  mixing them together.

## 1. Run the check

Run the bundled script from the target repository root. `<skill-dir>` is this skill's install
directory — find it wherever your runtime keeps skills (a personal install commonly lives under
`~/.claude/skills/`, `~/.agents/skills/` or a plugin cache; a repository-committed install under
`.claude/skills/` or `.agents/skills/`). The script itself is plain Node with no dependencies,
so any runtime that can spawn `node` can run it:

```bash
node <skill-dir>/scripts/audit-repo.mjs
```

- Pass another workspace path as the first argument to audit it: `node audit-repo.mjs /path/to/workspace`.
- Add `--fail` to exit 1 when any `WARN` is reported (for CI).
- A repository may declare its own conventions in `.repo-structure-audit.json` (found in the
  audited directory or upward, stopping after the git repository root). The declaration
  extends the built-in defaults rather than replacing them. **Read that file before
  reporting a convention the script did not recognise** — if the project calls its scratch
  directory `work/` and says so, the directory is not a finding. `--print-config` prints
  the conventions in effect; `--config <path>` names a specific file. An invalid
  configuration makes the script exit `2` with a message naming the file and the problem.
- **A configuration in a subdirectory governs that subdirectory.** A monorepo package can
  declare its own conventions, and each key is resolved on its own: the nearest
  configuration that mentions a key supplies its value, and a key nobody mentions takes
  the built-in default. Before reporting a convention inside a package, look for a
  configuration file in that package — a directory one package calls scratch may be
  ordinary in another.
- **A configuration may include another with `extends`.** The path is relative to the
  file that names it; the including file wins over the file it includes. Use it to keep
  conventions shared by several packages in one place rather than repeating them.
  `extends` may name several files, and `--config` may be given more than once — the
  files are composed in the order given, and the first one wins where they overlap.
- **A convention can be waived for one path with `except`.** The rule and its exception
  live in the same file. An **array** (`"except": {"scratchDirs": ["packages/legacy/work"]}`)
  waives the whole convention at those paths — built-ins included. An **object**
  (`"except": {"scratchDirs": {"work": ["packages/legacy"]}}`) waives one declared entry
  at those paths, leaving the other entries and the built-ins active. The path is relative
  to the declaring file and covers its subtree. Before reporting a directory as
  scratch/archive/quarantine, check whether an `except` waives the convention at that path.
- The script reads directories, markdown links, backticked path mentions and
  `.vscodeignore` / `.difyignore` files (at the repo root or inside a package directory).
  Agent instruction files are audited too, whichever the harness calls them (`CLAUDE.md`,
  `AGENTS.md`, `GEMINI.md`, `.github/copilot-instructions.md`, …), and count as project
  instruction docs for the `root-docs` registration check. Git-backed checks (`check-ignore`,
  eol index state) work from any subdirectory of a git repository.
- It never modifies files. Move/delete decisions stay with the user.

## 2. Interpret the findings

| Check | WARN means | Typical fix |
| --- | --- | --- |
| `root-artifacts` | build output at repo root (`*.vsix`, `*.difypkg`, `*.tgz`, `*.zip`, `*.log`, …) | move to a git-ignored scratch dir (e.g. `tmp/archive/`) — move, do not delete, unless the user says to |
| `root-docs` | a non-conventional markdown doc at repo root that is **not** named in the root `README.md` or any agent instruction file (the agent instruction files themselves — `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, … — are allowed at the root) | register it in `README.md` / the instruction file, or move under `docs/` (dated research/plan records to `docs/<research>/`), update references and link from `docs/README.md`; conventional root docs (`README.md`, `CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `LICENSE.md`, `SUPPORT.md`, …) are allowed. A root rulebook such as `CONVENTIONS.md` that the root README or instruction file names is reported as INFO and is intentional — do **not** move it |
| `numbered-dir-gap` | numbered top-level folders (`01_…`, `02_…`) skip a number | register the missing stage or renumber, then update the directory map |
| `unregistered-dir` | a top-level folder is not mentioned in the directory map — checked in numbered workspaces, and in non-numbered document workspaces (no git, Office/PDF documents inside) once the map names a top-level folder; a non-git code snapshot is not a document workspace | add it to the directory map, or move it into a registered/quarantine folder. A name counts as registered only as a **whole path segment**: mentioning "the HTML template engine" does not register a `temp/` folder |
| `directory-map` | no root `README.md` / agent instruction file directory map while there are ≥3 top-level folders, or ≥2 numbered ones. WARN everywhere except a non-numbered layout inside a git repository (INFO) | create a root `README.md`: one row per top-level folder (what goes in / what does not), plus the root documents and the quarantine/scratch dirs |
| `root-clutter` (INFO) | ≥10 loose **documents** at the root of a non-git document workspace (the directory map itself and non-document files such as `package.json` are not counted) | run the structure optimization pass (section 3): group them into numbered stage folders |
| `scratch-dir` | a `tmp/`-style dir (`tmp`, `temp`, `scratch`, `_check_tmp`, `_tmp`) at the root that is not git-ignored (git repo) or not registered in the directory map (non-git workspace); registered/git-ignored ones are INFO | add it to `.gitignore` (and to any package-exclusion list); in a non-git workspace, register it in the directory map or move it into a quarantine dir — never mix regenerable scripts/renders with deliverables |
| `sync-conflict` | a cloud-drive sync conflict copy (`_conflict_<user>_<ts>`, `*.sync-conflict-*`) outside a quarantine dir; the message says whether it is byte-identical to the sibling original (sha256) or differs. Bare `(1)`/`（2）` suffixes are not matched — they are legitimate names too | byte-identical → move to a dated quarantine dir with hash evidence in its README; differing → keep it in place and ask the user to compare both before removing |
| `docs-index` | `docs/` holds several markdown files (counted recursively, including top-level `docs/*.md` and subdirectories) but no case-insensitive `docs/README.md` / `docs/{README,INDEX}.md` | add an index: one line per subdirectory, linking its entry file and the top-level docs |
| `agent-doc-size` | any agent instruction file (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, …) over 800 lines | first check what asserts on its text — tests, gate scripts and CI may assert literal strings inside the doc (`must_present(..., "CLAUDE", ...)`-style), and an asserted block must stay. Move the remaining long reference sections (detailed gotchas, measurement history) to a notes file in the directory the repo already keeps long-form notes in (e.g. `docs/agent-notes/*.md` or `references/`), keep a one-line rule + link in place |
| `archive-note` | a directory that **holds historical material** has no `README.md` stating its provenance and how to restore it. A directory qualifies when its name says so (`archive/`, `historical/`, `_cleanup_YYYYMMDD/`, `历史版本/`) or when its contents are marked as superseded — an ordinary `spec/` or `plans/` directory with current content is not an archive and is left alone. The README is what marks the directory as an archive, so any README in a directory that already looks like an archive does the job | add `README.md`: historical only, what was moved and why (provenance: original path, size, hash/byte-equality evidence), restore commands, retention date, and the current sources of truth. A nested plan/archive dir is covered when an ancestor archive dir already has the README (e.g. `docs/archive/README.md` covers `docs/archive/plans/`). Android resource trees (`.../res/drawable/_archived/`) are exempt — aapt2 rejects non-resource files there |
| `cache-artifacts` | `__pycache__/` or `*.pyc` outside a quarantine/archive dir (git-ignored caches in a git repository are normal developer output and are skipped) | move it to a dated cleanup dir (or delete it — it is regenerable and allowed to be cleaned directly when the project rules say so); do not touch caches inside a quarantine dir that is waiting for its retention period |
| `lock-file` (INFO) | an Office lock / owner file (`~$report.docx`, `.~lock.report.docx#`, `~WRL1234.tmp`) outside a quarantine dir | it is live while the document is open and a leftover after a crash — once the document is closed, remove it |
| `backup-file` | an editor or merge leftover (`*.bak`, `*.orig`, `*.swp`, `*.wbk`, `*~`) in a subfolder, outside a quarantine dir (at the root it is reported as `root-artifacts`; git-ignored ones are skipped) | move it to a dated cleanup dir or delete it |
| `stale-script-path` | a script still hard-codes a path to a file that has since moved — the path no longer resolves, its own directory still does, and a file of that name now lives elsewhere in the project | update the path to the new location. A quoted path that simply does not exist is not reported — it may be an output the script creates, the destination of a copy or move, or prose that ends in a file name |
| `stale-quarantine-path` | a restore command names a path inside a quarantine directory that no longer exists | fix the restore instructions: the file was restored, moved or deleted without updating them |
| `empty-dir` (INFO) | an empty directory outside scratch, hidden, build, git-ignored, vendored and archive trees — usually what a move left behind | remove it, or document why it is kept |
| `empty-file` (INFO) | zero-byte document-like file (pdf/md/docx/zip/… or extensionless) outside tool profiles and quarantine dirs | verify no real copy depends on it (look for a sibling full-name PDF / checklist entry); if it is a truncated download residual, move it to a dated quarantine dir and log it |
| `broken-link` | relative markdown link target does not exist | fix the path; date-prefixed **or date-suffixed** files (`2026-12-30-topic.md`, `topic-2026-12-30.md`, `topic_2026-12-30.md`, `topic_20260819.md`, `20261020_report.md` — the date has to be glued to the title; a whitespace-separated date as in `revision notes 20261218.md` names a current draft and stays audited), dated snapshot folders (`docs/smoke/2026-09-15-…/`), `CHANGELOG.md`, git-ignored doc trees and vendored/evidence snapshot trees (`vendor/`, `third-party/`, `license-evidence/`, …) are skipped, and `build/` output dirs are skipped; links carrying a `:line` / `#L…` code-ref suffix are resolved by their file portion — if it is inside an old spec/plan, leave dated files alone rather than rewriting history. A target that starts with `/` is resolved against the repository root, and targets with spaces or angle brackets (`<my file.md>`) are checked too |
| `inline-path` | a backticked project-relative path (`04_publications/x.md`) in a current doc does not resolve from the repo root, the file's directory, or any package root (`package.json`, `manifest.yaml`, `pyproject.toml`, …). File names with spaces (`03_reports/v2 report 20261218.docx`) and backslash separators are validated too; prose around a path — two paths in one token, a command after it — is not | fix the path; if the line is a historical move/rename note, make it read as history (原位置/原引用/现位置/已并入/现权威为/移入/改为/已迁至/前身 …) or move the record into the archive README, which is skipped automatically. Dated snapshot files/folders (`*_YYYYMMDD.md`, `YYYYMMDD_*.md`, … see `broken-link`) and git-ignored doc trees are skipped too. Code references (`file.py:324`, `file.py:41,47`, `file.py#L324`, `file.py#symbol()`, `file.py::symbol`, `file.py:symbol`) are validated by their file portion; class or member mentions such as `ui/WidgetController` / `src/util.parse` resolve to the matching `.kt`/`.py`/`.ts`/… source file, but a name that already carries a document or source extension names exactly one file (`docs/notes.md` is not `docs/notes.py`). Paths under git-ignored dirs (caches, scratch dirs) are skipped as runtime artifacts; elided paths (`docs/a/.../x.md`) and placeholder templates (`…-YYYY-MM-DD.md`, `…-NNN-…`) are skipped; negated anti-examples (「不要写 `…`」), upstream/external-repository mentions (「移植」/原仓库, a backticked `owner/repo` not rooted at a local top-level folder, a capitalised `Owner/repo`, `github.com/` URLs, `gh api repos/...`) and historical wording (`matched`, `resolved to`, `previously`, `no longer exists`, `removed from`, `不在树里`, `不在本仓库`, `未入库`, `文件不存在`, `已并入`, `已迁至`, `原引用`, … — including a wrapped blockquote paragraph that carries the marker on another line) are skipped |
| `mixed-line-endings` | a markdown file contains both CRLF and bare LF | normalize to the line ending the project declares for that directory; the finding includes git index/worktree eol state (`i/mixed` means the committed blob itself is mixed — normalize and re-add); skip archived/historical snapshots (they are kept byte-for-byte), and do not mass-normalize authoritative manuscripts without asking |
| `packaging-exclusion` | a tool/scratch or developer-cache dir (`.claude/`, `tmp/`, `.pytest_cache/`, `.ruff_cache/`, `__pycache__/`, `.venv/`, `htmlcov/`, …) exists in a directory with `.vscodeignore` or `.difyignore` but that file does not exclude it (leading `/`, `**/`, trailing `/**` and `/*` forms are understood; last matching rule wins, so `!tmp/` re-includes `tmp/`; a file-level pattern such as `.claude/settings.local.json` does **not** exclude the whole `.claude/` directory) — or a package that ships as a VS Code extension (`engines.vscode`) or a Dify plugin (`kind: plugin`) has no ignore file at all | add the pattern to the package's ignore file (`.vscodeignore` for a VSIX, `.difyignore` for a `.difypkg`) *and* to the packer's forbidden-path list |
| `large-markdown` (INFO) | markdown file over 1000 lines | consider splitting, but never split a file that must stay single (e.g. a bilingual Marketplace README); for `TODO.md`/`ROADMAP.md`, archive completed sections under `docs/<archive>/` and link them instead of deleting history |

## 3. Structure optimization pass

The audit alone does not change the layout — this pass does. After interpreting the findings,
design a target layout, **show the move table (原位置 → 现位置; a whole folder as one row) and
get the user's confirmation once before the first move** — a synced folder has no `git mv` to
undo a wrong move. Skip the confirmation only when the user explicitly says to reorganize
directly. Then apply it and update the root `README.md` directory map.

**Document workspaces (non-git, folders named by date or topic).**

1. **Group dated folders into numbered stage folders.** A flat bag of `20260903_review/`,
   `20261013_research/`, `2026_planning/` plus a third of the documents loose at the root
   becomes contiguous stages, e.g. `01_inputs/`, `02_meetings/`, `03_reports/`,
   `04_briefs/`, `05_planning/`. Renumber so the numbers are contiguous; keep the
   original date in the child folder name so provenance stays visible.
2. **Move the loose root documents** into the stage folder they belong to; keep at the root
   only the directory map (`README.md`), the document currently being edited, and the
   scratch/quarantine dirs. Ten or more loose root documents is a signal (`root-clutter` INFO).
3. **Rename awkward names** — a leading `#`/`~`, a trailing space or a double space in a
   top-level folder name (`##20261215_new/`, `2026_plan 20 29…/`) is a path-tooling
   hazard; rename it in the same move.
4. **Scratch dirs** (`tmp/`, `_check_tmp/`, `temp/`, `scratch/`): keep them out of the stage
   numbering; register them in the root README (non-git) or `.gitignore` (git). Move
   regenerable scripts/renders out of the deliverable folders into them.
5. **Sync-conflict copies** (`_conflict_*`): byte-identical copy → dated quarantine dir with
   hash evidence; differing copy → leave in place and ask the user to compare.
6. **Update every reference the moves invalidated**, then re-run the script in section 5:
   - the root `README.md`: folder rows (what goes in / what does not), the root-document
     table and the quarantine rows;
   - backticked paths in current docs;
   - hard-coded paths in scripts and config files — the audit reports these as
     `stale-script-path`, but it reads the obvious cases only, so grep for the old folder
     names yourself and check each hit;
   - each quarantine dir's `README.md`: its restore commands and "current source of truth"
     pointers must follow the original when that file moves.

**Code repositories.** The same idea applies to root artifacts (`root-artifacts` → scratch
dir or quarantine), root research docs (`root-docs` → `docs/<research>/` + `docs/README.md`),
and tool dirs that must be excluded from packages (`packaging-exclusion`).

## 4. Playbook for the common moves

1. **Survey references before moving.** Grep the whole repo for the path (`docs/<promotion>`,
   `ARCHITECTURE.md`, `04_publications/…`, …) including tests, CI workflows, scripts and
   metadata files (for example `.bestpractices.json`). Update every hit in the same change.
2. **Use `git mv`** so history follows the file; update relative links inside moved files. In a
   non-git workspace (e.g. a synced document folder) use a plain move and record a restore
   command in the quarantine README.
3. **Promotional / marketing content** belongs in `docs/<marketing>/`, not mixed with contracts or
   specs.
4. **Historical plans and specs** get a `README.md` archive note pointing at the current sources of truth:
   the code, the rulebook (the agent instruction file), the architecture overview
   (`ARCHITECTURE.md`), and `docs/<contracts>/`. If a plan/spec tree sits under a tool namespace
   (e.g. `docs/superpowers/`), put the README in the dated `plans/` and `specs/` dirs themselves.
5. **Splitting an oversized agent doc:** first check who asserts on its text — tests, gate
   scripts and CI may assert literal strings inside the doc (e.g. `must_present(..., "CLAUDE", ...)`),
   and an asserted block must stay in place; grep the repo for the file name and for such assertions.
   Then put the full text of the rest in the long-form notes directory the repo already uses (e.g.
   `docs/agent-notes/<topic>.md`, or `references/<topic>.md` when the repo keeps its notes there),
   and keep a compact bullet per rule in the instruction file plus one link to the notes file. Do not
   drop actionable rules to save space.
6. **Root research docs:** move dated research/decision records (e.g. `*_2026-12-08.md`) to
   `docs/<research>/` with `git mv`; if they link to each other, keeping them together preserves the
   relative links, but links back to root files (`TODO.md`, the instruction file) and to
   `evaluation/` need one more `../..` level. Update backticked path mentions in the
   instruction file, `TODO.md` and READMEs too, not just markdown links.
7. **Packaging exclusion lists are manual in extension repos.** A tool/skill directory such as
   `.claude/` must be excluded in `.vscodeignore` *and* in the packer's forbidden-path list (e.g.
   `<packer>/scripts/package-contents.mjs`) and covered by that list's test, or it ships in the VSIX.
   In a Dify plugin the equivalent file is `.difyignore` (check the packager's forbidden-directory
   list, e.g. `<plugin>/scripts/verify_package.py`). In a monorepo both files typically live inside their
   package subdirectory, not at the repo root, and must be checked there.
8. **Document / research workspaces (numbered folders, no git).**
   - The root `README.md` is the directory map: every top-level folder and every
     `_cleanup_<YYYYMMDD>/` quarantine dir gets a row (what goes in / what does not), and the
     bulk-statistics table is recomputed after any move (file counts and sizes go stale fast).
   - Quarantine rule: move, never delete. Put removed items under
     `_cleanup_<YYYYMMDD>/` with the original relative path in the folder name, write a
     `README.md` (provenance, byte-equality/hash evidence, restore PowerShell commands,
     earliest delete date), and register the row in the root README and the project rulebook's
     directory-change table.
   - Protect placeholders and evidence: `*.baiduyun.p.downloading` files, files under directories
     referenced by verification docs (`_pilot/ocr_tsv/`, `staging/` cited as download origin,
     `_edge_profile/` holding a login session) must not be moved or deleted.
   - Do not rename or move files whose paths are cited by existing docs; if a path must change,
     update every current mention and leave historical mentions clearly marked, or keep them in
     the archive README.
   - Preserve line endings when editing with scripts (`open(..., newline='')`, keep each file's
     existing CRLF/LF); never normalize snapshots in an archive folder.
   - When a generated cache (e.g. `__pycache__/` after running a validation script) reappears,
     quarantine it into the current dated cleanup dir and add a row there instead of deleting,
     unless the project rules explicitly allow direct removal of regenerable caches.

## 5. Verify

- Re-run the script: warnings should drop to the ones the user accepted. Report every remaining
  WARN/INFO and why it was left (e.g. an authoritative manuscript with mixed line endings that
  needs the author's decision; a tool-managed hidden folder).
- The script reads markdown and the obvious script cases. After a reorganization of a document
  workspace, also grep the old folder names in scripts and in each quarantine README, and confirm
  that every restore command still points at the existing original.
- Run the repo's doc-related checks and tests (link checks, packaging guards, release gate static
  check; in a document workspace: a validation or statistics script, if the project has one).
- Report what moved, what was left alone and why. If the change touches only docs and scripts,
  say whether the repo's release gate treats it as a version bump or not.
- **Remind the user about commit + push.** If any repository (including the skill itself) now has
  changes, list the affected repositories and say the changes are uncommitted; propose a commit
  grouping and message per repository (respecting each repo's instruction-file rules on trailers,
  commit style and version bumps) and remind the user to push if they want the changes remote.
  Only commit or push when the user asks. When a push is rejected because the remote moved,
  fetch and rebase/merge the local commit before pushing; never force-push.
