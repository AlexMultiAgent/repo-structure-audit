#!/usr/bin/env node
// Repository structure audit — read-only.
// Usage: node audit-repo.mjs [repo-root] [--fail]
// Prints findings and exits 0. With --fail, exits 1 when any WARN is reported.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

const args = process.argv.slice(2);
const failOnFindings = args.includes('--fail');
const rootArg = args.find((arg) => !arg.startsWith('--'));
const root = resolve(rootArg ?? process.cwd());

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', 'out', '.vscode-test', 'build']);
const ARTIFACT_FILE = /\.(vsix|tgz|tar\.gz|zip|log|bak|orig)$/i;
const SCRATCH_DIR = /^tmp(?:[-.]|$)/;
const DATED_PREFIX = /^\d{4}-\d{2}-\d{2}/;
const DATED_SUFFIX = /-\d{4}-\d{2}(?:-\d{2})?$/;
const isDatedFile = (file) => {
  const stem = basename(file).replace(/\.md$/i, '');
  return DATED_PREFIX.test(stem) || DATED_SUFFIX.test(stem);
};
// Third-party / evidence snapshot trees: links inside upstream excerpts are
// archival and not this repo's to fix.
const VENDORED_SEGMENT = /^(vendor|vendored|third[-_]?party|thirdparty|license-evidence|evidence|snapshots?)$/i;
const isVendoredPath = (relPath) => relPath.split('/').some((seg) => VENDORED_SEGMENT.test(seg));
const ARCHIVE_DIR_NAMES = new Set(['plan', 'plans', 'spec', 'specs', 'archive', 'archives', 'historical']);
// Conventional root-level markdown that does not need to move under docs/.
// CLAUDE.local.md is the personal, usually git-ignored companion to CLAUDE.md;
// NOTICE / PRIVACY / THIRD-PARTY-NOTICES are standard legal/provenance files
// that packaging and marketplace conventions expect at the package root.
const ROOT_DOC_ALLOW = new Set([
  'readme.md', 'claude.md', 'claude.local.md', 'agents.md', 'gemini.md', 'contributing.md',
  'changelog.md', 'license.md', 'security.md', 'privacy.md', 'notice.md',
  'third-party-notices.md', 'code_of_conduct.md',
  'architecture.md', 'todo.md', 'roadmap.md',
]);
const AGENT_DOC_LIMIT = 800; // lines
const HUGE_MD_LIMIT = 1000; // lines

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

