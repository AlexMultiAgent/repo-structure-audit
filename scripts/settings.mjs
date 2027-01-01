// Repository conventions for the structure audit.
//
// The audit recognises a set of conventions: what a temporary directory is
// called, what an archive folder is called, which files hold agent
// instructions, and where the limits are. Those defaults suit most projects.
// A project whose conventions differ declares them in a JSON file next to its
// code, and this module merges the two.
//
// The declaration EXTENDS the defaults — it never replaces them. A list adds
// to the built-in list; a number overrides the built-in number.
//
// The configuration is pure JSON: JSON.parse semantics, no comments and no
// trailing commas. A UTF-8 byte-order mark is tolerated.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export const CONFIG_FILE_NAME = '.repo-structure-audit.json';

// The keys the configuration accepts, and what each one holds. The schema
// file and this list must agree; a smoke test asserts they do.
export const CONFIG_KEYS = {
  scratchDirs: 'glob',
  archiveDirs: 'glob',
  quarantineDirs: 'glob',
  devDirs: 'list',
  skipDirs: 'list',
  outputDirs: 'list',
  agentDocs: 'list',
  rootDocs: 'list',
  ignoreFiles: 'list',
  packageMarkers: 'list',
  documentExtensions: 'list',
  agentDocLimit: 'number',
  markdownLineLimit: 'number',
  rootClutterThreshold: 'number',
};

// --- the built-in conventions ----------------------------------------------

// A temporary directory: `tmp`, `temp`, `scratch`, `_tmp`, `临时…`, `暂存…`.
const BUILT_IN_SCRATCH_DIR = /^(?:_?tmp|temp|scratch)(?:[-_.]|$)|_tmp$|^(?:临时|暂存)/i;
// A directory that holds removed or superseded material.
const BUILT_IN_ARCHIVE_DIRS = new Set([
  'plan', 'plans', 'spec', 'specs', 'archive', 'archives', 'historical',
]);
// A dated quarantine directory: `_待清理_20261231/`, `archived-2026-12-31/`.
const BUILT_IN_QUARANTINE_DIR = /^_(?:待清理|archive|archiv|archived|历史|旧稿|旧版|备份|trash|cleanup|quarantine|to[-_]?delete)|^(?:archive|archived|historical|old|backup|trash|cleanup|quarantine)[-_]\d{4}[-_]?\d{0,2}[-_]?\d{0,2}/i;
// A developer directory that must not ship in a package.
const BUILT_IN_DEV_DIRS = [
  '.claude', '.superpowers', '.playwright-cli', '.remember', '.vscode-test', 'tmp',
  '__pycache__', '.pytest_cache', '.ruff_cache', '.mypy_cache', '.venv', 'venv', 'htmlcov',
];
// A directory the walk skips entirely: build output and dependency trees.
const BUILT_IN_SKIP_DIRS = [
  'node_modules', '.git', 'dist', 'coverage', 'out', 'target', 'build',
  '.vscode-test', '.next', '.nuxt', '.svelte-kit', 'venv',
];
// A directory a script may write into, so a path under it need not exist yet.
const BUILT_IN_OUTPUT_DIRS = [
  'dist', 'build', 'out', 'output', 'coverage', 'target',
  'node_modules', '.venv', 'venv', 'tmp', 'temp', 'scratch',
];
// Agent instruction files. Every runtime names them differently, and a
// project may keep them in its own place.
const BUILT_IN_AGENT_DOCS = [
  'CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'AGENTS.local.md', 'GEMINI.md',
  'QWEN.md', '.cursorrules', '.windsurfrules', '.clinerules',
  '.github/copilot-instructions.md',
  '.claude/CLAUDE.md', '.claude/AGENTS.md', '.codex/AGENTS.md',
  '.cursor/rules/AGENTS.md',
];
// Conventional root documents that need no registration.
const BUILT_IN_ROOT_DOCS = [
  'readme.md', 'claude.md', 'claude.local.md', 'agents.md', 'agents.local.md',
  'agents.override.md', 'gemini.md', 'qwen.md', 'copilot-instructions.md',
  'contributing.md', 'changelog.md', 'license.md', 'security.md', 'support.md',
  'privacy.md', 'notice.md', 'third-party-notices.md', 'code_of_conduct.md',
  'governance.md', 'architecture.md', 'todo.md', 'roadmap.md',
];
// A packaging ignore file: the packer reads it to decide what to exclude.
const BUILT_IN_IGNORE_FILES = ['.vscodeignore', '.difyignore'];
// A file that marks the root of a package.
const BUILT_IN_PACKAGE_MARKERS = [
  'package.json', 'manifest.yaml', 'pyproject.toml', 'setup.py', 'Cargo.toml', 'go.mod',
];
// A file extension that makes a file a document.
const BUILT_IN_DOCUMENT_EXTENSIONS = [
  '.md', '.markdown', '.txt', '.pdf', '.doc', '.docx', '.xls', '.xlsx',
  '.ppt', '.pptx', '.csv', '.tsv', '.rtf', '.odt', '.ods', '.epub', '.wps',
];
// The built-in limits.
const BUILT_IN_AGENT_DOC_LIMIT = 800;
const BUILT_IN_MARKDOWN_LINE_LIMIT = 1000;
const BUILT_IN_ROOT_CLUTTER_THRESHOLD = 10;

