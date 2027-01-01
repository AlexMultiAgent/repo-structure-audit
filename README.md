# repo-structure-audit

A skill that audits a repository's layout — documentation tree, root artifacts, agent
instruction files, archive folders, links, stale paths and packaging exclusions — with a
read-only Node script, then reorganizes it with judgment-driven fixes.

It works with any agent runtime (Claude Code, Codex, Cursor, Gemini CLI, …) and with any
repository layout: the checks key off conventions — numbered stage folders, dated snapshots,
quarantine directories, agent instruction files — not off a fixed list of names.

## Install

### Personal skill

```bash
git clone https://github.com/AlexMultiAgent/repo-structure-audit.git \
  ~/.claude/skills/repo-structure-audit
```

Claude Code picks it up automatically for every project. For one repository only, clone into
`<repo>/.claude/skills/repo-structure-audit` instead.

### Any other runtime

The folder follows the Agent Skills open standard (`SKILL.md` + `scripts/`), so it works with
Codex, Cursor, Gemini CLI and any other runtime that reads that format. With Vercel Labs'
community `skills` CLI:

```bash
npx skills add AlexMultiAgent/repo-structure-audit
```

It installs into `.agents/skills/` and links it into `.claude/skills/`. Copy or symlink the
folder into your runtime's own skills directory if it uses another location.

### Claude Code plugin marketplace

```text
/plugin marketplace add AlexMultiAgent/repo-structure-audit
/plugin install repo-structure-audit --marketplace AlexMultiAgent/repo-structure-audit
```

Nothing is auto-discovered just because the repository is public — pick one of the install paths
above.

## Run the check manually

From a repository you want to audit:

```bash
node <skill-dir>/scripts/audit-repo.mjs [repo-root] [--fail]
```

The script is read-only and needs only Node. `--fail` exits 1 when any warning is reported (for CI).

Two more flags:

```bash
node <skill-dir>/scripts/audit-repo.mjs --print-config   # print the conventions in effect
node <skill-dir>/scripts/audit-repo.mjs --config path.json # use a specific configuration file
```

## Configuration

The script knows a set of conventions: what a temporary directory is called, what an
archive folder is called, which files hold agent instructions, where the limits are. Those
defaults suit most projects. A project whose conventions differ declares them in
`.repo-structure-audit.json` in its repository:

```json
{
  "$schema": "https://raw.githubusercontent.com/AlexMultiAgent/repo-structure-audit/main/schema/repo-structure-audit.schema.json",
  "quarantineDirs": ["quarantine-{date}"],
  "scratchDirs": ["work", "scratch_area"],
  "agentDocLimit": 500
}
```

**The declaration extends the defaults; it never replaces them.** A list adds to the
built-in list, so `tmp` is still a scratch directory even after you declare `work`. A
number overrides the built-in value, and `0` disables that check.

**Where the file is found.** A configuration governs the directory that holds it and
everything below it. The script looks in the audited directory and then upward, stopping
after the git repository root — so a monorepo declares its conventions once at the root and
every package inherits them.

**How the settings are resolved.** Each key is resolved on its own: the nearest
configuration that mentions a key supplies its value, and a key nobody mentions takes the
built-in default. A package can therefore state one key of its own and still inherit the
rest:

```json
// at the repository root
{ "scratchDirs": ["work"], "agentDocLimit": 500 }
```

```json
// at packages/beta/ — this package's scratch directory is called `scratch`
{ "scratchDirs": ["scratch"] }
```

`packages/beta/` then treats `scratch/` as scratch and inherits `agentDocLimit` from the
root; every other package still treats `work/` as scratch.

**Sharing one configuration.** When several packages need the same conventions, keep them in
one file and include it rather than repeating it:

```json
// at config/audit-base.json
{ "scratchDirs": ["work"], "agentDocLimit": 500 }
```

```json
// at packages/beta/ — includes the shared file
{ "extends": ["../../config/audit-base.json"] }
```

The path is relative to the configuration file that names it. The including file wins over
the file it includes, the first file named wins over the later ones, and a file that
includes itself — directly or through another file — is reported rather than followed.

**Waiving a convention for one path.** A rule and its exception live in the same file:
`except` names the paths a convention does not apply to. Each path is relative to the
configuration file that declares it, and covers the path itself and everything below it.

An **array** waives the whole convention at those paths — declared and built-in alike:

```json
{
  "scratchDirs": ["work"],
  "except": { "scratchDirs": ["packages/legacy/work"] }
}
```

Every package but `packages/legacy` treats `work/` as scratch; inside that subtree the
audit walks it like any other directory — including one named `tmp`.

An **object** waives one declared entry at those paths, leaving the other entries and the
built-ins active:

```json
{
  "scratchDirs": ["work", "shed"],
  "except": { "scratchDirs": { "work": ["packages/legacy"] } }
}
```

`packages/legacy/work` is audited, `packages/legacy/shed` is still scratch, and a
built-in scratch name there is still skipped.

Exemptions can waive `scratchDirs`, `archiveDirs`, `quarantineDirs`, `skipDirs` and
`devDirs`. They union across the whole chain — every configuration's exemption applies,
and there is no way to un-exempt.

