#!/usr/bin/env node
// Repository structure audit — read-only.
// Usage: node audit-repo.mjs [repo-root] [--fail]
// Prints findings and exits 0. With --fail, exits 1 when any WARN is reported.
//
// Works for code repositories and for document / research workspaces that use
// numbered top-level folders (01_…, 02_…) or date-named folders (20260903推进会),
// dated quarantine folders (_待清理_YYYYMMDD, _archive_2026-12-31) and a root
// README as the directory map.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';

const args = process.argv.slice(2);
const failOnFindings = args.includes('--fail');
const rootArg = args.find((arg) => !arg.startsWith('--'));
const root = resolve(rootArg ?? process.cwd());

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', 'out', '.vscode-test', 'build']);
const ARTIFACT_FILE = /\.(vsix|difypkg|tgz|tar\.gz|zip|log|bak|orig)$/i;
const SCRATCH_DIR = /^(?:_?tmp|temp|scratch)(?:[-_.]|$)|_tmp$|^(?:临时|暂存)/i;
// Dated snapshot names: `2026-12-30-topic.md`, `topic-2026-12-30.md`,
// `topic_2026-12-30.md`, and the Chinese-style `_YYYYMMDD` suffix / `YYYYMMDD_`
// prefix used by research reports (`分析_20260819.md`, `20261020_report.md`).
// The date must be glued to the title. A whitespace-separated date
// (`修订说明 20261218.md`, `20261218 修订说明.md`) is how a current office
// draft is named, not a snapshot marker, so such files stay audited.
const DATED_PREFIX = /^(?:\d{4}-\d{2}-\d{2}|\d{8})(?!\s)/;
const DATED_SUFFIX = /[-_](?:\d{4}-\d{2}(?:-\d{2})?|\d{8})$/;
const isDatedFile = (file) => {
  const stem = basename(file).replace(/\.md$/i, '');
  return DATED_PREFIX.test(stem) || DATED_SUFFIX.test(stem);
};
// Cloud-drive sync conflict copies: Baidu `<name>_冲突文件_<user>_<timestamp>.<ext>`
// and Syncthing `*.sync-conflict-YYYYMMDD-HHMMSS-…`. Bare `(1)` / `（2）` suffixes are
// NOT matched — they are also legitimate names (`…（模板）（2）.xlsx`, `… (20261201).wps`).
// The patterns are anchored so a normal document whose title mentions 冲突文件 is not flagged.
const SYNC_CONFLICT = /_冲突文件_[^/]+_\d{14}\.[^.]+$|\.sync-conflict-\d{8}-\d{6}[\w-]*\.[^.]+$/i;
const syncConflictOriginal = (name) => {
  const original = name
    .replace(/_?冲突文件_.*?(\.[^.]+)$/, '$1')
    .replace(/\.sync-conflict-\d[\w-]*(\.[^.]+)$/, '$1');
  return original !== name && !original.startsWith('.') ? original : null;
};
const sha256Of = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
// Third-party / evidence snapshot trees: links inside upstream excerpts are
// archival and not this repo's to fix.
const VENDORED_SEGMENT = /^(vendor|vendored|third[-_]?party|thirdparty|license-evidence|evidence|snapshots?)$/i;
const isVendoredPath = (relPath) => relPath.split('/').some((seg) => VENDORED_SEGMENT.test(seg));
const ARCHIVE_DIR_NAMES = new Set(['plan', 'plans', 'spec', 'specs', 'archive', 'archives', 'historical']);
// Dated quarantine / cleanup folders used by document workspaces, e.g.
// `_待清理_20261231/`, `_archive_2026-12-31/`, `_旧稿_20261231/`, `archived-2026-12-31/`.
// They hold removed material and must always carry a README with provenance
// and restore instructions.
const QUARANTINE_DIR = /^_(?:待清理|archive|archiv|archived|历史|旧稿|旧版|备份|trash|to[-_]?delete)|^(?:archive|archived|historical|old|backup|trash)[-_]/i;
const isArchiveDirName = (name) => ARCHIVE_DIR_NAMES.has(name.toLowerCase()) || QUARANTINE_DIR.test(name);
// Conventional root-level markdown that does not need to move under docs/.
// CLAUDE.local.md is the personal, usually git-ignored companion to CLAUDE.md;
// NOTICE / PRIVACY / THIRD-PARTY-NOTICES are standard legal/provenance files
// that packaging and marketplace conventions expect at the package root.
const ROOT_DOC_ALLOW = new Set([
  'readme.md', 'claude.md', 'claude.local.md', 'agents.md', 'gemini.md', 'contributing.md',
  'changelog.md', 'license.md', 'security.md', 'support.md', 'privacy.md', 'notice.md',
  'third-party-notices.md', 'code_of_conduct.md', 'governance.md',
  'architecture.md', 'todo.md', 'roadmap.md',
]);
// Agent instruction docs that register root documents (and are themselves
// audited). Claude Code projects often keep the instructions at
// `.claude/CLAUDE.md`; read it too, not only the root-level files.
const ROOT_INDEX_NAMES = [
  'README.md', 'CLAUDE.md', 'AGENTS.md', 'GEMINI.md', 'CLAUDE.local.md',
  '.claude/CLAUDE.md', '.claude/AGENTS.md',
];
// The directory walk skips hidden directories, but these tracked agent
// instruction files are read by coding agents — include them explicitly so
// size, link and stale-path checks cover them too.
const HIDDEN_AGENT_DOCS = ['.claude/CLAUDE.md', '.claude/AGENTS.md', '.github/copilot-instructions.md'];
const AGENT_DOC_LIMIT = 800; // lines
const HUGE_MD_LIMIT = 1000; // lines
// Zero-byte document-like files are almost always truncated downloads. Skip
// tool profiles, vendored libs and quarantine folders when reporting them.
const EMPTY_DOC_EXT = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.md', '.txt', '.csv', '.tsv',
  '.epub', '.zip', '.rar', '.7z', '.png', '.jpg', '.jpeg', '.webp', '.gif',
]);
const TOOL_PROFILE_SEGMENT = /(^_pylibs$|^_vendor$|^node_modules$|^site-packages$|^vendor$|profile)/i;
// Words on a line that mark a historical / moved-path mention rather than a
// current path reference (Chinese and English prose).
const HISTORICAL_LINE = /原位置|原路径|原目录|原引用|原文件|原链接|原地址|现位置|现权威|现位于|原处|移入|移走|已移|移至|迁移|迁至|已迁至|迁为|已迁为|迁出|迁入|搬至|搬入|并入|已并入|合并至|合并入|归档至|改为|改名|更名|改题|定名|终定|曾|历史|已改|快照|之前|此前|原为|原在|旧写法|隔离|删除|移除|已删|已移除|前身|文件不存在|路径不存在|已不存在|不在树里|不在本仓库|不在仓库|未入库|未提交|\b(?:previously|formerly|used to|was moved|were moved|moved from|moved to|renamed|historical|matched|resolved to|would resolve|did not exist|does not exist|never existed|nonexistent|no such file|no longer exists?|no longer present|removed from|has been removed|has been deleted|was deleted|were deleted|deleted in|not in this repo|never committed|instead of)\b/i;
// Placeholder segments in template paths (`docs/oem-rom-survival-results-YYYY-MM-DD.md`,
// `docs/assets/terminology-NNN-<date>.docx`) are not literal paths.
const PLACEHOLDER_SEGMENT = /\b(?:YYYY|YY|MM|DD|NN+|XX+)\b/;
// A backticked path right after a negation is an anti-example
// (「不要写 `evaluation/results/x.md`」), not a current path reference.
// Bare 别 is not enough — it would match 分别 / 特别.
const NEGATED_MENTION = /(?:不要|别(?:写|用|引用|提|加|填|放|出现)|勿|避免|禁止|反例|错误写法|not\s+write)[^\n`]{0,12}$/i;
// Prose about an upstream / external repository (「按作者 revision 的 `app/dailv.py` 移植：」)
// cites another project's paths; they are not expected to exist in this repo.
const EXTERNAL_LINE = /移植自|移植：|移植:|上游(?:仓库|项目|作者)|原仓库|原项目|外部仓库|外部项目/;
// A line citing another repository by name — a backticked `owner/repo` that is
// not rooted at a local top-level folder (`MiniMax-AI/cli`, `Kayuii/kimi-usage`),
// a capitalised bare `Owner/repo`, a github.com URL or `gh api repos/...` — names
// paths in that project, not in this repository.
const EXTERNAL_REPO_URL = /(?:github\.com\/|gh\s+api\s+repos\/)/i;
const OWNER_REPO_TOKEN = /^[A-Za-z0-9][\w.-]*\/[\w.-]+$/;
// Path-like tokens (`cmd/tool.go`) and OS / tech pairing words (`Windows/Linux`,
// `macOS/Unix`) are not `owner/repo` citations.
const NOT_REPO_WORD = /^(?:Windows|Linux|macOS|MacOS|Unix|Android|iOS|Darwin|HTTP|HTTPS|TODO|FIXME|CLI|API|JSON|YAML|PowerShell|Bash|Python|Node)\//;
const BARE_OWNER_REPO = /(?:^|[^\w/.-])([A-Z][\w.-]*\/[\w.-]+)(?=$|[^\w/.-])/g;
function citesExternalRepo(line) {
  if (EXTERNAL_REPO_URL.test(line)) return true;
  for (const match of line.matchAll(BACKTICK_RE)) {
    const token = match[1].trim();
    if (!OWNER_REPO_TOKEN.test(token)) continue;
    if (topDirPrefixes.some((prefix) => token.startsWith(prefix))) continue;
    if (NOT_REPO_WORD.test(token)) continue;
    if (/\.[A-Za-z0-9]+$/.test(token.split('/').pop())) continue;
    return true;
  }
  for (const match of line.matchAll(BARE_OWNER_REPO)) {
    const token = match[1];
    if (topDirPrefixes.some((prefix) => token.startsWith(prefix))) continue;
    if (NOT_REPO_WORD.test(token)) continue;
    return true;
  }
  return false;
}

const findings = [];
function add(level, check, message, path) {
  findings.push({ level, check, message, path });
}

function shouldSkipDir(name) {
  return SKIP_DIRS.has(name) || name.startsWith('.') || SCRATCH_DIR.test(name);
}

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!shouldSkipDir(entry.name)) walk(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

// The audited path may be a subdirectory of a git repository (monorepo
// package), so ask git rather than looking for `root/.git`.
let gitRepoCache = null;
function isInGitRepo() {
  if (gitRepoCache !== null) return gitRepoCache;
  try {
    const out = execFileSync('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    gitRepoCache = out.trim() === 'true';
  } catch {
    gitRepoCache = false;
  }
  return gitRepoCache;
}

function isGitIgnored(relPath) {
  if (!isInGitRepo()) return false;
  try {
    // `--no-index` makes check-ignore consult the ignore rules even when a
    // tracked file lives inside an otherwise ignored scratch dir (e.g. Yila's
    // tracked tmp_run/_run_one.ps1 with `tmp_run/` in .gitignore).
    execFileSync('git', ['-C', root, 'check-ignore', '-q', '--no-index', '--', relPath], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function linesOf(file) {
  return readFileSync(file, 'utf8').split(/\r?\n/).length;
}

function rel(file) {
  return relative(root, file).split('\\').join('/');
}

function isInArchive(relPath) {
  return relPath.split('/').some((seg) => isArchiveDirName(seg));
}

// Code references point at a line or symbol inside a file:
// `app/detector.py:324`, `app/detector.py:324-330`, `app/build.gradle.kts:41,47`,
// `app/build.gradle.kts:1026/1043/1081`, `app/detector.py#L324`,
// `app/build.gradle.kts#gitVersionName()`, `app/model_preload.py::_export_onnx`,
// `app/build.gradle.kts:filterManifestForProfile`.
// Only the file portion is a path.
function stripCodeRef(token) {
  return token
    .replace(/#L\d+(?:-L?\d+)?$/i, '')
    .replace(/#[A-Za-z_$][\w$]*(?:\(\))?$/, '')
    .replace(/::.*$/, '')
    .replace(/:\d+(?:[,/]\d+)+$/, '')
    .replace(/:\d+(?:[-–]\d+)?$/, '')
    .replace(/:[0-9XY]+(?:[-–][0-9XY]+)?$/i, '')
    .replace(/:[A-Za-z_$][\w$]*(?:\(\))?$/, '');
}
// `ChatActivityHeaderController` / `ModelReadinessCoordinator.refresh` are
// class / member mentions in prose; they resolve to the matching source file.
const CODE_SYMBOL_EXTS = ['.kt', '.java', '.py', '.ts', '.tsx', '.js', '.jsx', '.go', '.rs', '.cs', '.cpp', '.h'];
function codeRefVariants(candidate) {
  const stem = candidate.replace(/\.[A-Za-z_$][\w$]*$/, '');
  return [
    candidate,
    ...CODE_SYMBOL_EXTS.map((ext) => `${candidate}${ext}`),
    ...CODE_SYMBOL_EXTS.map((ext) => `${stem}${ext}`),
  ];
}

// For a tracked file, report whether the mixed endings live in the committed
// blob (i/mixed) or only in the working copy (e.g. a line-ending checkout).
function gitEolInfo(relPath) {
  if (!isInGitRepo()) return null;
  try {
    const out = execFileSync('git', ['-C', root, 'ls-files', '--eol', '--', relPath], { encoding: 'utf8' });
    const match = out.match(/^\s*(i\/\S+)\s+(w\/\S+)/m);
    return match ? { index: match[1], worktree: match[2] } : null;
  } catch {
    return null;
  }
}

const allFiles = walk(root);
for (const relPath of HIDDEN_AGENT_DOCS) {
  const full = join(root, relPath);
  if (existsSync(full) && statSync(full).isFile()) allFiles.push(full);
}
const rootEntries = readdirSync(root, { withFileTypes: true });
const NON_PROJECT_DIR = /^(__pycache__|__MACOSX)$/i;
const topDirs = rootEntries
  .filter((entry) => entry.isDirectory() && !shouldSkipDir(entry.name) && !NON_PROJECT_DIR.test(entry.name))
  .map((entry) => entry.name);
const rootIndexText = ROOT_INDEX_NAMES
  .map((name) => join(root, name))
  .filter((file) => existsSync(file))
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');
const rootReadmePath = join(root, 'README.md');
const rootReadmeText = existsSync(rootReadmePath) ? readFileSync(rootReadmePath, 'utf8') : '';

// Package roots are directories that own their own manifest. In a monorepo,
// docs often cite paths relative to a package root (e.g. `scripts/package.py`
// under dify-plugin-MD2Docx/) rather than to the repository root.
const PACKAGE_MARKERS = ['package.json', 'manifest.yaml', 'pyproject.toml', 'setup.py', 'Cargo.toml', 'go.mod'];
const packageRoots = new Set([root]);
function collectPackageRoots(dir) {
  if (dir !== root && PACKAGE_MARKERS.some((marker) => existsSync(join(dir, marker)))) {
    packageRoots.add(dir);
  }
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || shouldSkipDir(entry.name)) continue;
    collectPackageRoots(join(dir, entry.name));
  }
}
collectPackageRoots(root);

// --- 1. Root build artifacts and scratch directories -----------------------
for (const entry of rootEntries) {
  const relPath = entry.name;
  if (entry.isFile() && ARTIFACT_FILE.test(entry.name)) {
    add('WARN', 'root-artifacts', `build artifact at repo root: ${relPath} (move to a git-ignored scratch dir or delete)`, relPath);
  }
  if (entry.isDirectory() && SCRATCH_DIR.test(entry.name)) {
    if (isGitIgnored(relPath)) {
      add('INFO', 'scratch-dir', `scratch directory at repo root (git-ignored): ${relPath}/`, relPath);
    } else if (!isInGitRepo() && rootIndexText.includes(entry.name)) {
      add('INFO', 'scratch-dir', `scratch directory at repo root (registered in README.md / CLAUDE.md): ${relPath}/`, relPath);
    } else if (!isInGitRepo()) {
      add('WARN', 'scratch-dir', `scratch directory at repo root is not registered: ${relPath}/ (non-git workspace: register it in README.md / CLAUDE.md, or move it into a dated quarantine dir)`, relPath);
    } else {
      add('WARN', 'scratch-dir', `scratch directory at repo root is not git-ignored: ${relPath}/`, relPath);
    }
  }
  if (entry.isFile() && entry.name.toLowerCase().endsWith('.md') && !ROOT_DOC_ALLOW.has(entry.name.toLowerCase())) {
    // A root-level rulebook / guide that the root README or CLAUDE.md itself
    // names (e.g. 规范_命名与归档.md) is intentional: allow it as registered.
    if (rootIndexText.includes(entry.name)) {
      add('INFO', 'root-docs', `root document is registered in README.md / CLAUDE.md (including .claude/CLAUDE.md): ${relPath} (treated as intentional)`, relPath);
    } else {
      add('WARN', 'root-docs', `non-standard document at repo root: ${relPath} (register it in README.md / CLAUDE.md, or move it under docs/ — dated research/plans to docs/research/ — and link from the docs index)`, relPath);
    }
  }
}

// --- 1a. Numbered document-workspace layout --------------------------------
// Workspaces with numbered top-level folders (01_…, 02_…) use the root README
// as the directory map. Check numbering is contiguous and every top-level
// folder is registered in it.
// Every top-level folder of a document workspace belongs in the root README map.
function reportUnregisteredDirs() {
  for (const name of topDirs) {
    if (!rootReadmeText.includes(name)) {
      add('WARN', 'unregistered-dir', `top-level directory is not mentioned in README.md: ${name}/ (add it to the directory map)`, `${name}/`);
    }
  }
}
const numberedDirs = topDirs.filter((name) => /^\d{2}[_.-]/.test(name));
if (numberedDirs.length >= 2) {
  const numbers = numberedDirs.map((name) => Number.parseInt(name.slice(0, 2), 10)).sort((a, b) => a - b);
  const missing = [];
  for (let n = numbers[0]; n <= numbers[numbers.length - 1]; n += 1) {
    if (!numbers.includes(n)) missing.push(String(n).padStart(2, '0'));
  }
  if (missing.length > 0) {
    add('WARN', 'numbered-dir-gap', `numbered top-level directories are not contiguous; missing: ${missing.join(', ')} (register or renumber, then update README and 规范)`, '.');
  }
  if (rootReadmeText) reportUnregisteredDirs();
}

// A non-numbered document workspace — no git, top-level folders named by date or
// topic, office / PDF documents inside — is navigated through its root README in
// the same way. Once the README names a top-level folder it works as the
// directory map, and every top-level folder has to be in it. A non-git code
// snapshot (no office documents) is not a document workspace and stays quiet.
const OFFICE_DOC_EXT = /\.(docx?|xlsx?|pptx?|pdf|wps)$/i;
const hasOfficeDocs = allFiles.some((file) => OFFICE_DOC_EXT.test(basename(file)));
if (!isInGitRepo() && numberedDirs.length < 2 && rootReadmeText && hasOfficeDocs) {
  if (topDirs.some((name) => rootReadmeText.includes(name))) reportUnregisteredDirs();
}

// --- 1a-2. Directory map ---------------------------------------------------
// A document workspace needs a root README.md (or CLAUDE.md/AGENTS.md) that
// lists every top-level folder; a flat bag of dated folders without one is
// not navigable. Non-git workspaces with several top-level folders get a WARN.
// Two or more numbered top-level folders mark a document workspace even inside
// a git repository, where a missing README is then a real gap and not a hint.
if ((topDirs.length >= 3 || numberedDirs.length >= 2) && rootIndexText.trim() === '') {
  add(
    !isInGitRepo() || numberedDirs.length >= 2 ? 'WARN' : 'INFO',
    'directory-map',
    `workspace has ${topDirs.length} top-level folders but no root README.md / CLAUDE.md directory map; add README.md listing each folder (what goes in / what does not)`,
    '.',
  );
}

// --- 1a-3. Loose files at the root of a document workspace ------------------
// A non-git document workspace that keeps a dozen drafts loose at the root
// should group them into stage folders; reported as INFO for the layout pass.
if (!isInGitRepo()) {
  // The directory map itself (README.md, CLAUDE.md, …) is not a loose document.
  const rootIndexBasenames = new Set(ROOT_INDEX_NAMES.map((name) => basename(name).toLowerCase()));
  const loose = rootEntries.filter(
    (entry) => entry.isFile() && !entry.name.startsWith('.') && !rootIndexBasenames.has(entry.name.toLowerCase()),
  ).length;
  if (loose >= 10) {
    add('INFO', 'root-clutter', `${loose} loose files at the root of a non-git document workspace; consider grouping them into stage folders (see the structure optimization pass)`, '.');
  }
}

// --- 1b. VS Code extension packaging exclusions (.vscodeignore) -------------
// In an extension repo a tool/scratch directory at the top level ships in the
// VSIX unless .vscodeignore excludes it, and the packer's forbidden-path list
// must agree. Flag any well-known developer directory that is neither.
const DEV_DIRS = [
  '.claude', '.superpowers', '.playwright-cli', '.remember', '.vscode-test', 'tmp',
  // Python / Dify plugin developer output: `dify plugin package` honours only
  // `.difyignore` (not `.gitignore`), so these leak into the package unless
  // listed there too.
  '__pycache__', '.pytest_cache', '.ruff_cache', '.mypy_cache', '.venv', 'venv', 'htmlcov',
];
const IGNORE_FILES = new Set(['.vscodeignore', '.difyignore']);
function checkIgnoreFile(ignorePath) {
  const pkgDir = dirname(ignorePath);
  const ignoreName = basename(ignorePath);
  const ignoreRules = readFileSync(ignorePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) => {
      const negated = line.startsWith('!');
      const pattern = (negated ? line.slice(1) : line)
        .replace(/^\.\//, '')
        .replace(/^\//, '')
        .replace(/^\*\*\//, '')
        .replace(/\/\*\*$/, '')
        .replace(/\/\*$/, '')
        .replace(/\/$/, '');
      return { negated, pattern };
    })
    .filter((rule) => rule.pattern.length > 0);
  // A file-level pattern (`.claude/settings.local.json`) does not exclude the
  // whole directory; only the directory itself or a glob over its name does.
  const matchesDir = (pattern, dirName) => {
    if (pattern === dirName) return true;
    if (pattern.endsWith('*') && dirName.startsWith(pattern.slice(0, -1))) return true;
    return false;
  };
  // Later rules win, so a negated directory (`!tmp/`) re-includes it.
  const isIgnoredByList = (dirName) => {
    let ignored = false;
    for (const rule of ignoreRules) {
      if (matchesDir(rule.pattern, dirName)) ignored = !rule.negated;
    }
    return ignored;
  };
  for (const dirName of DEV_DIRS) {
    const full = join(pkgDir, dirName);
    let isDir = false;
    try {
      isDir = existsSync(full) && statSync(full).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) continue;
    if (!isIgnoredByList(dirName)) {
      const relIgnore = rel(ignorePath);
      const relDir = rel(full) + '/';
      add(
        'WARN',
        'packaging-exclusion',
        `${relDir} exists but ${relIgnore} does not exclude it; it would ship in the package (also add it to the packer's forbidden-path list)`,
        relDir,
      );
    }
  }
}
for (const file of allFiles) {
  if (IGNORE_FILES.has(basename(file))) checkIgnoreFile(file);
}

// --- 2. docs/ index --------------------------------------------------------
const docsDir = join(root, 'docs');
if (existsSync(docsDir)) {
  const docsFiles = walk(docsDir);
  const docsMarkdown = docsFiles.filter((file) => file.toLowerCase().endsWith('.md'));
  const hasIndex = readdirSync(docsDir, { withFileTypes: true }).some(
    (entry) => entry.isFile() && /^(readme|index)\.md$/i.test(entry.name),
  );
  // Count every markdown file under docs/ recursively — top-level docs such
  // as docs/architecture.md count too, not only files in subdirectories like
  // docs/release-notes/.
  if (!hasIndex && docsMarkdown.length >= 2) {
    add('WARN', 'docs-index', `docs/ has ${docsMarkdown.length} markdown files but no README.md / INDEX.md index`, 'docs/');
  }
}

// --- 3. Oversized agent instruction docs -----------------------------------
// Any CLAUDE.md / AGENTS.md in the repository (root, `.claude/`, or a package
// subdirectory).
for (const file of allFiles) {
  const name = basename(file).toLowerCase();
  if (name !== 'claude.md' && name !== 'agents.md') continue;
  const lines = linesOf(file);
  if (lines > AGENT_DOC_LIMIT) {
    const relPath = rel(file);
    add('WARN', 'agent-doc-size', `${relPath} is ${lines} lines (> ${AGENT_DOC_LIMIT}); move long detail to docs/ and link`, relPath);
  }
}

// --- 4. Archive / quarantine directories -----------------------------------
const archiveDirs = new Set();
const archiveWithNote = new Set();
function hasReadme(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).some(
      (entry) => entry.isFile() && /^readme\.md$/i.test(entry.name),
    );
  } catch {
    return false;
  }
}
function registerArchiveDir(full) {
  archiveDirs.add(full);
  // A nested plan/archive dir is already covered when an ancestor archive
  // dir carries the historical README (e.g. docs/archive/README.md covers
  // docs/archive/superpowers/plans/).
  const coveredByAncestor = [...archiveWithNote].some((ancestor) => full.startsWith(ancestor + sep));
  if (coveredByAncestor) return;
  if (hasReadme(full)) {
    archiveWithNote.add(full);
    return;
  }
  add('WARN', 'archive-note', `archive directory has no README.md stating it is historical and how to restore it: ${rel(full)}/`, rel(full));
}
// Android resource directories may not hold a README.md (aapt2 rejects
// non-resource files), so an `_archived/` folder under res/ is exempt from
// the archive-note requirement.
const ANDROID_RES_TYPE_DIR = /^(?:drawable|layout|values|mipmap|raw|xml|anim|animator|color|font|menu|navigation|transition|interpolator)(?:[-.].*)?$/i;
function isAndroidResourceDir(full) {
  const segments = rel(full).split('/');
  const resIndex = segments.indexOf('res');
  return resIndex !== -1 && resIndex + 1 < segments.length && ANDROID_RES_TYPE_DIR.test(segments[resIndex + 1]);
}
// Scan the whole repository, not only docs/: plan/spec folders can sit at the
// root or inside a package (e.g. `specs/`, `VSC-plugin-.../specs/`).
const dirStack = [root];
while (dirStack.length > 0) {
  const dir = dirStack.pop();
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    continue;
  }
  // An empty directory outside scratch / hidden / build trees is usually what
  // a move left behind. Inside a git repository, an empty directory in a
  // git-ignored tree (model caches, build output) is tool-managed local output.
  if (dir !== root && entries.length === 0 && !isGitIgnored(rel(dir))) {
    const relDir = rel(dir) + '/';
    add('INFO', 'empty-dir', `empty directory: ${relDir} (left over after its contents were moved? remove it, or document why it is kept)`, relDir);
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || shouldSkipDir(entry.name)) continue;
    const full = join(dir, entry.name);
    if (isArchiveDirName(entry.name)) {
      const md = walk(full).filter((file) => file.toLowerCase().endsWith('.md'));
      const isQuarantine = QUARANTINE_DIR.test(entry.name);
      if ((isQuarantine || md.some((file) => basename(file).toLowerCase() !== 'readme.md')) && !isAndroidResourceDir(full)) {
        registerArchiveDir(full);
      }
    }
    dirStack.push(full);
  }
}

