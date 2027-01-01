#!/usr/bin/env node
// Repository structure audit — read-only.
// Usage: node audit-repo.mjs [repo-root] [--fail] [--config <path>] [--print-config]
// Prints findings and exits 0. With --fail, exits 1 when any WARN is reported.
// With --print-config, prints the effective conventions and exits 0.
//
// Works for code repositories and for document / research workspaces that use
// numbered top-level folders (01_…, 02_…) or date-named folders
// (YYYYMMDD_topic/), dated quarantine folders (_cleanup_YYYYMMDD,
// _archive_YYYY-MM-DD) and a root README as the directory map.
//
// A project may declare its own conventions in `.repo-structure-audit.json`
// next to its code; see scripts/settings.mjs.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';

import { CONFIG_FILE_NAME, createSettings } from './settings.mjs';

const args = process.argv.slice(2);
const failOnFindings = args.includes('--fail');
const printConfig = args.includes('--print-config');
// `--config <path>` names a configuration file explicitly; its value is not
// the audit root. The flag may be given more than once: the files are
// composed in the order given, and the first one wins on a conflict.
const configPaths = [];
const consumed = new Set();
for (let i = 0; i < args.length; i += 1) {
  if (args[i] !== '--config') continue;
  const value = args[i + 1];
  if (!value || value.startsWith('--')) {
    console.error('error: --config needs a path to a configuration file');
    process.exit(2);
  }
  configPaths.push(value);
  consumed.add(i);
  consumed.add(i + 1);
  i += 1;
}
const rootArg = args.find((arg, index) => !arg.startsWith('--') && !consumed.has(index));
const root = resolve(rootArg ?? process.cwd());

if (!existsSync(root) || !statSync(root).isDirectory()) {
  console.error(`error: audit target does not exist or is not a directory: ${root}`);
  process.exit(2);
}

// The conventions the audit uses: the built-in defaults, extended by the
// repository's own declaration.
const { settings, error: settingsError } = createSettings({ root, configPaths });
if (settingsError) {
  console.error(`error: ${settingsError}`);
  process.exit(2);
}