**Composing several sources.** `extends` may name several files, and `--config` may be
given more than once. The files are composed in the order given, each key resolved
independently: a team-wide file and a product-wide file can each carry their own keys, and
the first file named wins where they overlap:

```bash
node audit-repo.mjs . --config config/team.json --config config/product.json
```

`--config <path>` names a file explicitly. It replaces the search above the audited root
and sits at the outermost layer; configurations inside the tree still apply to the
packages that declare them, because they are nearer.

**An invalid file is an error.** A misspelled key, a wrong type or a negative threshold
is reported with the file name and the problem, and the script exits `2` without running
any check:

```
error: invalid configuration in /repo/.repo-structure-audit.json:
  - unknown key "scratchDir" (did you mean "scratchDirs"?)
  - "agentDocLimit" must be a non-negative integer, got "500 lines"
```

### Keys

Directory names are matched against the directory's own name, case-insensitively. File
keys are matched exactly.

| Key | Kind | Matches | Built-in default |
| --- | --- | --- | --- |
| `except` | object | — | none |
| `extends` | paths | — | none |
| `scratchDirs` | glob | directory name | `tmp`, `temp`, `scratch`, `_tmp`, `临时…`, `暂存…` |
| `archiveDirs` | glob | directory name | `plan`, `plans`, `spec`, `specs`, `archive`, `archives`, `historical` |
| `quarantineDirs` | glob | directory name | `_待清理_…`, `_archive_…`, `archived-…` |
| `devDirs` | exact | directory name | `.claude`, `__pycache__`, `.venv`, `htmlcov`, … |
| `skipDirs` | exact | directory name | `node_modules`, `dist`, `build`, `target`, … |
| `outputDirs` | exact | directory name | `dist`, `build`, `out`, `target`, … |
| `agentDocs` | exact | repository-relative path | `CLAUDE.md`, `AGENTS.md`, `.claude/CLAUDE.md`, … |
| `rootDocs` | exact | file name | `README.md`, `LICENSE.md`, `CONTRIBUTING.md`, … |
| `ignoreFiles` | exact | file name | `.vscodeignore`, `.difyignore` |
| `packageMarkers` | exact | file name | `package.json`, `manifest.yaml`, `pyproject.toml`, … |
| `documentExtensions` | exact | file extension | `.md`, `.docx`, `.pdf`, … |
| `agentDocLimit` | integer | lines in an agent instruction file | `800` |
| `markdownLineLimit` | integer | lines in any markdown file | `1000` |
| `rootClutterThreshold` | integer | loose documents at the workspace root | `10` |

### Glob syntax

`scratchDirs`, `archiveDirs` and `quarantineDirs` take glob patterns:

| Pattern | Matches |
| --- | --- |
| `*` | any run of characters except `/` |
| `**` | any run of characters, including `/` |
| `?` | exactly one character |
| `{date}` | a date: `2026-12-31`, `2026_12_31` or `20261231` |

Everything else is literal. The patterns are anchored at both ends, so `work` matches
`work` and not `workshop`.

The file is plain JSON: no comments, no trailing commas. A UTF-8 byte-order mark is
tolerated. The schema is at
[schema/repo-structure-audit.schema.json](schema/repo-structure-audit.schema.json), so
editors can complete and validate it.

## Checks