// --- glob patterns ----------------------------------------------------------

// A glob is compiled to an anchored regular expression:
//   *   any run of characters except `/`
//   **  any run of characters, including `/`
//   ?   exactly one character
//   {date}  a date: 2026-12-31, 2026_12_31 or 20261231
// Every other character is literal.
const DATE_PATTERN = '(?:\\d{4}-\\d{2}-\\d{2}|\\d{4}_\\d{2}_\\d{2}|\\d{8})';

function globToRegExp(glob) {
  let source = '';
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char === '*') {
      if (glob[i + 1] === '*') {
        source += '.*';
        i += 1;
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else if (glob.startsWith('{date}', i)) {
      source += DATE_PATTERN;
      i += '{date}'.length - 1;
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`, 'i');
}

// --- finding the configuration ----------------------------------------------

// The git repository root, so the search upward stops there rather than
// wandering into a parent directory that has nothing to do with this project.
function gitRepositoryRoot(root) {
  try {
    const out = execFileSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return resolve(out.trim());
  } catch {
    return null;
  }
}

// The configuration file to use: the one named explicitly, or the nearest one
// at or above the audit root. The nearest wins; it is not merged with a file
// further up.
function findConfigFile(root, explicitPath) {
  if (explicitPath) {
    const explicit = resolve(explicitPath);
    if (!existsSync(explicit)) {
      return { path: null, error: `configuration file does not exist: ${explicit}` };
    }
    return { path: explicit };
  }
  const repoRoot = gitRepositoryRoot(root);
  let dir = resolve(root);
  for (;;) {
    const candidate = join(dir, CONFIG_FILE_NAME);
    if (existsSync(candidate) && statSync(candidate).isFile()) return { path: candidate };
    if (repoRoot && dir === repoRoot) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return { path: null };
}

// --- validation -------------------------------------------------------------

// The edit distance between two strings, used to suggest the key the user
// meant when they wrote one that does not exist.
function editDistance(a, b) {
  const rows = a.length + 1;
  const cols = b.length + 1;
  let previous = Array.from({ length: cols }, (_, index) => index);
  for (let i = 1; i < rows; i += 1) {
    const current = [i];
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[cols - 1];
}

function suggestKey(key) {
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of Object.keys(CONFIG_KEYS)) {
    const distance = editDistance(key.toLowerCase(), candidate.toLowerCase());
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return bestDistance <= 3 ? best : null;
}

// Check the declaration against CONFIG_KEYS and return every problem found,
// so the user fixes them all in one pass.
function validateConfig(config) {
  const problems = [];
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    return ['the configuration must be a JSON object'];
  }
  for (const [key, value] of Object.entries(config)) {
    if (key === '$schema') continue;
    const kind = CONFIG_KEYS[key];
    if (!kind) {
      const suggestion = suggestKey(key);
      problems.push(suggestion
        ? `unknown key "${key}" (did you mean "${suggestion}"?)`
        : `unknown key "${key}"`);
      continue;
    }
    if (kind === 'number') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        problems.push(`"${key}" must be a non-negative integer, got ${JSON.stringify(value)}`);
      }
      continue;
    }
    if (!Array.isArray(value)) {
      problems.push(`"${key}" must be an array of strings, got ${JSON.stringify(value)}`);
      continue;
    }
    value.forEach((entry, index) => {
      if (typeof entry !== 'string' || entry.trim() === '') {
        problems.push(`"${key}[${index}]" must be a non-empty string`);
        return;
      }
      if (kind === 'glob' && entry.includes('{') && !entry.includes('{date}')) {
        problems.push(`"${key}[${index}]" contains an unknown placeholder; only {date} is supported`);
      }
    });
  }
  return problems;
}

// --- the settings -----------------------------------------------------------

// Read the configuration file and merge it with the built-in conventions.
export function createSettings({ root, configPath = null }) {
  const found = findConfigFile(root, configPath);
  if (found.error) return { settings: null, error: found.error };

  let declared = {};
  if (found.path) {
    let text;
    try {
      text = readFileSync(found.path, 'utf8');
    } catch (error) {
      return { settings: null, error: `cannot read ${found.path}: ${error.message}` };
    }
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    try {
      declared = JSON.parse(text);
    } catch (error) {
      return { settings: null, error: `invalid JSON in ${found.path}: ${error.message}` };
    }
    const problems = validateConfig(declared);
    if (problems.length > 0) {
      const lines = problems.map((problem) => `  - ${problem}`);
      return {
        settings: null,
        error: `invalid configuration in ${found.path}:\n${lines.join('\n')}`,
      };
    }
  }

  const globs = (key) => (declared[key] ?? []).map(globToRegExp);
  const list = (key, builtIn) => [...builtIn, ...(declared[key] ?? [])];
  const number = (key, builtIn) => (declared[key] ?? builtIn);

  const scratchGlobs = globs('scratchDirs');
  const archiveGlobs = globs('archiveDirs');
  const quarantineGlobs = globs('quarantineDirs');
  const agentDocs = list('agentDocs', BUILT_IN_AGENT_DOCS);
  const rootDocs = new Set(list('rootDocs', BUILT_IN_ROOT_DOCS).map((name) => name.toLowerCase()));
  const documentExtensions = new Set(
    list('documentExtensions', BUILT_IN_DOCUMENT_EXTENSIONS).map((ext) => ext.toLowerCase()),
  );

  const settings = {
    configPath: found.path,
    config: declared,

    isScratchDir(name) {
      if (BUILT_IN_SCRATCH_DIR.test(name)) return true;
      return scratchGlobs.some((pattern) => pattern.test(name));
    },
    isArchiveDir(name) {
      if (BUILT_IN_ARCHIVE_DIRS.has(name.toLowerCase())) return true;
      return archiveGlobs.some((pattern) => pattern.test(name));
    },
    isQuarantineDir(name) {
      if (BUILT_IN_QUARANTINE_DIR.test(name)) return true;
      return quarantineGlobs.some((pattern) => pattern.test(name));
    },

    skipDirs: new Set(list('skipDirs', BUILT_IN_SKIP_DIRS)),
    outputDirs: new Set(list('outputDirs', BUILT_IN_OUTPUT_DIRS)),
    devDirs: list('devDirs', BUILT_IN_DEV_DIRS),
    ignoreFileNames: new Set(list('ignoreFiles', BUILT_IN_IGNORE_FILES)),
    packageMarkerNames: new Set(list('packageMarkers', BUILT_IN_PACKAGE_MARKERS)),
    rootDocNames: rootDocs,
    agentDocPaths: new Set(agentDocs),
    agentDocNames: new Set(agentDocs.map((path) => basename(path).toLowerCase())),
    hiddenAgentDocs: agentDocs,
    rootIndexNames: ['README.md', ...agentDocs],
    documentExtensions,

    agentDocLimit: number('agentDocLimit', BUILT_IN_AGENT_DOC_LIMIT),
    markdownLineLimit: number('markdownLineLimit', BUILT_IN_MARKDOWN_LINE_LIMIT),
    rootClutterThreshold: number('rootClutterThreshold', BUILT_IN_ROOT_CLUTTER_THRESHOLD),
  };
  return { settings, error: null };
}