// --- 4b. Regenerated caches and truncated empty documents ------------------
for (const file of allFiles) {
  const relPath = rel(file);
  if (isInArchive(relPath) || isVendoredPath(relPath)) continue;
  const segments = relPath.split('/');
  const name = segments[segments.length - 1];
  const inCache = segments.includes('__pycache__') || /\.(pyc|pyo)$/i.test(name);
  if (inCache) {
    // A git-ignored cache is normal developer output in a code repository.
    if (isGitIgnored(relPath)) continue;
    add('WARN', 'cache-artifacts', `generated Python cache outside a quarantine/archive dir: ${relPath} (move it to a dated cleanup dir or delete it — it is regenerable)`, relPath);
    continue;
  }
  if (name.startsWith('.') || name.endsWith('.downloading')) continue;
  const ext = extname(name).toLowerCase();
  if (ext !== '' && !EMPTY_DOC_EXT.has(ext)) continue;
  if (segments.some((seg) => TOOL_PROFILE_SEGMENT.test(seg))) continue;
  let size = 0;
  try {
    size = statSync(file).size;
  } catch {
    continue;
  }
  if (size === 0) {
    add('INFO', 'empty-file', `zero-byte document-like file: ${relPath} (likely a truncated download; verify before moving to a quarantine dir)`, relPath);
  }
}