| Check | What it flags |
| --- | --- |
| `root-artifacts` | build output at the repo root (`*.vsix`, `*.difypkg`, `*.tgz`, `*.zip`, `*.log`, …) |
| `root-docs` | non-conventional markdown docs at the repo root that are not registered in the root README or an agent instruction file; registered rulebooks are INFO (standard community files such as `SUPPORT.md`, `GOVERNANCE.md`, and the agent instruction files themselves, are allowed) |
| `scratch-dir` | `tmp/`-style directories at the root (`tmp`, `temp`, `scratch`, `_check_tmp`, `_tmp`) that are not git-ignored (git repo) or not registered in the directory map (non-git workspace) |
| `directory-map` | no root README / agent instruction file directory map while there are ≥3 top-level folders, or ≥2 numbered ones (WARN; INFO only for a non-numbered layout inside a git repository) |
| `root-clutter` | ≥10 loose documents at the root of a non-git document workspace (the directory map and non-document files are not counted — info: group them by the structure optimization pass) |
| `sync-conflict` | cloud-drive sync conflict copies (`_conflict_<user>_<ts>`, `*.sync-conflict-*`) outside a quarantine dir; the message reports whether the copy is byte-identical to the sibling original (safe to quarantine) or differs (compare manually) |
| `numbered-dir-gap` | numbered top-level folders (`01_…`, `02_…`) with a missing number (document workspaces) |
| `unregistered-dir` | top-level folders not mentioned in the directory map (numbered workspaces; also non-numbered document workspaces once the map names a top-level folder). A name counts only as a whole path segment — "the HTML template engine" does not register a `temp/` folder |
| `packaging-exclusion` | developer dirs (`.claude/`, `tmp/`, `.pytest_cache/`, `.ruff_cache/`, `__pycache__/`, `.venv/`, `htmlcov/`, …) an extension's `.vscodeignore` or a plugin's `.difyignore` does not exclude (root or package subdirectory; last matching rule wins and `!` negations re-include; a file-level pattern such as `.claude/settings.local.json` does not exclude the whole directory), and a package that ships as a VS Code extension or a Dify plugin but has no ignore file at all |
| `docs-index` | `docs/` with several markdown files (counted recursively) but no case-insensitive `docs/README.md` / `docs/{README,INDEX}.md` index |
| `agent-doc-size` | any agent instruction file (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, …) over 800 lines |
| `archive-note` | a directory that holds historical material (its name says so, or its contents are marked as superseded) without a README stating provenance and how to restore. Any README in a directory that already looks like an archive marks it as one; an ordinary `spec/` or `plans/` directory with current content is not an archive |
| `cache-artifacts` | regenerated `__pycache__` or `*.pyc` outside a quarantine/archive folder (git-ignored caches are skipped) |
| `lock-file` | Office lock / owner files (`~$report.docx`, `.~lock.report.docx#`, `~WRL1234.tmp`) outside a quarantine dir — info, they are live while the document is open |
| `backup-file` | editor and merge leftovers (`*.bak`, `*.orig`, `*.swp`, `*.wbk`, `*~`) in a subfolder, outside a quarantine dir (git-ignored ones are skipped) |
| `stale-script-path` | a script still hard-codes a path to a file that has since moved — the path no longer resolves, its own directory still does, and a file of that name now lives elsewhere in the project. A quoted path that simply does not exist is not reported: it may be an output the script creates or the destination of a copy or move |
| `stale-quarantine-path` | a restore command names a path inside a quarantine directory that no longer exists |
| `empty-dir` | empty directories outside scratch, hidden, build, git-ignored, vendored and archive trees — info |
| `empty-file` | zero-byte document-like files (likely truncated downloads) — info |
| `broken-link` | broken relative links in markdown (dated files and dated folders, archive folders, `CHANGELOG.md`, git-ignored doc trees, and links carrying a `:line` / `#L` code-ref suffix are skipped; a date separated from the title by whitespace does not mark a snapshot). Targets starting with `/` resolve against the repository root; targets with spaces or angle brackets are checked |
| `inline-path` | backticked project-relative paths in current docs that do not resolve from the repo root, file directory or package root (dated snapshot files/folders, git-ignored doc trees, historical move/rename wording — `原引用`, `已并入`, `现权威`, `文件不存在`, `已迁至`, `前身`, `matched`, `no longer exists`, `不在树里`, `未入库`, … — and wrapped blockquotes, code refs `file.py:324` / `file.py:41,47` / `file.py#symbol()` / `file.py::symbol` / `file.py:symbol`, class or member names resolving to a source file (`src/util.parse` → `src/util.ts`), while a document or source extension names exactly one file, git-ignored runtime paths, negated anti-examples (`不要写 …`; bare `别` in 分别/特别 is not a negation), elided `…` / `...` paths, placeholder templates (`YYYY-MM-DD`, `NNN`), upstream/external-repository citations (`owner/repo`, `github.com/` URLs; path-like `cmd/tool.go` and `Windows/Linux` are not repo citations skipped; file names with spaces and backslash separators are validated, prose around a path is not) |
| `mixed-line-endings` | markdown files mixing CRLF and LF (historical snapshots skipped; includes git index/worktree eol state when in a git repo) |
| `large-markdown` | markdown files over 1000 lines (info) |

See [SKILL.md](SKILL.md) for the agent workflow and fix playbook.

## Workflow notes

- **Structure optimization pass:** after the mechanical findings, the skill designs a target
  layout, shows the move table (原位置 → 现位置) and applies it after one confirmation — numbered
  stage folders for document workspaces, loose root documents grouped into them, scratch and
  sync-conflict copies registered/quarantined, and the root README.md directory map updated.
  Only an explicit "reorganize directly" skips the confirmation.
- **Multi-repository workspaces:** when the working directory is not itself a git repository and
  contains several child repositories, the agent audits each repository separately (one script run
  per repository root) instead of running once on the container directory. With 3+ repositories or
  substantive findings it proposes fanning out read-only per-repository audit agents and asks
  before editing.
- **Commit + push reminder:** after fixes are verified, the agent lists the affected repositories,
  says the changes are uncommitted, proposes per-repository commit messages (respecting each
  repo's instruction-file rules) and reminds about pushing — but only commits or pushes when asked.

## Development

The audit script is plain Node with no dependencies. Its behaviour is locked in by a smoke-test
suite that runs the same way locally and in CI:

```bash
bash scripts/smoke-test.sh
```

### Releasing

1. Bump the version in `.claude-plugin/plugin.json`.
2. Add a section for it to `CHANGELOG.md`.
3. Commit, then tag and push the tag — the release workflow verifies the tag matches
   `plugin.json`, runs the checks on the tagged commit, packages it, and publishes the
   GitHub release with the changelog section as its notes:

   ```bash
   git tag -a v2.0.1 -m "v2.0.1" && git push origin v2.0.1
   ```

## License

Apache License 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