function isGitIgnored(relPath) {
  try {
    execFileSync('git', ['-C', root, 'check-ignore', '-q', relPath], { stdio: 'ignore' });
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

const allFiles = walk(root);

// --- 1. Root build artifacts and scratch directories -----------------------
for (const entry of readdirSync(root, { withFileTypes: true })) {
  const relPath = entry.name;
  if (entry.isFile() && ARTIFACT_FILE.test(entry.name)) {
    add('WARN', 'root-artifacts', `build artifact at repo root: ${relPath} (move to a git-ignored scratch dir or delete)`, relPath);
  }
  if (entry.isDirectory() && SCRATCH_DIR.test(entry.name)) {
    if (isGitIgnored(relPath)) {
      add('INFO', 'scratch-dir', `scratch directory at repo root (git-ignored): ${relPath}/`, relPath);
    } else {
      add('WARN', 'scratch-dir', `scratch directory at repo root is not git-ignored: ${relPath}/`, relPath);
    }
  }
  if (entry.isFile() && entry.name.toLowerCase().endsWith('.md') && !ROOT_DOC_ALLOW.has(entry.name.toLowerCase())) {
    add('WARN', 'root-docs', `non-standard document at repo root: ${relPath} (move under docs/ — dated research/plans to docs/research/ — and link from the docs index)`, relPath);
  }
}

// --- 1b. VS Code extension packaging exclusions (.vscodeignore) -------------
// In an extension repo a tool/scratch directory at the top level ships in the
// VSIX unless .vscodeignore excludes it, and the packer's forbidden-path list
// must agree. Flag any well-known developer directory that is neither.
const DEV_DIRS = ['.claude', '.superpowers', '.playwright-cli', '.remember', '.vscode-test', 'tmp'];
const IGNORE_FILES = new Set(['.vscodeignore', '.difyignore']);
function checkIgnoreFile(ignorePath) {
  const pkgDir = dirname(ignorePath);
  const ignoreName = basename(ignorePath);
  const ignoreLines = readFileSync(ignorePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
  const isIgnoredByList = (dirName) =>
    ignoreLines.some((line) => {
      const trimmed = line.replace(/\/\*\*$/, '').replace(/\/$/, '');
      if (trimmed === dirName) return true;
      if (trimmed.endsWith('*') && dirName.startsWith(trimmed.slice(0, -1))) return true;
      return trimmed.startsWith(`${dirName}/`);
    });
  for (const dirName of DEV_DIRS) {
    const full = join(pkgDir, dirName);
    if (!existsSync(full) || !statSync(full).isDirectory()) continue;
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
  const nonIndex = docsMarkdown.filter((file) => dirname(file) !== docsDir);
  if (!hasIndex && nonIndex.length >= 2) {
    add('WARN', 'docs-index', `docs/ has ${nonIndex.length} markdown files but no README.md / INDEX.md index`, 'docs/');
  }
}

// --- 3. Oversized agent instruction docs -----------------------------------
// Any CLAUDE.md / AGENTS.md in the repository (root or a package subdirectory).
for (const file of allFiles) {
  const name = basename(file).toLowerCase();
  if (name !== 'claude.md' && name !== 'agents.md') continue;
  const lines = linesOf(file);
  if (lines > AGENT_DOC_LIMIT) {
    const relPath = rel(file);
    add('WARN', 'agent-doc-size', `${relPath} is ${lines} lines (> ${AGENT_DOC_LIMIT}); move long detail to docs/ and link`, relPath);
  }
}

// --- 4. Archive directories (plans / archive / historical) -----------------
const archiveDirs = new Set();
const archiveWithNote = new Set();
function registerArchiveDir(full) {
  archiveDirs.add(full);
  // A nested plan/archive dir is already covered when an ancestor archive
  // dir carries the historical README (e.g. docs/archive/README.md covers
  // docs/archive/superpowers/plans/).
  const coveredByAncestor = [...archiveWithNote].some((ancestor) => full.startsWith(ancestor + sep));
  if (coveredByAncestor) return;
  if (existsSync(join(full, 'README.md'))) {
    archiveWithNote.add(full);
    return;
  }
  add('WARN', 'archive-note', `archive directory has no README.md stating it is historical: ${rel(full)}/`, rel(full));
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
  for (const entry of entries) {
    if (!entry.isDirectory() || shouldSkipDir(entry.name)) continue;
    const full = join(dir, entry.name);
    if (ARCHIVE_DIR_NAMES.has(entry.name.toLowerCase())) {
      const md = walk(full).filter((file) => file.toLowerCase().endsWith('.md'));
      if (md.some((file) => basename(file).toLowerCase() !== 'readme.md')) {
        registerArchiveDir(full);
      }
    }
    dirStack.push(full);
  }
}

// --- 5. Broken relative links in markdown ----------------------------------
const LINK_RE = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
const REF_DEF_RE = /^\s*\[[^\]]+\]:\s*(\S+)/;
const SCHEME_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

const markdownFiles = allFiles.filter((file) => {
  if (!file.toLowerCase().endsWith('.md')) return false;
  if (isDatedFile(file)) return false;
  if (isVendoredPath(rel(file))) return false;
  for (const archiveDir of archiveDirs) {
    if (file.startsWith(archiveDir + '\\') || file.startsWith(archiveDir + '/')) return false;
  }
  return true;
});

for (const file of markdownFiles) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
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
      const target = resolve(dirname(file), decoded);
      if (!existsSync(target)) {
        add('WARN', 'broken-link', `broken relative link "${raw}" in ${rel(file)}:${i + 1}`, rel(file));
      }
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