// --- 4c. Cloud-drive sync conflict copies ----------------------------------
// Sync tools leave `_冲突文件_<user>_<ts>` / `*.sync-conflict-*` copies next to
// the original. Byte-identical copies can go to a quarantine dir directly;
// differing copies need a manual comparison.
for (const file of allFiles) {
  const relPath = rel(file);
  if (isInArchive(relPath)) continue;
  const name = basename(file);
  if (!SYNC_CONFLICT.test(name)) continue;
  const original = syncConflictOriginal(name);
  let detail = 'no original name could be derived — compare manually before removing';
  if (original) {
    const origPath = join(dirname(file), original);
    if (!existsSync(origPath)) {
      detail = `original ${original} is not in the same directory — compare manually before removing`;
    } else {
      const same = statSync(origPath).size === statSync(file).size && sha256Of(origPath) === sha256Of(file);
      detail = same
        ? `byte-identical to ${original} (same sha256) — safe to move to a dated quarantine dir`
        : `differs from ${original} — compare both manually before removing`;
    }
  }
  add('WARN', 'sync-conflict', `sync conflict copy: ${relPath} (${detail})`, relPath);
}

// --- 4d. Lock files and backup leftovers -----------------------------------
// Office applications write owner files while a document is open: Word, Excel
// and PowerPoint `~$name.ext`, LibreOffice `.~lock.name#`, Word recovery
// temporaries `~WRL1234.tmp` / `~DF1234.tmp`. They linger after a crash and are
// meaningless once the document is closed — but may be live during an audit, so
// they are reported as INFO. Editor and merge leftovers (`name.bak`, `name.orig`,
// `.swp`, `.wbk`, Emacs `name~`) are a WARN; at the repository root `.bak` and
// `.orig` are already reported by root-artifacts.
const LOCK_FILE = /^~\$|^\.~lock\..*#$|^~(?:WRL|DF)\d+\.tmp$/i;
const BACKUP_FILE = /\.(bak|orig|swp|wbk)$|~$/i;
for (const file of allFiles) {
  const relPath = rel(file);
  if (isInArchive(relPath) || isVendoredPath(relPath)) continue;
  const name = basename(file);
  const isLock = LOCK_FILE.test(name);
  const isRootArtifact = dirname(file) === root && ARTIFACT_FILE.test(name);
  const isBackup = !isLock && !isRootArtifact && BACKUP_FILE.test(name);
  if (!isLock && !isBackup) continue;
  if (relPath.split('/').some((seg) => TOOL_PROFILE_SEGMENT.test(seg))) continue;
  // A git-ignored file is expected developer output.
  if (isGitIgnored(relPath)) continue;
  if (isLock) {
    add('INFO', 'lock-file', `office lock file: ${relPath} (left over after a crash, or the document is open right now — verify it is closed before removing it)`, relPath);
  } else {
    add('WARN', 'backup-file', `backup or editor leftover outside a quarantine dir: ${relPath} (move it to a dated cleanup dir or delete it)`, relPath);
  }
}

