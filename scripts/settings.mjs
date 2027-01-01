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
import { basename, dirname, join, relative, resolve } from 'node:path';

export const CONFIG_FILE_NAME = '.repo-structure-audit.json';

// The keys the configuration accepts, and what each one holds. The schema
// file and this list must agree; a smoke test asserts they do.
export const CONFIG_KEYS = {
  extends: 'paths',
  except: 'except',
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

// The convention keys a path can be exempted from. These name directories,
// so "this directory is not one of those" is meaningful. `outputDirs` is
// deliberately absent: it is matched against the first segment of a path
// literal in a script, which has no directory of its own to exempt.
export const EXEMPTABLE_KEYS = [
  'scratchDirs', 'archiveDirs', 'quarantineDirs', 'skipDirs', 'devDirs',
];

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

// The configuration files that apply from outside the audited tree, nearest
// first.
//
// A file named explicitly replaces the whole search; the flag may name
// several, in the order they were given (the first wins on a conflict). The
// search stops after the git repository root, so it does not wander into a
// parent directory that has nothing to do with this project.
//
// The audit root's own configuration is not found here: the tree walk finds
// it, so it is not loaded twice.
function findConfigsAbove(root, explicitPaths) {
  if (explicitPaths.length > 0) {
    const files = [];
    for (const reference of explicitPaths) {
      const explicit = resolve(reference);
      if (!existsSync(explicit)) {
        return { files: [], error: `configuration file does not exist: ${explicit}` };
      }
      files.push(explicit);
    }
    return { files, error: null };
  }
  const repoRoot = gitRepositoryRoot(root);
  const files = [];
  let dir = dirname(resolve(root));
  for (;;) {
    const candidate = join(dir, CONFIG_FILE_NAME);
    if (existsSync(candidate) && statSync(candidate).isFile()) files.push(candidate);
    if (repoRoot && dir === repoRoot) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return { files, error: null };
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

function suggestKey(key, candidates = Object.keys(CONFIG_KEYS)) {
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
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
    if (kind === 'except') {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        problems.push(`"except" must be an object mapping convention keys to paths, got ${JSON.stringify(value)}`);
        continue;
      }
      for (const [subKey, subValue] of Object.entries(value)) {
        if (!EXEMPTABLE_KEYS.includes(subKey)) {
          const suggestion = suggestKey(subKey, EXEMPTABLE_KEYS);
          problems.push(suggestion
            ? `unknown key "except.${subKey}" (did you mean "except.${suggestion}"?)`
            : `unknown key "except.${subKey}"`);
          continue;
        }
        // Two forms: an array waives the whole convention at those paths; an
        // object waives one declared entry (`"work": ["packages/legacy"]`)
        // at those paths, leaving the other entries and the built-ins alone.
        const checkPaths = (label, paths) => {
          if (!Array.isArray(paths)) {
            problems.push(`"${label}" must be an array of paths, got ${JSON.stringify(paths)}`);
            return;
          }
          paths.forEach((entry, index) => {
            if (typeof entry !== 'string' || entry.trim() === '') {
              problems.push(`"${label}[${index}]" must be a non-empty path`);
            }
          });
        };
        if (Array.isArray(subValue)) {
          checkPaths(`except.${subKey}`, subValue);
        } else if (subValue !== null && typeof subValue === 'object') {
          for (const [entryName, paths] of Object.entries(subValue)) {
            checkPaths(`except.${subKey}.${JSON.stringify(entryName)}`, paths);
          }
        } else {
          problems.push(`"except.${subKey}" must be an array of paths or an object mapping entries to paths, got ${JSON.stringify(subValue)}`);
        }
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

// Read one configuration file. Returns the declared values, or the problems
// that make the file unusable.
function readConfigFile(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return { declared: null, problems: [`cannot read the file: ${error.message}`] };
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { declared: null, problems: [`invalid JSON: ${error.message}`] };
  }
  const problems = validateConfig(parsed);
  if (problems.length > 0) return { declared: null, problems };
  return { declared: parsed, problems: [] };
}

// The settings built from a set of declared values: the built-in defaults
// with the declaration laid over them.
function buildSettings(declared) {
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

  // The paths a convention has been waived for, keyed by the convention. An
  // exemption covers the path itself and everything below it. `all` waives
  // the whole convention at those paths — declared and built-in alike;
  // `entries` waives one declared entry at its paths, leaving the other
  // entries and the built-ins active. `relDir` is the directory's path
  // relative to the audit root; without one there is nothing to compare.
  const except = declared.except ?? {};
  const coversPath = (paths, relDir) => (
    paths.some((exemptPath) => relDir === exemptPath || relDir.startsWith(`${exemptPath}/`))
  );
  const isExempt = (key, relDir) => {
    const resolved = except[key];
    if (!resolved || !relDir) return false;
    return coversPath(resolved.all, relDir);
  };
  // The compiled entry patterns, so a waiver key compiles once.
  const entryPatterns = new Map();
  const isEntryExempt = (key, name, relDir) => {
    const resolved = except[key];
    if (!resolved || !relDir) return false;
    for (const [entry, paths] of Object.entries(resolved.entries)) {
      if (!coversPath(paths, relDir)) continue;
      let pattern = entryPatterns.get(entry);
      if (!pattern) {
        pattern = globToRegExp(entry);
        entryPatterns.set(entry, pattern);
      }
      if (pattern.test(name)) return true;
    }
    return false;
  };

  return {
    declared,
    isExempt,
    isEntryExempt,
    isScratchDir(name, relDir) {
      if (isExempt('scratchDirs', relDir) || isEntryExempt('scratchDirs', name, relDir)) return false;
      if (BUILT_IN_SCRATCH_DIR.test(name)) return true;
      return scratchGlobs.some((pattern) => pattern.test(name));
    },
    isArchiveDir(name, relDir) {
      if (isExempt('archiveDirs', relDir) || isEntryExempt('archiveDirs', name, relDir)) return false;
      if (BUILT_IN_ARCHIVE_DIRS.has(name.toLowerCase())) return true;
      return archiveGlobs.some((pattern) => pattern.test(name));
    },
    isQuarantineDir(name, relDir) {
      if (isExempt('quarantineDirs', relDir) || isEntryExempt('quarantineDirs', name, relDir)) return false;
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
}

// The conventions the audit uses.
//
// A configuration file governs the directory that holds it and everything
// below. When several configurations could apply, each key is resolved on its
// own: the nearest configuration that mentions the key supplies its value,
// and a key nobody mentions takes the built-in default. A package can
// therefore state one key of its own and still inherit the rest.
export function createSettings({ root, configPaths = [] }) {
  const above = findConfigsAbove(root, configPaths);
  if (above.error) return { settings: null, error: above.error };

  // The configurations found inside the audited tree, keyed by the directory
  // that holds them (relative to the audit root, '' for the root itself).
  const configByDir = new Map();
  // The configurations a declaration names with `extends`, loaded and merged
  // in the order they are listed: the first extends wins over the later ones,
  // and the declaring file wins over all of them.
  //
  // A path is relative to the configuration file that names it. A file that
  // extends itself, directly or through another file, is a cycle and is
  // reported rather than followed.
  const loadingStack = new Set();
  // Turn an `except` declaration into paths relative to the audit root, so
  // the matchers can compare them against a directory's path directly. Each
  // path is relative to the configuration file that declares it — the same
  // rule `extends` follows. The two forms are kept apart: `all` holds the
  // whole-key waiver's paths, `entries` maps a declared entry to its paths.
  function resolveExcept(declared, configDirAbs) {
    const raw = declared?.except;
    if (!raw) return undefined;
    const toRootRel = (reference) => (
      relative(root, resolve(configDirAbs, reference)).split('\\').join('/').replace(/\/+$/, '')
    );
    const resolved = {};
    for (const [key, subValue] of Object.entries(raw)) {
      if (Array.isArray(subValue)) {
        resolved[key] = { all: subValue.map(toRootRel), entries: {} };
      } else if (subValue !== null && typeof subValue === 'object') {
        const entries = {};
        for (const [entryName, paths] of Object.entries(subValue)) {
          entries[entryName] = paths.map(toRootRel);
        }
        resolved[key] = { all: [], entries };
      }
    }
    return resolved;
  }
  function loadExtended(basePath, declared, problems) {
    const extended = declared.extends;
    if (!extended) return [];
    const loaded = [];
    for (const reference of extended) {
      const target = resolve(dirname(basePath), reference);
      if (!existsSync(target) || !statSync(target).isFile()) {
        problems.push(`"extends" names a file that does not exist: ${reference}`);
        continue;
      }
      if (loadingStack.has(target)) {
        problems.push(`"extends" forms a cycle through ${reference}`);
        continue;
      }
      loadingStack.add(target);
      const read = readConfigFile(target);
      if (read.problems.length > 0) {
        problems.push(`the file it extends (${reference}) is invalid: ${read.problems.join('; ')}`);
        loadingStack.delete(target);
        continue;
      }
      loaded.push({ declared: read.declared, except: resolveExcept(read.declared, dirname(target)) });
      loaded.push(...loadExtended(target, read.declared, problems));
      loadingStack.delete(target);
    }
    return loaded;
  }

  // The configurations at or above the audit root, nearest first.
  const outerConfigs = [];
  for (const path of above.files) {
    const { declared, problems } = readConfigFile(path);
    const extendsProblems = [];
    const extended = declared ? loadExtended(path, declared, extendsProblems) : [];
    const allProblems = [...problems, ...extendsProblems];
    if (allProblems.length > 0) {
      const lines = allProblems.map((problem) => `  - ${problem}`);
      return {
        settings: null,
        error: `invalid configuration in ${path}:\n${lines.join('\n')}`,
      };
    }
    outerConfigs.push({
      declared,
      except: resolveExcept(declared, dirname(path)),
      extended,
    });
  }

  // The configurations that apply to a directory: the ones found inside the
  // tree from the directory upward, then the ones above the audit root. Each
  // configuration is followed by the ones it extends, so an extension is
  // nearer than the directory that holds the file naming it.
  function chainFor(dirRelPath) {
    const entries = [];
    let dir = dirRelPath;
    for (;;) {
      const found = configByDir.get(dir);
      if (found) {
        entries.push({ declared: found.declared, except: found.except });
        entries.push(...found.extended);
      }
      if (dir === '') break;
      const slash = dir.lastIndexOf('/');
      dir = slash === -1 ? '' : dir.slice(0, slash);
    }
    for (const outer of outerConfigs) {
      entries.push({ declared: outer.declared, except: outer.except });
      entries.push(...outer.extended);
    }
    return entries;
  }

  // Merge a chain of configurations: for each key, the nearest one that
  // mentions it wins. Exemptions are the one exception to that rule — they
  // union across the whole chain, because an exemption only narrows, and
  // every configuration's narrowing applies.
  function mergeChain(entries) {
    const declared = {};
    const except = {};
    // The chain is nearest first, so walk it backwards: the further
    // configurations are laid down first and the nearer ones overwrite them.
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const { declared: entryDeclared, except: entryExcept } = entries[i];
      for (const [key, value] of Object.entries(entryDeclared)) {
        if (key === '$schema' || key === 'extends' || key === 'except') continue;
        declared[key] = value;
      }
      for (const [key, resolved] of Object.entries(entryExcept ?? {})) {
        const merged = except[key] ?? { all: [], entries: {} };
        merged.all.push(...resolved.all ?? []);
        for (const [entryName, paths] of Object.entries(resolved.entries ?? {})) {
          merged.entries[entryName] = [...(merged.entries[entryName] ?? []), ...paths];
        }
        except[key] = merged;
      }
    }
    declared.except = except;
    return declared;
  }

  const cache = new Map();
  function settingsAt(dirRelPath) {
    if (cache.has(dirRelPath)) return cache.get(dirRelPath);
    const resolved = buildSettings(mergeChain(chainFor(dirRelPath)));
    cache.set(dirRelPath, resolved);
    return resolved;
  }

  const settings = {
    // The invalid configurations found inside the audited tree. Each names its
    // own file, so the user knows which one to fix.
    configErrors: [],
    // The configuration files that were found, for --print-config.
    configPaths: [...above.files],

    // Record the configuration file in a directory. An invalid one is
    // reported with its own path rather than aborting the whole audit here:
    // the walk has not finished, so the file may still turn out to be in a
    // directory the audit does not cover.
    registerConfig(dirRelPath, filePath) {
      const { declared, problems } = readConfigFile(filePath);
      const extendsProblems = [];
      const extended = declared ? loadExtended(filePath, declared, extendsProblems) : [];
      if (problems.length > 0 || extendsProblems.length > 0) {
        settings.configErrors.push({
          path: filePath,
          problems: [...problems, ...extendsProblems],
        });
        return;
      }
      configByDir.set(dirRelPath, {
        declared,
        except: resolveExcept(declared, dirname(filePath)),
        extended,
      });
      settings.configPaths.push(filePath);
      // The settings of this directory and of every directory below it change.
      cache.clear();
    },

    settingsAt,
    // The settings in force for the contents of the audited root.
    get rootSettings() {
      return settingsAt('');
    },
  };
  return { settings, error: null };
}