const ARTIFACT_FILE = /\.(vsix|difypkg|tgz|tar\.gz|zip|log|bak|orig)$/i;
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
// A directory that holds removed or superseded material. A name alone is a
// hint, not proof: `spec/`, `plan/` and `old_code/` are ordinary working
// directories in many repositories, so a directory only counts as an archive
// when it is marked as one — by a provenance README, or by an explicitly
// dated quarantine name. The names themselves come from the settings, so a
// project can declare its own.
// Zero-byte document-like files are almost always truncated downloads. Skip
// tool profiles, vendored libs and quarantine folders when reporting them.
const EMPTY_DOC_EXT = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.md', '.txt', '.csv', '.tsv',
  '.epub', '.zip', '.rar', '.7z', '.png', '.jpg', '.jpeg', '.webp', '.gif',
]);
const TOOL_PROFILE_SEGMENT = /(^_pylibs$|^_vendor$|^node_modules$|^site-packages$|^vendor$|^profile$|^.+[_-]profile$)/i;
// Words on a line that mark a historical / moved-path mention rather than a
// current path reference (Chinese and English prose).
const HISTORICAL_LINE = /原位置|原路径|原目录|原引用|原文件|原链接|原地址|现位置|现权威|现位于|原处|移入|移走|已移|移至|迁移|迁至|已迁至|迁为|已迁为|迁出|迁入|搬至|搬入|并入|已并入|合并至|合并入|归档至|改为|改名|更名|改题|定名|终定|曾|历史|已改|快照|之前|此前|原为|原在|旧写法|隔离|删除|移除|已删|已移除|前身|文件不存在|路径不存在|已不存在|不在树里|不在本仓库|不在仓库|未入库|未提交|\b(?:previously|formerly|used to|was moved|were moved|moved from|moved to|renamed|historical|matched|resolved to|would resolve|did not exist|does not exist|never existed|nonexistent|no such file|no longer exists?|no longer present|removed from|has been removed|has been deleted|was deleted|were deleted|deleted in|not in this repo|never committed|instead of)\b/i;
// Placeholder segments in template paths (`docs/report-YYYY-MM-DD.md`,
// `docs/assets/terminology-NNN-<date>.docx`) are not literal paths.
const PLACEHOLDER_SEGMENT = /\b(?:YYYY|YY|MM|DD|NN+|XX+)\b/;
// A backticked path right after a negation is an anti-example
// (「不要写 `evaluation/results/x.md`」), not a current path reference.
// Bare 别 is not enough — it would match 分别 / 特别.
const NEGATED_MENTION = /(?:不要|别(?:写|用|引用|提|加|填|放|出现)|勿|避免|禁止|反例|错误写法|not\s+write)[^\n`]{0,12}$/i;
// Prose about an upstream / external repository (「ported from `src/upstream.py`:」)
// cites another project's paths; they are not expected to exist in this repo.
const EXTERNAL_LINE = /移植自|移植：|移植:|上游(?:仓库|项目|作者)|原仓库|原项目|外部仓库|外部项目/;
// A line citing another repository by name — a backticked `owner/repo` that is
// not rooted at a local top-level folder (`owner/repo`, `org/toolkit`),
// a capitalised bare `Owner/repo`, a github.com URL or `gh api repos/...` — names
// paths in that project, not in this repository.
const EXTERNAL_REPO_URL = /(?:github\.com\/|gh\s+api\s+repos\/)/i;
const OWNER_REPO_TOKEN = /^[A-Za-z0-9][\w.-]*\/[\w.-]+$/;
// Path-like tokens (`cmd/tool.go`) and OS / tech pairing words (`Windows/Linux`,
// `macOS/Unix`) are not `owner/repo` citations.
const NOT_REPO_WORD = /^(?:Windows|Linux|macOS|MacOS|Unix|Android|iOS|Darwin|HTTP|HTTPS|TODO|FIXME|CLI|API|JSON|YAML|PowerShell|Bash|Python|Node)\//;
const BARE_OWNER_REPO = /(?:^|[^\w/.-])([A-Z][\w.-]*\/[\w.-]+)(?=$|[^\w/.-])/g;
// The repository part of a real slug is lower case (`org/cli`,
// `kimi-usage`, `facebook/react`). An ordinary capitalised phrase in prose
// (`Api/Response`, `UI/UX`) is not a repository citation — treating it as one
// would silently skip the whole line.
const REPO_SLUG_PART = /^[a-z0-9][\w.-]*$/;
function citesExternalRepo(line) {
  if (EXTERNAL_REPO_URL.test(line)) return true;
  for (const match of line.matchAll(BACKTICK_RE)) {
    const token = match[1].trim();
    if (!OWNER_REPO_TOKEN.test(token)) continue;
    if (topDirPrefixes.some((prefix) => token.startsWith(prefix))) continue;
    if (NOT_REPO_WORD.test(token)) continue;
    if (/\.[A-Za-z0-9]+$/.test(token.split('/').pop())) continue;
    if (!REPO_SLUG_PART.test(token.split('/')[1])) continue;
    return true;
  }
  for (const match of line.matchAll(BARE_OWNER_REPO)) {
    const token = match[1];
    if (topDirPrefixes.some((prefix) => token.startsWith(prefix))) continue;
    if (NOT_REPO_WORD.test(token)) continue;
    if (!REPO_SLUG_PART.test(token.split('/')[1])) continue;
    return true;
  }
  return false;
}

const findings = [];
function add(level, check, message, path) {
  findings.push({ level, check, message, path });
}

function shouldSkipDir(name, inForce, relDirPath) {
  if (name.startsWith('.')) return true;
  const skipWaived = inForce.isExempt('skipDirs', relDirPath)
    || inForce.isEntryExempt('skipDirs', name, relDirPath);
  if (!skipWaived && inForce.skipDirs.has(name)) return true;
  return inForce.isScratchDir(name, relDirPath);
}

// Walk the tree, registering the configuration file each directory holds.
//
// A configuration governs the directory that holds it and everything below,
// so the settings in force follow the tree. `relPath` is the directory's path
// relative to the audit root ('' for the root itself).
function walk(dir, out = [], dirs = null, relPath = '') {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  const configEntry = entries.find((entry) => entry.isFile() && entry.name === CONFIG_FILE_NAME);
  if (configEntry) settings.registerConfig(relPath, join(dir, configEntry.name));
  const inForce = settings.settingsAt(relPath);
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const childPath = relPath ? `${relPath}/${entry.name}` : entry.name;
      if (!shouldSkipDir(entry.name, inForce, childPath)) {
        if (dirs) dirs.push(full);
        walk(full, out, dirs, childPath);
      }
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

// Resolving the ignore rules one path at a time costs one `git check-ignore`
// process per path — tens of seconds on a repository with a few hundred
// markdown files. Ask git once for every path instead and keep the answer in
// memory: `git check-ignore --stdin` prints the paths that ARE ignored.
const ignoredPaths = new Set();
// Every path git was asked about, so the answer for it is known: either it is
// in `ignoredPaths`, or git said it is not ignored.
const queriedPaths = new Set();
// Paths that were not part of the batch, and the answer git gave for them.
const ignoredPathAnswers = new Map();
let ignoreRulesLoaded = false;
function loadIgnoreRules(paths) {
  if (ignoreRulesLoaded) return;
  ignoreRulesLoaded = true;
  if (!isInGitRepo() || paths.length === 0) return;
  for (const path of paths) queriedPaths.add(path);
  try {
    const stdin = paths.map((path) => `${path}\0`).join('');
    const out = execFileSync('git', ['-C', root, 'check-ignore', '--stdin', '-z', '--no-index'], {
      input: stdin,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    for (const entry of out.split('\0')) {
      if (entry) ignoredPaths.add(entry);
    }
  } catch (error) {
    // git exits 1 when nothing is ignored; the output is still valid.
    const out = error.stdout ?? '';
    for (const entry of String(out).split('\0')) {
      if (entry) ignoredPaths.add(entry);
    }
  }
}

// Is a path covered by an ignore rule? A path that was not in the batch —
// one that does not exist on disk, or one mentioned in a document — still has
// an answer: git evaluates the rules against the name, not the file.
function checkIgnorePath(relPath) {
  if (!isInGitRepo()) return false;
  if (ignoredPathAnswers.has(relPath)) return ignoredPathAnswers.get(relPath);
  let ignored = false;
  try {
    execFileSync('git', ['-C', root, 'check-ignore', '-q', '--no-index', '--', relPath], { stdio: 'ignore' });
    ignored = true;
  } catch {
    ignored = false;
  }
  ignoredPathAnswers.set(relPath, ignored);
  return ignored;
}

function isGitIgnored(relPath) {
  if (!isInGitRepo()) return false;
  if (ignoredPaths.has(relPath)) return true;
  // A path inside an ignored directory is ignored as well: git reports the
  // directory, not every file below it.
  const segments = relPath.split('/');
  for (let i = 1; i < segments.length; i += 1) {
    if (ignoredPaths.has(segments.slice(0, i).join('/'))) return true;
  }
  // Git already answered for this path in the batch: it is not ignored.
  if (queriedPaths.has(relPath)) return false;
  // The path was not part of the batch, so ask git about it directly. This
  // happens only for paths that do not exist on disk, which the batch could
  // not include.
  return checkIgnorePath(relPath);
}

// Count the lines of a file. A trailing newline does not start a new line, so
// the split must not count the empty string after it — otherwise a file with
// exactly 800 lines reports 801 and trips the limit one line early.
function linesOf(file) {
  const text = readFileSync(file, 'utf8');
  if (text === '') return 0;
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.length;
}

function rel(file) {
  return relative(root, file).split('\\').join('/');
}

// A path lies inside a confirmed archive when one of its parent directories
// is one. Only confirmed archives count: an ordinary `spec/` directory is an
// ordinary directory until it is marked as historical.
function isInArchive(relPath) {
  const segments = relPath.split('/');
  for (let i = 1; i < segments.length; i += 1) {
    if (archiveRelPaths.has(segments.slice(0, i).join('/'))) return true;
  }
  return false;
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
// `WidgetController` / `WidgetController.refresh` are
// class / member mentions in prose; they resolve to the matching source file.
const CODE_SYMBOL_EXTS = ['.kt', '.java', '.py', '.ts', '.tsx', '.js', '.jsx', '.go', '.rs', '.cs', '.cpp', '.h'];
// Extensions that name a document rather than a member. A path ending in one
// of these is that file, exactly — `docs/notes.md` is not `docs/notes.py`.
// Any other suffix is a member name (`src/util.parse`, `service.get`), and
// the path before it names the file.
const DOCUMENT_EXTS = new Set([
  '.md', '.markdown', '.mdx', '.txt', '.rst', '.adoc', '.pdf', '.doc', '.docx',
  '.xls', '.xlsx', '.ppt', '.pptx', '.csv', '.tsv', '.json', '.yaml', '.yml',
  '.toml', '.xml', '.html', '.htm', '.css', '.scss', '.png', '.jpg', '.jpeg',
  '.gif', '.svg', '.webp', '.zip', '.tar', '.gz', '.lock', '.env', '.ini',
  '.cfg', '.conf', '.sql', '.sh', '.ps1', '.bat', '.cmd',
]);
function codeRefVariants(candidate) {
  const variants = [candidate];
  // A name without an extension (`ui/WidgetController`) may be a
  // class mentioned in prose: try every source extension.
  if (!/\.[A-Za-z0-9]{1,8}$/.test(candidate)) {
    for (const ext of CODE_SYMBOL_EXTS) variants.push(`${candidate}${ext}`);
    return variants;
  }
  const extension = candidate.slice(candidate.lastIndexOf('.'));
  const lowerExtension = extension.toLowerCase();
  // A name ending in a source or document extension names that file and
  // nothing else: `docs/notes.md` is not `docs/notes.py`, and `deploy.ts`
  // is not `deploy.js`.
  if (CODE_SYMBOL_EXTS.includes(lowerExtension) || DOCUMENT_EXTS.has(lowerExtension)) {
    return variants;
  }
  // Any other suffix is a member name (`ui/WidgetController.refresh`,
  // `src/util.parse`): the path before it names the file, so try every
  // source extension.
  const stem = candidate.replace(/\.[A-Za-z0-9]{1,8}$/, '');
  variants.push(stem);
  for (const ext of CODE_SYMBOL_EXTS) variants.push(`${stem}${ext}`);
  return variants;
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

// The audit needs two views of the tree: every file (for the file checks) and
// every directory (for the empty-directory and archive checks). One walk
// collects both.
const allDirs = [];
const allFiles = walk(root, [], allDirs);
// A configuration file inside the tree that cannot be used is reported with
// its own path, before any check runs: the user needs to know which file to
// fix.
if (settings.configErrors.length > 0) {
  const sections = settings.configErrors.map(({ path, problems }) => (
    `invalid configuration in ${path}:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`
  ));
  console.error(`error: ${sections.join('\n')}`);
  process.exit(2);
}
if (printConfig) {
  const root = settings.rootSettings;
  console.log(JSON.stringify({
    configPaths: settings.configPaths,
    scratchDirs: root.declared.scratchDirs ?? [],
    archiveDirs: root.declared.archiveDirs ?? [],
    quarantineDirs: root.declared.quarantineDirs ?? [],
    devDirs: root.declared.devDirs ?? [],
    skipDirs: root.declared.skipDirs ?? [],
    outputDirs: root.declared.outputDirs ?? [],
    agentDocs: root.declared.agentDocs ?? [],
    rootDocs: root.declared.rootDocs ?? [],
    ignoreFiles: root.declared.ignoreFiles ?? [],
    packageMarkers: root.declared.packageMarkers ?? [],
    documentExtensions: root.declared.documentExtensions ?? [],
    except: root.declared.except ?? {},
    agentDocLimit: root.agentDocLimit,
    markdownLineLimit: root.markdownLineLimit,
    rootClutterThreshold: root.rootClutterThreshold,
  }, null, 2));
  process.exit(0);
}
// The directory walk skips hidden directories, but the agent instruction
// files inside them are read by coding agents — include them explicitly so
// size, link and stale-path checks cover them too. A file the walk already
// found is not added twice.
const seenFiles = new Set(allFiles);
for (const relPath of settings.rootSettings.hiddenAgentDocs) {
  const full = join(root, relPath);
  if (existsSync(full) && statSync(full).isFile() && !seenFiles.has(full)) {
    seenFiles.add(full);
    allFiles.push(full);
  }
}
const rootEntries = readdirSync(root, { withFileTypes: true });
const NON_PROJECT_DIR = /^(__pycache__|__MACOSX)$/i;
const topDirs = rootEntries
  .filter((entry) => entry.isDirectory()
    && !shouldSkipDir(entry.name, settings.rootSettings, entry.name)
    && !NON_PROJECT_DIR.test(entry.name))
  .map((entry) => entry.name);

// Resolve every ignore question in a single `git check-ignore` call. The
// paths are the ones the audit will ask about: every file and directory it
// found, relative to the audit root.
loadIgnoreRules([
  ...allFiles.map(rel),
  ...allDirs.map(rel),
  ...rootEntries.filter((entry) => entry.isDirectory()).map((entry) => entry.name),
]);
const rootIndexText = settings.rootSettings.rootIndexNames
  .map((name) => join(root, name))
  .filter((file) => existsSync(file))
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');
const rootReadmePath = join(root, 'README.md');
const rootReadmeText = existsSync(rootReadmePath) ? readFileSync(rootReadmePath, 'utf8') : '';

// Does the index text mention this name as a whole path segment?
//
// A plain substring search is too loose: a README that mentions "the HTML
// template engine" would register a `temp/` directory, and one that mentions
// "the application layer" would register `app/`. A registered name must
// stand on its own — not glued to a longer word, and not nested inside
// another path (mentioning `src/app/x` does not register a top-level `app/`).
function mentionsPath(text, name) {
  if (!text || !name) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // The name must not continue a word, and must not be preceded by a path
  // separator (which would make it a nested directory, not the top-level one).
  const before = '(?<![\\w/\\\\-])';
  // ...and it must not be followed by another word character — that is what
  // separates a real mention from a substring of a longer word. A CJK
  // character after the name is fine (Chinese prose runs straight on: a
  // directory named `01_材料` is mentioned in `01_材料说明`), so CJK counts
  // as a word only before the name, not after it.
  const after = '(?![\\w-])';
  return new RegExp(`${before}${escaped}${after}`).test(text);
}

// Package roots are directories that own their own manifest. In a monorepo,
// docs often cite paths relative to a package root (e.g. `scripts/package.py`
// under packages/plugin/) rather than to the repository root.
const packageRoots = new Set([root]);
function collectPackageRoots(dir, relPath = '') {
  const inForce = settings.settingsAt(relPath);
  if (dir !== root && [...inForce.packageMarkerNames].some((marker) => existsSync(join(dir, marker)))) {
    packageRoots.add(dir);
  }
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const childPath = relPath ? `${relPath}/${entry.name}` : entry.name;
    if (!entry.isDirectory() || shouldSkipDir(entry.name, inForce, childPath)) continue;
    collectPackageRoots(join(dir, entry.name), childPath);
  }
}
collectPackageRoots(root);

// --- 1. Root build artifacts and scratch directories -----------------------
for (const entry of rootEntries) {
  const relPath = entry.name;
  if (entry.isFile() && ARTIFACT_FILE.test(entry.name)) {
    add('WARN', 'root-artifacts', `build artifact at repo root: ${relPath} (move to a git-ignored scratch dir or delete)`, relPath);
  }
  if (entry.isDirectory() && settings.rootSettings.isScratchDir(entry.name, entry.name)) {
    if (isGitIgnored(relPath)) {
      add('INFO', 'scratch-dir', `scratch directory at repo root (git-ignored): ${relPath}/`, relPath);
    } else if (!isInGitRepo() && mentionsPath(rootIndexText, entry.name)) {
      add('INFO', 'scratch-dir', `scratch directory at repo root (registered in README.md / CLAUDE.md): ${relPath}/`, relPath);
    } else if (!isInGitRepo()) {
      add('WARN', 'scratch-dir', `scratch directory at repo root is not registered: ${relPath}/ (non-git workspace: register it in README.md / CLAUDE.md, or move it into a dated quarantine dir)`, relPath);
    } else {
      add('WARN', 'scratch-dir', `scratch directory at repo root is not git-ignored: ${relPath}/`, relPath);
    }
  }
  if (entry.isFile() && entry.name.toLowerCase().endsWith('.md') && !settings.rootSettings.rootDocNames.has(entry.name.toLowerCase())) {
    // A root-level rulebook / guide that the root README or CLAUDE.md itself
    // names (e.g. CONVENTIONS.md) is intentional: allow it as registered.
    if (mentionsPath(rootIndexText, entry.name)) {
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
// Every top-level folder of a document workspace belongs in the directory map.
// The map may live in README.md or in any agent instruction file (CLAUDE.md,
// AGENTS.md, GEMINI.md, …), so the whole index text is consulted.
function reportUnregisteredDirs() {
  for (const name of topDirs) {
    if (!mentionsPath(rootIndexText, name)) {
      add('WARN', 'unregistered-dir', `top-level directory is not mentioned in the directory map (README.md / CLAUDE.md): ${name}/ (add it to the map)`, `${name}/`);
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
    add('WARN', 'numbered-dir-gap', `numbered top-level directories are not contiguous; missing: ${missing.join(', ')} (register or renumber, then update the directory map)`, '.');
  }
  if (rootIndexText.trim()) reportUnregisteredDirs();
}

// A non-numbered document workspace — no git, top-level folders named by date or
// topic, office / PDF documents inside — is navigated through its root README in
// the same way. Once the map names a top-level folder it works as the
// directory map, and every top-level folder has to be in it. A non-git code
// snapshot (no office documents) is not a document workspace and stays quiet.
const OFFICE_DOC_EXT = /\.(docx?|xlsx?|pptx?|pdf|wps)$/i;
const hasOfficeDocs = allFiles.some((file) => OFFICE_DOC_EXT.test(basename(file)));
if (!isInGitRepo() && numberedDirs.length < 2 && rootIndexText.trim() && hasOfficeDocs) {
  if (topDirs.some((name) => mentionsPath(rootIndexText, name))) reportUnregisteredDirs();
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
// Only documents count: source files and build config are not "loose
// documents" and grouping them into stage folders makes no sense.
if (!isInGitRepo()) {
  // The directory map itself (README.md, CLAUDE.md, …) is not a loose document.
  const rootIndexBasenames = new Set(settings.rootSettings.rootIndexNames.map((name) => basename(name).toLowerCase()));
  const loose = rootEntries.filter(
    (entry) => entry.isFile()
      && !entry.name.startsWith('.')
      && !rootIndexBasenames.has(entry.name.toLowerCase())
      && settings.rootSettings.documentExtensions.has(extname(entry.name).toLowerCase()),
  ).length;
  if (settings.rootSettings.rootClutterThreshold > 0 && loose >= settings.rootSettings.rootClutterThreshold) {
    add('INFO', 'root-clutter', `${loose} loose documents at the root of a non-git document workspace; consider grouping them into stage folders (see the structure optimization pass)`, '.');
  }
}

// --- 1b. VS Code extension packaging exclusions (.vscodeignore) -------------
// In an extension repo a tool/scratch directory at the top level ships in the
// VSIX unless .vscodeignore excludes it, and the packer's forbidden-path list
// must agree. Flag any well-known developer directory that is neither.
function checkIgnoreFile(ignorePath) {
  const pkgDir = dirname(ignorePath);
  const ignoreName = basename(ignorePath);
  // A package's own conventions govern the directories it ships, and a
  // package exempted from the dev-dir convention ships none of them.
  const relPkg = rel(pkgDir);
  const inForce = settings.settingsAt(relPkg);
  const devDirNames = inForce.isExempt('devDirs', relPkg)
    ? []
    : inForce.devDirs.filter((dirName) => !inForce.isEntryExempt('devDirs', dirName, relPkg));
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
  for (const dirName of devDirNames) {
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
  const inForce = settings.settingsAt(rel(dirname(file)));
  if (inForce.ignoreFileNames.has(basename(file))) checkIgnoreFile(file);
}
// A package directory that holds developer directories but no ignore file at
// all ships every one of them. The packer needs the ignore file to exist
// before it can exclude anything.
const ignoreFileDirs = new Set(
  allFiles
    .filter((file) => settings.settingsAt(rel(dirname(file))).ignoreFileNames.has(basename(file)))
    .map((file) => dirname(file)),
);
// A package that actually ships as an extension or a plugin: a VS Code
// extension declares `engines.vscode`, a Dify plugin declares `kind: plugin`.
// An ordinary library package is not packaged this way and needs no ignore
// file.
function isShippablePackage(pkgDir) {
  const vscodeManifest = join(pkgDir, 'package.json');
  if (existsSync(vscodeManifest)) {
    try {
      const manifest = JSON.parse(readFileSync(vscodeManifest, 'utf8'));
      if (manifest.engines?.vscode) return true;
    } catch {
      // Not a JSON manifest — fall through.
    }
  }
  const difyManifest = join(pkgDir, 'manifest.yaml');
  if (existsSync(difyManifest)) {
    try {
      const manifest = readFileSync(difyManifest, 'utf8');
      // A Dify plugin declares `type: plugin` at the top level.
      if (/^type:\s*plugin\s*$/m.test(manifest)) return true;
    } catch {
      // Unreadable manifest — fall through.
    }
  }
  return false;
}
for (const pkgDir of packageRoots) {
  if (ignoreFileDirs.has(pkgDir)) continue;
  if (!isShippablePackage(pkgDir)) continue;
  const pkgInForce = settings.settingsAt(rel(pkgDir));
  const devDirNames = pkgInForce.isExempt('devDirs', rel(pkgDir))
    ? []
    : pkgInForce.devDirs.filter((dirName) => !pkgInForce.isEntryExempt('devDirs', dirName, rel(pkgDir)));
  const leaked = devDirNames.filter((dirName) => {
    const full = join(pkgDir, dirName);
    try {
      return existsSync(full) && statSync(full).isDirectory();
    } catch {
      return false;
    }
  });
  if (leaked.length === 0) continue;
  const relPkg = rel(pkgDir);
  const relPkgLabel = relPkg === '' ? '.' : `${relPkg}/`;
  add(
    'WARN',
    'packaging-exclusion',
    `package directory ${relPkgLabel} has no .vscodeignore or .difyignore file, so ${leaked.map((name) => `${name}/`).join(', ')} would ship in the package (add an ignore file and exclude them)`,
    relPkgLabel,
  );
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
// Any agent instruction file in the repository (root, a harness directory, or
// a package subdirectory), whatever the harness calls it.
for (const file of allFiles) {
  const name = basename(file).toLowerCase();
  const inForce = settings.settingsAt(rel(dirname(file)));
  if (!inForce.agentDocNames.has(name)) continue;
  const lines = linesOf(file);
  if (inForce.agentDocLimit > 0 && lines > inForce.agentDocLimit) {
    const relPath = rel(file);
    add('WARN', 'agent-doc-size', `${relPath} is ${lines} lines (> ${inForce.agentDocLimit}); move long detail to a notes file and link`, relPath);
  }
}

// --- 4. Archive / quarantine directories -----------------------------------
// An archive directory holds removed or superseded material. A name alone does
// not prove it: `spec/`, `plans/` and `old_code/` are ordinary working
// directories in many repositories. A directory counts as historical when its
// name says so (`_cleanup_20261231/`, `docs/archive/`, `历史版本/`) or when the
// material inside it is dated or marked old. A historical directory must
// carry a README that states its provenance and how to restore it; that
// README is what marks it as an archive and exempts it from the other checks.
const HISTORICAL_NAME = /(?:待清理|归档|历史|旧稿|旧版|archive|archived|historical|superseded|quarantine)/i;
// A provenance README states that the directory is historical: it names the
// history, the restore procedure or the retention date.
const PROVENANCE_MARKER = /histor|archive|archiv|归档|历史|旧稿|deprecated|legacy|obsolete|backup|superseded|quarantine|cleanup|no longer|do not edit|restore|provenance|retention|最早删除|保留期/i;
// File names that mark the material inside a directory as superseded.
const OLD_FILE_NAME = /(?:^|[._-])(?:old|draft|deprecated|obsolete|superseded)(?:[._-]|$)/i;
// Confirmed archives: absolute paths of directories that are exempt from the
// link, cache and empty-file checks.
const archiveDirs = new Set();
const archiveWithNote = new Set();
const archiveRelPaths = new Set();
function hasReadme(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).some(
      (entry) => entry.isFile() && /^readme\.md$/i.test(entry.name),
    );
  } catch {
    return false;
  }
}
// A README that documents provenance marks the directory as an archive.
function hasProvenanceReadme(dir) {
  try {
    const readme = readdirSync(dir, { withFileTypes: true })
      .find((entry) => entry.isFile() && /^readme\.md$/i.test(entry.name));
    if (!readme) return false;
    return PROVENANCE_MARKER.test(readFileSync(join(dir, readme.name), 'utf8'));
  } catch {
    return false;
  }
}
function registerArchiveDir(full, isQuarantine) {
  // A nested plan/archive dir is already covered when an ancestor archive
  // dir carries the historical README (e.g. docs/archive/README.md covers
  // docs/archive/plans/).
  const coveredByAncestor = [...archiveWithNote].some((ancestor) => full.startsWith(ancestor + sep));
  if (coveredByAncestor) {
    archiveDirs.add(full);
    archiveRelPaths.add(rel(full));
    return;
  }
  // A README is what marks the directory as historical, so any README in a
  // directory that already looks like an archive does the job. Requiring it
  // to contain a particular word ("provenance", "restore", …) would exempt
  // only the archives whose author happened to use that wording.
  if (hasReadme(full)) {
    archiveWithNote.add(full);
    archiveDirs.add(full);
    archiveRelPaths.add(rel(full));
    return;
  }
  if (isQuarantine) {
    // Quarantine dirs are exempt from the other checks even while their
    // README is missing — the warning below is what asks for it.
    archiveDirs.add(full);
    archiveRelPaths.add(rel(full));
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
// A candidate directory holds historical material when its name says so, or
// when the files inside it are marked as superseded. A dated file alone is
// not evidence: a `plans/` directory of current, dated plans is a working
// directory, not an archive.
//
// The conventions in force for the directory's *parent* decide whether the
// directory itself is an archive: a directory's own configuration governs its
// contents, not its own name.
function holdsHistoricalMaterial(full, name, inForce, relDirPath) {
  if (inForce.isQuarantineDir(name, relDirPath)) return true;
  if (HISTORICAL_NAME.test(name)) return true;
  const files = walk(full);
  return files.some((file) => OLD_FILE_NAME.test(basename(file)));
}
// Scan the whole repository, not only docs/: plan/spec folders can sit at the
// root or inside a package (e.g. `specs/`, `packages/plugin/specs/`). The
// directories are processed shallowest-first so that an ancestor is always
// classified before its children.
allDirs.sort((a, b) => a.length - b.length);
for (const dir of [root, ...allDirs]) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    continue;
  }
  // An empty directory outside scratch / hidden / build trees is usually what
  // a move left behind. Inside a git repository, an empty directory in a
  // git-ignored tree (model caches, build output) is tool-managed local output.
  // A confirmed archive or a vendored tree is left alone as well.
  const relDir = rel(dir);
  if (dir !== root && entries.length === 0 && !isGitIgnored(relDir)
      && !isVendoredPath(relDir) && !isInArchive(relDir)) {
    const relDirWithSlash = relDir + '/';
    add('INFO', 'empty-dir', `empty directory: ${relDirWithSlash} (left over after its contents were moved? remove it, or document why it is kept)`, relDirWithSlash);
  }
  const inForce = settings.settingsAt(relDir);
  for (const entry of entries) {
    const childPath = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (!entry.isDirectory() || shouldSkipDir(entry.name, inForce, childPath)) continue;
    const full = join(dir, entry.name);
    const isQuarantine = inForce.isQuarantineDir(entry.name, childPath);
    if ((isQuarantine || inForce.isArchiveDir(entry.name, childPath))
        && holdsHistoricalMaterial(full, entry.name, inForce, childPath)
        && !isAndroidResourceDir(full)) {
      registerArchiveDir(full, isQuarantine);
    }
  }
}

// --- 4a. Hard-coded paths in scripts and quarantine READMEs ----------------
// A reorganization invalidates the paths that scripts and restore commands
// hard-code, and the markdown audit alone never sees them.
//
// A literal is reported only when the evidence is strong:
//   - it is a quoted, project-relative path with at least one directory
//     component, starting at a top-level folder of the project;
//   - it resolves neither from the repository root nor from the script's own
//     directory;
//   - and a file of that name now lives somewhere else in the project.
//
// A quoted path that simply does not exist is NOT reported — it may be an
// output the script creates — unless it points into a quarantine directory,
// where the restore instructions must be exact.
const SCRIPT_FILE_EXT = /\.(?:sh|bash|zsh|ps1|bat|cmd|py|rb|mjs|cjs|js|ts|mts|cts)$/i;
// Only quoted literals count. A bare token is far too noisy: shell and
// Python fragments ("id\", "no\") look like paths and are not.
const QUOTED_LITERAL = /"([^"\n]{4,300})"|'([^'\n]{4,300})'/g;
function looksLikePathLiteral(value) {
  if (!value || value.includes('*') || value.includes('?')) return false;
  if (value.includes('...')) return false; // an elided path (`docs/.../x.md`)
  if (/\$|%|\{|\}|<|>|\||&|\\/.test(value)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return false; // a URL
  if (!value.includes('/')) return false;
  // Must name something with a file extension, so that ordinary prose in
  // quotes is not mistaken for a path.
  return /\.[A-Za-z0-9]{1,8}$/.test(value);
}
// A literal that names a file the project is expected to have: it is
// project-relative, has a directory component, and is a bare path — not
// prose that happens to end in a file name ("Source: app/…/strings.xml").
function isProjectPathLiteral(value, inForce) {
  const normalized = value.replace(/^\.\//, '');
  if (normalized.startsWith('/')) return false; // absolute path outside the project
  const segments = normalized.split('/');
  if (segments.length < 2) return false; // no directory component
  // A path that climbs out of the project names a file this repository does
  // not own.
  if (segments.includes('..')) return false;
  if (inForce.outputDirs.has(segments[0])) return false; // an output the script creates
  // The literal must be the path and nothing else: no spaces, no prose
  // around it.
  if (/\s/.test(normalized)) return false;
  return true;
}
// Where each file name lives, so a stale reference can name the new location.
const filesByName = new Map();
for (const file of allFiles) {
  const name = basename(file).toLowerCase();
  if (!filesByName.has(name)) filesByName.set(name, []);
  filesByName.get(name).push(rel(file));
}
// The destination of a copy or move is written by the command, not read from
// it: `cp "a.md" "b.md"` creates `b.md`, so a missing `b.md` is not a stale
// reference. A command that writes to a path that does not exist is
// expected; only the paths it reads from can be stale.
const WRITE_COMMAND = /^\s*(?:cp|mv|move|copy|install|rsync|scp|ln|rename)\b/i;
function reportStalePaths(file, defaultCheck) {
  const relPath = rel(file);
  // The script's own directory decides what counts as an output path.
  const inForce = settings.settingsAt(rel(dirname(file)));
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const literals = [];
    for (const match of line.matchAll(QUOTED_LITERAL)) {
      literals.push((match[1] ?? match[2] ?? '').trim());
    }
    // The last literal on a copy/move line is its destination.
    const destination = WRITE_COMMAND.test(line) && literals.length > 1
      ? literals[literals.length - 1]
      : null;
    for (const value of literals) {
      if (value === destination) continue;
      if (!looksLikePathLiteral(value) || !isProjectPathLiteral(value, inForce)) continue;
      const normalized = value.replace(/^\.\//, '');
      // The path may be relative to the repository root, to the file's own
      // directory, or to a package root (a monorepo package refers to its own
      // `scripts/…`).
      const candidates = [join(root, normalized), join(dirname(file), normalized)];
      for (const packageRoot of packageRoots) candidates.push(join(packageRoot, normalized));
      if (candidates.some((candidate) => existsSync(candidate))) continue;
      // A path into a quarantine directory must resolve: the restore commands
      // in the quarantine README depend on it.
      const inQuarantine = [...archiveRelPaths].some((archive) => normalized === archive || normalized.startsWith(`${archive}/`));
      if (inQuarantine) {
        add('WARN', 'stale-quarantine-path', `path inside a quarantine directory does not exist "${value}" in ${relPath} (the restore instructions are stale)`, relPath);
        continue;
      }
      // The file moved: a file of that name now lives elsewhere in the project.
      // The match must be trustworthy, so the literal's own directory must
      // still exist — a reference to `docs/x.md` is stale when `docs/` is still
      // there but `x.md` moved; a reference to a path under a directory that
      // no longer exists is a different problem (a renamed tree), which this
      // check does not claim to detect.
      const name = basename(normalized).toLowerCase();
      const literalDir = normalized.split('/').slice(0, -1).join('/');
      const dirStillExists = existsSync(join(root, literalDir))
        || [...packageRoots].some((packageRoot) => existsSync(join(packageRoot, literalDir)));
      const moved = (filesByName.get(name) ?? [])
        .filter((other) => other !== relPath && !isVendoredPath(other) && !isInArchive(other));
      if (moved.length > 0 && dirStillExists) {
        add('WARN', defaultCheck, `hard-coded path does not exist "${value}" in ${relPath} — a file of that name now lives at ${moved.join(', ')} (update the path)`, relPath);
      }
    }
  }
}
for (const file of allFiles) {
  const relPath = rel(file);
  if (isInArchive(relPath) || isVendoredPath(relPath)) continue;
  if (!SCRIPT_FILE_EXT.test(basename(file))) continue;
  reportStalePaths(file, 'stale-script-path');
}
// A quarantine README documents how to restore the removed material: the
// paths it names must still exist, or the restore instructions are broken.
for (const archiveDir of archiveDirs) {
  const readme = join(archiveDir, 'README.md');
  if (!existsSync(readme)) continue;
  reportStalePaths(readme, 'stale-quarantine-path');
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
// A link target may be bare (`docs/x.md`), wrapped in angle brackets
// (`<docs/my file.md>`) or contain spaces (`[x](my file.md)`). The optional
// title after the target is not part of the path.
const LINK_RE = /!?\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]+(?:\s[^)\s]+)*?)\s*(?:["'][^"']*["'])?\)/g;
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
  // local knowledge base) is not part of the repository; its links are not ours.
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
  // (`> ... tools/release.ps1 ...` / `> ... not in this repo`). Treat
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
      if (!raw || raw.startsWith('#')) continue;
      // Angle brackets delimit a target that contains spaces. Strip them
      // first: `<https://example.com>` is a URL, not a relative path.
      let targetText = raw.trim();
      if (targetText.startsWith('<') && targetText.endsWith('>')) {
        targetText = targetText.slice(1, -1).trim();
      }
      if (!targetText || targetText.includes('<') || targetText.includes('>')) continue;
      if (SCHEME_RE.test(targetText)) continue;
      const pathPart = targetText.split('#')[0].split('?')[0];
      if (!pathPart) continue;
      let decoded = pathPart;
      try {
        decoded = decodeURIComponent(pathPart);
      } catch {
        // keep raw
      }
      const linkPath = stripCodeRef(decoded);
      // A target that starts with `/` is rooted at the repository, not at the
      // filesystem root.
      const base = decoded.startsWith('/') ? root : dirname(file);
      const relativeTarget = decoded.startsWith('/') ? decoded.replace(/^\/+/, '') : decoded;
      const target = resolve(base, relativeTarget);
      const targetNoLine = resolve(base, linkPath.startsWith('/') ? linkPath.replace(/^\/+/, '') : linkPath);
      if (!existsSync(target) && !existsSync(targetNoLine)) {
        add('WARN', 'broken-link', `broken relative link "${raw}" in ${rel(file)}:${i + 1}`, rel(file));
      }
    }
    // Backticked project-relative path mentions (`04_publications/x.md`), the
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
      // (`03_reports/v2 report 20261218.docx`, common in office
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
  const inForce = settings.settingsAt(rel(dirname(file)));
  if (inForce.markdownLineLimit > 0 && lines > inForce.markdownLineLimit) {
    const isTracker = /^(todo|roadmap)\.md$/i.test(basename(file));
    const hint = isTracker
      ? 'archive completed sections under docs/archive/ and link them'
      : 'consider splitting';
    add('INFO', 'large-markdown', `${rel(file)} is ${lines} lines (> ${inForce.markdownLineLimit}); ${hint}`, rel(file));
  }
}

// --- 7. Mixed line endings in markdown -------------------------------------
// A file that holds both CRLF and bare LF churns on every edit. Skip archived
// / historical snapshots: they are kept byte-for-byte.
for (const file of markdownFiles) {
  const relPath = rel(file);
  // Only a confirmed archive is skipped. A current file that merely has
  // "backup" in its name is still a current file.
  if (isInArchive(relPath)) continue;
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