// --- 5. Broken relative links in markdown ----------------------------------
const LINK_RE = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
const REF_DEF_RE = /^\s*\[[^\]]+\]:\s*(\S+)/;
const SCHEME_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const BACKTICK_RE = /`([^`\n]+)`/g;
// A backticked token that contains whitespace stands for one path only when it
// ends in a file extension (`…/v2 报告 20261218.docx`) or a folder slash.
const PATH_LIKE_END = /\.[A-Za-z0-9]{1,8}$/;

// Dated snapshot folders (`docs/smoke/2026-09-15-ble-fix-verify/`) hold
// historical records kept byte-for-byte, like dated files.
const isDatedDirPath = (relPath) => relPath
  .split('/')
  .slice(0, -1)
  .some((seg) => /^(?:\d{4}-\d{2}-\d{2}|\d{8})(?:[-_.]|$)/.test(seg));

const markdownFiles = allFiles.filter((file) => {
  const relPath = rel(file);
  if (!file.toLowerCase().endsWith('.md')) return false;
  // Append-only release history: paths describe past releases, not the current layout.
  if (basename(file).toLowerCase() === 'changelog.md') return false;
  if (isDatedFile(file) || isDatedDirPath(relPath)) return false;
  if (isVendoredPath(relPath)) return false;
  // A git-ignored docs tree (vendored checkout, local knowledge base,
  // CCRC material) is not part of the repository; its links are not ours.
  if (isGitIgnored(relPath)) return false;
  for (const archiveDir of archiveDirs) {
    if (file.startsWith(archiveDir + '\\') || file.startsWith(archiveDir + '/')) return false;
  }
  return true;
});

const topDirPrefixes = topDirs.map((name) => `${name}/`);

for (const file of markdownFiles) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  // A historical note often wraps across several blockquote lines
  // (`> ... tools/release-oh-hap.ps1 ...` / `> ... 都不在本仓库里`). Treat
  // the whole blockquote paragraph as the context for the historical check.
  const historicalQuoteLines = new Array(lines.length).fill(false);
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^\s*>/.test(lines[i]) || historicalQuoteLines[i]) continue;
    let j = i;
    while (j < lines.length && /^\s*>/.test(lines[j])) j += 1;
    if (HISTORICAL_LINE.test(lines.slice(i, j).join('\n'))) {
      for (let k = i; k < j; k += 1) historicalQuoteLines[k] = true;
    }
    i = j - 1;
  }
  let inFence = false;
  let inMovedTable = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const isTableRow = /^\s*\|/.test(line);
    if (isTableRow && i + 1 < lines.length && /^\s*\|[\s:|-]+\|?\s*$/.test(lines[i + 1])) {
      inMovedTable = HISTORICAL_LINE.test(line);
    } else if (!isTableRow) {
      inMovedTable = false;
    }
    if (isTableRow && inMovedTable) continue;
    const stripped = line.replace(/`[^`]*`/g, '');
    const targets = [];
    for (const match of stripped.matchAll(LINK_RE)) targets.push(match[1]);
    const ref = stripped.match(REF_DEF_RE);
    if (ref) targets.push(ref[1]);
    for (const raw of targets) {
      if (!raw || raw.startsWith('#') || SCHEME_RE.test(raw)) continue;
      if (raw.includes('<') || raw.includes('>')) continue;
      const pathPart = raw.split('#')[0].split('?')[0];
      if (!pathPart) continue;
      let decoded = pathPart;
      try {
        decoded = decodeURIComponent(pathPart);
      } catch {
        // keep raw
      }
      const linkPath = stripCodeRef(decoded);
      const target = resolve(dirname(file), decoded);
      const targetNoLine = resolve(dirname(file), linkPath);
      if (!existsSync(target) && !existsSync(targetNoLine)) {
        add('WARN', 'broken-link', `broken relative link "${raw}" in ${rel(file)}:${i + 1}`, rel(file));
      }
    }
    // Backticked project-relative path mentions (`04_投稿与选刊/xxx.md`), the
    // way document workspaces usually cite files. Historical move/rename rows
    // are skipped via HISTORICAL_LINE; placeholders are skipped by syntax.
    // Code references (`file.py:324`, `file.py::symbol`) are validated by
    // their file portion; runtime artifacts under git-ignored dirs (caches,
    // scratch dirs) are expected to be absent; negated anti-examples and
    // upstream-repository references are skipped.
    if (HISTORICAL_LINE.test(line) || historicalQuoteLines[i]) continue;
    if (EXTERNAL_LINE.test(line) || citesExternalRepo(line)) continue;
    for (const match of line.matchAll(BACKTICK_RE)) {
      const token = match[1].trim();
      if (!token || /[…*<>{}|]/.test(token)) continue;
      if (token.includes('...')) continue; // elided path (`docs/superpowers/.../x.md`)
      if (PLACEHOLDER_SEGMENT.test(token)) continue; // template path (`...-YYYY-MM-DD.md`)
      // A backslash is a path separator only in a Windows path; next to regex
      // metacharacters it marks a pattern (`01_材料/\d+\.docx`).
      const hasBackslash = token.includes('\\');
      if (hasBackslash && /[+?^$[\]]/.test(token)) continue;
      // Whitespace belongs to a token only as part of a file or folder name
      // (`03_阶段工作报告/v2 报告 20261218.docx`, common in Chinese office
      // documents), and only when the whole token is that one path. Prose
      // around a path — two paths in one token, a command after it
      // (`01_材料/build.sh 打包`) — is not a path.
      if (/\s/.test(token)) {
        const strippedToken = stripCodeRef(token);
        if (!PATH_LIKE_END.test(strippedToken) && !/\/$/.test(strippedToken)) continue;
        const firstSeparator = token.search(/[/\\]/);
        if (topDirPrefixes.some((prefix) => token.indexOf(prefix, firstSeparator + 1) !== -1)) continue;
      }
      const normalized = hasBackslash ? token.replace(/\\/g, '/') : token;
      if (!topDirPrefixes.some((prefix) => normalized.startsWith(prefix))) continue;
      if (!normalized.includes('/')) continue;
      const before = line.slice(Math.max(0, match.index - 32), match.index);
      if (NEGATED_MENTION.test(before)) continue;
      const target = stripCodeRef(normalized);
      const found = [target, normalized].some((candidate) =>
        codeRefVariants(candidate).some((variant) =>
          [dirname(file), ...packageRoots].some((base) => existsSync(resolve(base, variant))),
        ),
      );
      if (found) continue;
      if (isGitIgnored(target)) continue;
      add('WARN', 'inline-path', `backticked path does not exist "${token}" in ${rel(file)}:${i + 1} (fix the path or mark the line as historical)`, rel(file));
    }
  }
}

// --- 6. Very large markdown files ------------------------------------------
for (const file of markdownFiles) {
  if (basename(file).toLowerCase() === 'changelog.md') continue;
  const lines = linesOf(file);
  if (lines > HUGE_MD_LIMIT) {
    const isTracker = /^(todo|roadmap)\.md$/i.test(basename(file));
    const hint = isTracker
      ? 'archive completed sections under docs/archive/ and link them'
      : 'consider splitting';
    add('INFO', 'large-markdown', `${rel(file)} is ${lines} lines (> ${HUGE_MD_LIMIT}); ${hint}`, rel(file));
  }
}

// --- 7. Mixed line endings in markdown -------------------------------------
// A file that holds both CRLF and bare LF churns on every edit. Skip archived
// / historical snapshots: they are kept byte-for-byte.
for (const file of markdownFiles) {
  const relPath = rel(file);
  if (/历史|旧稿|旧版|archive|backup/i.test(relPath)) continue;
  const text = readFileSync(file, 'utf8');
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/\n/g) || []).length - crlf;
  if (crlf > 0 && lf > 0) {
    const eol = gitEolInfo(relPath);
    const eolDetail = eol ? ` (git index: ${eol.index}, worktree: ${eol.worktree})` : '';
    const hint = eol && eol.index === 'i/mixed'
      ? 'the committed blob is mixed too — normalize the whole file to one ending and re-add it'
      : 'normalize to the convention the project declares for this directory';
    add('WARN', 'mixed-line-endings', `${relPath} mixes CRLF (${crlf}) and LF (${lf}) line endings${eolDetail}; ${hint}`, relPath);
  }
}

// --- Report ----------------------------------------------------------------
const warns = findings.filter((finding) => finding.level === 'WARN');
const infos = findings.filter((finding) => finding.level === 'INFO');

console.log(`Documentation structure audit — ${root}`);
if (findings.length === 0) {
  console.log('No findings.');
} else {
  for (const finding of findings) {
    const location = finding.path ? ` (${finding.path})` : '';
    console.log(`  ${finding.level.padEnd(4)} [${finding.check}] ${finding.message}${location}`);
  }
}
console.log(`Summary: ${warns.length} warning(s), ${infos.length} info.`);

if (failOnFindings && warns.length > 0) process.exit(1);
