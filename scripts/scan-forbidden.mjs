import { access, readFile, readdir } from 'node:fs/promises';
import { extname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';

const ROOT = import.meta.url.startsWith('file:')
  ? fileURLToPath(new URL('..', import.meta.url))
  : process.cwd();

/**
 * Brand/endpoint strings that must not ship. Documentation may mention the original project for
 * provenance, so only executable source, assets, and the built extension output are scanned.
 */
export const FORBIDDEN = [
  'api.gptmaster.app',
  'gptmaster',
  'gpt-master',
  'google-analytics.com',
  'googletagmanager.com',
  'stripe.com',
  'checkout.stripe',
  'review_prompt',
  'upsell',
];

export const EXPECTED_PERMISSIONS = ['storage'];

export const EXPECTED_HOST_PERMISSIONS = ['https://chatgpt.com/*', 'https://chat.openai.com/*'];

export const EXPECTED_OPTIONAL_HOST_PERMISSIONS = [
  'https://api.openai.com/*',
  'https://api.anthropic.com/*',
  'https://openrouter.ai/*',
  'https://api.groq.com/*',
  'https://*/*',
  'http://localhost/*',
  'http://127.0.0.1/*',
];

export const EXPECTED_CONTENT_SCRIPT_MATCHES = [
  'https://chatgpt.com/*',
  'https://chat.openai.com/*',
];

export const EXPECTED_HTML_ENTRYPOINTS = ['options.html', 'popup.html', 'welcome.html'];

export const EXPECTED_EXTENSION_PAGES_CSP = [
  "default-src 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "script-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
].join('; ');

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.wxt',
  'coverage',
  'playwright-report',
  'test-results',
  'reference-local',
]);

const SKIP_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
]);

const BUNDLE_TEXT_EXTENSIONS = new Set(['.js', '.mjs', '.html', '.css', '.json']);
const SCAN_ROOTS = ['src', 'scripts', 'tests', 'public'];
const SCAN_FILES = ['wxt.config.ts', 'package.json'];

const REMOTE_SCRIPT_TAG_RE = /<script\b[^>]*\bsrc\s*=\s*(?:['"]\s*)?(?:https?:)?\/\//i;
const CONTENT_SCRIPT_SECRET_RE = /\b(?:anexo-secrets|anexo:sessionKey|aiApiKey|aiApiKeyWrap)\b/;
const BUNDLE_SECRET_KEY_LITERAL_RE = /\b(?:anexo:sessionKey|aiApiKey|aiApiKeyWrap)\b/;
const SOURCE_SECRET_KEY_RE =
  /\b(?:SESSION_SECRET_KEY|API_KEY_ENTRY|WRAPPING_KEY_ENTRY|SECRETS_IDB_NAME|anexo-secrets|anexo:sessionKey|aiApiKey|aiApiKeyWrap)\b/;
const SOURCE_SECRET_WRITE_KEY_RE =
  /\b(?:SESSION_SECRET_KEY|API_KEY_ENTRY|WRAPPING_KEY_ENTRY|anexo:sessionKey|aiApiKey|aiApiKeyWrap)\b/;
const SOURCE_LOCAL_STORAGE_RE =
  /\bstorage(?:\s*\?\.)?\s*(?:\.\s*local\b|\[\s*['"`]local['"`]\s*\])/;
const STORAGE_LOCAL_SET_CALL_RE =
  /\bstorage(?:\s*\?\.)?\s*(?:\.\s*local|\[\s*['"`]local['"`]\s*\])(?:\s*\?\.)?\s*(?:\.\s*set|\[\s*['"`]set['"`]\s*\])\s*\(/g;
const HOISTED_BUNDLE_SECRET_KEY_RE =
  /(?:^|[;,{(\s]|(?:const|let|var)\s+)([A-Za-z_$][\w$]*)\s*=\s*['"`](?:anexo:sessionKey|aiApiKey|aiApiKeyWrap)['"`]/g;
const HOISTED_SOURCE_SECRET_KEY_RE =
  /(?:^|[;,{(\s]|(?:const|let|var)\s+)([A-Za-z_$][\w$]*)\s*=\s*(?:['"`](?:anexo:sessionKey|aiApiKey|aiApiKeyWrap)['"`]|(?:SESSION_SECRET_KEY|API_KEY_ENTRY|WRAPPING_KEY_ENTRY)\b)/g;

const SECRET_KEY_ALLOWED_FILES = ['src/platform/secrets.ts', 'src/data/keys.ts'];

const SOURCE_DANGEROUS_SINKS = [
  { label: 'eval(', re: /\beval\s*\(/ },
  { label: 'new Function(', re: /\bnew\s+Function\s*\(/ },
  { label: 'Function(', re: /(?<!\bnew\s+)\bFunction\s*\(/ },
  { label: 'innerHTML', re: /\binnerHTML\b/ },
  { label: 'outerHTML', re: /\bouterHTML\b/ },
  { label: 'document.write', re: /\bdocument\.write(?:ln)?\b/ },
  { label: 'insertAdjacentHTML', re: /\binsertAdjacentHTML\b/ },
  { label: 'createContextualFragment', re: /\bcreateContextualFragment\b/ },
  { label: 'srcdoc', re: /\bsrcdoc\b/i, allowedFiles: ['src/domain/export-conversation.ts'] },
  {
    label: 'dangerouslySetInnerHTML',
    re: /\bdangerouslySetInnerHTML\b/,
    allowedFiles: ['src/ui/Markdown.tsx'],
  },
];

const MANIFEST_REL = '.output/chrome-mv3/manifest.json';

function isSelf(file) {
  const normalized = file.replaceAll('\\', '/');
  return (
    normalized.endsWith('/scripts/scan-forbidden.mjs') ||
    normalized.endsWith('/tests/unit/scan-forbidden.test.ts')
  );
}

function matchesRelPath(normalizedPath, target) {
  return normalizedPath === target || normalizedPath.endsWith(`/${target}`);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts the argument substring inside a balanced `(...)` starting at `openParenIdx`.
 */
function extractBalancedParens(text, openParenIdx) {
  let depth = 0;
  let quote = null;
  let escaped = false;

  for (let i = openParenIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(openParenIdx + 1, i);
      }
    }
  }

  return text.slice(openParenIdx + 1);
}

function hasLocalStorageSecretWrite(text, { includeConstants = false } = {}) {
  const keyRe = includeConstants ? SOURCE_SECRET_WRITE_KEY_RE : BUNDLE_SECRET_KEY_LITERAL_RE;
  const hoistRe = includeConstants ? HOISTED_SOURCE_SECRET_KEY_RE : HOISTED_BUNDLE_SECRET_KEY_RE;

  const hoistedIdentifiers = new Set();
  hoistRe.lastIndex = 0;
  let hoistMatch;
  while ((hoistMatch = hoistRe.exec(text)) !== null) {
    hoistedIdentifiers.add(hoistMatch[1]);
  }

  const hoistedIdRegexes = [...hoistedIdentifiers].map(
    (ident) => new RegExp(`\\b${escapeRegExp(ident)}\\b`),
  );

  STORAGE_LOCAL_SET_CALL_RE.lastIndex = 0;
  let callMatch;
  while ((callMatch = STORAGE_LOCAL_SET_CALL_RE.exec(text)) !== null) {
    const openParenIdx = callMatch.index + callMatch[0].length - 1;
    const argsText = extractBalancedParens(text, openParenIdx);
    if (keyRe.test(argsText)) return true;
    for (const identRe of hoistedIdRegexes) {
      if (identRe.test(argsText)) return true;
    }
  }

  return false;
}

async function* walk(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      yield* walk(full);
      continue;
    }
    if (SKIP_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
    yield full;
  }
}

function validateExactArrayAllowlist(actual, expected, fieldName, findings, manifestRel) {
  if (!Array.isArray(actual)) {
    findings.push(`${manifestRel}: "${fieldName}" must be an array`);
    return;
  }
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);

  for (const entry of actual) {
    if (!expectedSet.has(entry)) {
      findings.push(`${manifestRel}: unexpected "${fieldName}" entry "${entry}"`);
    }
  }
  for (const entry of expected) {
    if (!actualSet.has(entry)) {
      findings.push(`${manifestRel}: missing required "${fieldName}" entry "${entry}"`);
    }
  }
}

export function validateManifest(manifest, manifestRel = MANIFEST_REL) {
  const findings = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    findings.push(`${manifestRel}: manifest must be a JSON object`);
    return findings;
  }

  if (manifest.manifest_version !== 3) {
    findings.push(
      `${manifestRel}: "manifest_version" must be 3 (got ${JSON.stringify(manifest.manifest_version)})`,
    );
  }

  validateExactArrayAllowlist(
    manifest.permissions,
    EXPECTED_PERMISSIONS,
    'permissions',
    findings,
    manifestRel,
  );

  if (manifest.optional_permissions !== undefined) {
    if (!Array.isArray(manifest.optional_permissions)) {
      findings.push(`${manifestRel}: "optional_permissions" must be absent or an empty array`);
    } else if (manifest.optional_permissions.length > 0) {
      for (const perm of manifest.optional_permissions) {
        findings.push(`${manifestRel}: disallowed optional_permissions entry "${perm}"`);
      }
    }
  }

  validateExactArrayAllowlist(
    manifest.host_permissions,
    EXPECTED_HOST_PERMISSIONS,
    'host_permissions',
    findings,
    manifestRel,
  );

  validateExactArrayAllowlist(
    manifest.optional_host_permissions,
    EXPECTED_OPTIONAL_HOST_PERMISSIONS,
    'optional_host_permissions',
    findings,
    manifestRel,
  );

  const allowedContentMatches = new Set(EXPECTED_CONTENT_SCRIPT_MATCHES);
  if (!Array.isArray(manifest.content_scripts) || manifest.content_scripts.length === 0) {
    findings.push(`${manifestRel}: "content_scripts" must be a non-empty array`);
  } else {
    for (const [index, cs] of manifest.content_scripts.entries()) {
      if (!cs || typeof cs !== 'object' || Array.isArray(cs)) {
        findings.push(`${manifestRel}: content_scripts[${index}] must be an object`);
        continue;
      }
      if (!Array.isArray(cs.matches) || cs.matches.length === 0) {
        findings.push(
          `${manifestRel}: content_scripts[${index}].matches must be a non-empty array`,
        );
      } else {
        for (const match of cs.matches) {
          if (!allowedContentMatches.has(match)) {
            findings.push(`${manifestRel}: unexpected content_scripts[${index}] match "${match}"`);
          }
        }
      }
      if (cs.all_frames !== undefined && cs.all_frames !== false) {
        findings.push(
          `${manifestRel}: content_scripts[${index}].all_frames must be false or omitted (got ${JSON.stringify(cs.all_frames)})`,
        );
      }
      if (cs.world !== undefined && cs.world !== 'ISOLATED') {
        findings.push(
          `${manifestRel}: content_scripts[${index}].world must be "ISOLATED" or omitted (got ${JSON.stringify(cs.world)})`,
        );
      }
      if (cs.match_about_blank !== undefined && cs.match_about_blank !== false) {
        findings.push(
          `${manifestRel}: content_scripts[${index}].match_about_blank must be false or omitted (got ${JSON.stringify(cs.match_about_blank)})`,
        );
      }
      if (cs.match_origin_as_fallback !== undefined && cs.match_origin_as_fallback !== false) {
        findings.push(
          `${manifestRel}: content_scripts[${index}].match_origin_as_fallback must be false or omitted (got ${JSON.stringify(cs.match_origin_as_fallback)})`,
        );
      }
    }
  }

  const csp = manifest.content_security_policy?.extension_pages;
  if (csp !== EXPECTED_EXTENSION_PAGES_CSP) {
    findings.push(
      `${manifestRel}: content_security_policy.extension_pages must equal "${EXPECTED_EXTENSION_PAGES_CSP}" (got ${JSON.stringify(csp)})`,
    );
  }

  if (manifest.sandbox !== undefined) {
    findings.push(`${manifestRel}: "sandbox" must be absent`);
  }

  if (manifest.content_security_policy?.sandbox !== undefined) {
    findings.push(`${manifestRel}: "content_security_policy.sandbox" must be absent`);
  }

  if (manifest.externally_connectable !== undefined) {
    findings.push(`${manifestRel}: "externally_connectable" must be absent`);
  }

  if (manifest.web_accessible_resources !== undefined) {
    if (!Array.isArray(manifest.web_accessible_resources)) {
      findings.push(`${manifestRel}: "web_accessible_resources" must be an array when present`);
    } else {
      for (const [index, entry] of manifest.web_accessible_resources.entries()) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          findings.push(`${manifestRel}: web_accessible_resources[${index}] must be an object`);
          continue;
        }
        if (!Array.isArray(entry.resources) || entry.resources.length === 0) {
          findings.push(
            `${manifestRel}: web_accessible_resources[${index}].resources must be a non-empty array`,
          );
        } else {
          for (const resource of entry.resources) {
            if (typeof resource !== 'string' || resource.length === 0 || resource.includes('*')) {
              findings.push(
                `${manifestRel}: disallowed web_accessible_resources[${index}] resource ${JSON.stringify(resource)}`,
              );
            }
          }
        }
        if (entry.extension_ids !== undefined) {
          if (!Array.isArray(entry.extension_ids) || entry.extension_ids.length > 0) {
            findings.push(
              `${manifestRel}: web_accessible_resources[${index}].extension_ids must be absent or empty`,
            );
          }
        }
        const matches = entry.matches;
        if (!Array.isArray(matches) || matches.length === 0) {
          findings.push(
            `${manifestRel}: web_accessible_resources[${index}].matches must be a non-empty array`,
          );
          continue;
        }
        for (const match of matches) {
          if (match === '<all_urls>' || !allowedContentMatches.has(match)) {
            findings.push(
              `${manifestRel}: unexpected web_accessible_resources[${index}] match "${match}"`,
            );
          }
        }
      }
    }
  }

  return findings;
}

export function scanTextForForbidden(relPath, text) {
  const findings = [];
  const lower = text.toLowerCase();
  for (const needle of FORBIDDEN) {
    if (lower.includes(needle)) {
      findings.push(`${relPath}: contains "${needle}"`);
    }
  }
  return findings;
}

export function scanSourceContent(relPath, text) {
  const findings = scanTextForForbidden(relPath, text);
  const normalizedPath = relPath.replaceAll('\\', '/');
  const isSecretsModule = matchesRelPath(normalizedPath, 'src/platform/secrets.ts');
  const isKeysModule = matchesRelPath(normalizedPath, 'src/data/keys.ts');
  const isSecretKeyAllowed = SECRET_KEY_ALLOWED_FILES.some((allowed) =>
    matchesRelPath(normalizedPath, allowed),
  );
  const referencesLocalStorage = SOURCE_LOCAL_STORAGE_RE.test(text);
  const referencesSecretKey = SOURCE_SECRET_KEY_RE.test(text);

  if (isSecretsModule && referencesLocalStorage) {
    findings.push(`${relPath}: secrets module must not reference storage.local`);
  }

  if (isKeysModule && referencesLocalStorage) {
    findings.push(`${relPath}: keys module must not reference storage.local`);
  }

  if (!isSecretKeyAllowed && referencesSecretKey) {
    findings.push(`${relPath}: references secret storage key outside secrets module`);
  }

  if (!isSecretsModule && !isKeysModule && referencesLocalStorage && referencesSecretKey) {
    findings.push(`${relPath}: references both storage.local and secret key`);
  }

  if (hasLocalStorageSecretWrite(text, { includeConstants: true })) {
    findings.push(`${relPath}: writes secret key to storage.local`);
  }

  for (const sink of SOURCE_DANGEROUS_SINKS) {
    if (sink.allowedFiles?.some((allowed) => matchesRelPath(normalizedPath, allowed))) {
      continue;
    }
    if (sink.re.test(text)) {
      findings.push(`${relPath}: uses disallowed sink "${sink.label}"`);
    }
  }

  return findings;
}

export function scanBundleContent(
  relPath,
  text,
  { isContentScript = relPath.includes('content-scripts/') } = {},
) {
  const findings = scanTextForForbidden(relPath, text);
  if (REMOTE_SCRIPT_TAG_RE.test(text)) {
    findings.push(`${relPath}: contains remote <script> tag`);
  }
  if (isContentScript && CONTENT_SCRIPT_SECRET_RE.test(text)) {
    findings.push(`${relPath}: content script references secret storage key`);
  }
  if (hasLocalStorageSecretWrite(text, { includeConstants: false })) {
    findings.push(`${relPath}: writes secret key to storage.local`);
  }
  return findings;
}

function extractBundleImportSpecifiers(text) {
  const specifiers = new Set();
  const patterns = [
    /\b(?:import|export)\s+(?:[^;'"]*?\s+from\s*)?['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    let match;
    while ((match = re.exec(text)) !== null) {
      specifiers.add(match[1]);
    }
  }
  return [...specifiers];
}

function resolveBundleImport(fromRel, specifier, bundleTextByRelPath) {
  let candidate;
  if (specifier.startsWith('/')) {
    candidate = posix.normalize(specifier).replace(/^\/+/, '');
  } else if (specifier.startsWith('./') || specifier.startsWith('../')) {
    candidate = posix.normalize(posix.join(posix.dirname(fromRel), specifier)).replace(/^\/+/, '');
  } else {
    return null;
  }
  return bundleTextByRelPath.has(candidate) ? candidate : null;
}

function collectReachableContentScriptBundles(manifest, bundleTextByRelPath) {
  const visited = new Set();
  const queue = [];

  const enqueue = (rel) => {
    const normalized = rel.replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+/, '');
    if (!visited.has(normalized)) {
      visited.add(normalized);
      queue.push(normalized);
    }
  };

  if (Array.isArray(manifest?.content_scripts)) {
    for (const cs of manifest.content_scripts) {
      if (!Array.isArray(cs?.js)) continue;
      for (const jsRel of cs.js) {
        if (typeof jsRel === 'string' && jsRel.length > 0) {
          enqueue(jsRel);
        }
      }
    }
  }

  for (const rel of bundleTextByRelPath.keys()) {
    if (rel.startsWith('content-scripts/') || rel.includes('/content-scripts/')) {
      enqueue(rel);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    const text = bundleTextByRelPath.get(current);
    if (!text) continue;
    for (const specifier of extractBundleImportSpecifiers(text)) {
      const resolved = resolveBundleImport(current, specifier, bundleTextByRelPath);
      if (resolved) enqueue(resolved);
    }
  }

  return visited;
}

function isTypeOnlyNamedClause(clause) {
  const trimmed = clause.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return true;
  const specifiers = inner
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return specifiers.length > 0 && specifiers.every((part) => /^type\s+/.test(part));
}

function extractStaticValueImports(sourceText) {
  const specifiers = new Set();
  const importFromRe = /\bimport\s+(type\s+)?([^;'"]+?)\s+from\s*['"]([^'"]+)['"]/g;
  let match;
  while ((match = importFromRe.exec(sourceText)) !== null) {
    const [, typeKeyword, clause, specifier] = match;
    if (typeKeyword) continue;
    if (isTypeOnlyNamedClause(clause)) continue;
    specifiers.add(specifier);
  }

  const sideEffectImportRe = /\bimport\s*['"]([^'"]+)['"]/g;
  while ((match = sideEffectImportRe.exec(sourceText)) !== null) {
    specifiers.add(match[1]);
  }

  const exportFromRe =
    /\bexport\s+(type\s+)?(\*(?:\s+as\s+[\w$]+)?|\{[^;'"]*?\})\s+from\s*['"]([^'"]+)['"]/g;
  while ((match = exportFromRe.exec(sourceText)) !== null) {
    const [, typeKeyword, clause, specifier] = match;
    if (typeKeyword) continue;
    if (clause.startsWith('{') && isTypeOnlyNamedClause(clause)) continue;
    specifiers.add(specifier);
  }

  const dynamicImportRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((match = dynamicImportRe.exec(sourceText)) !== null) {
    specifiers.add(match[1]);
  }

  return [...specifiers];
}

function resolveSourceImport(fromRel, specifier, sourceTextByRelPath) {
  let base;
  if (specifier.startsWith('@/')) {
    base = posix.normalize(`src/${specifier.slice(2)}`);
  } else if (specifier.startsWith('./') || specifier.startsWith('../')) {
    base = posix.normalize(posix.join(posix.dirname(fromRel), specifier));
  } else {
    return null;
  }

  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.mjs`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    `${base}/index.js`,
    `${base}/index.mjs`,
  ];

  for (const candidate of candidates) {
    if (sourceTextByRelPath.has(candidate)) return candidate;
  }
  if (candidates.includes('src/platform/secrets.ts')) return 'src/platform/secrets.ts';
  return null;
}

function isContentScriptSourceEntrypoint(relPath) {
  return /^src\/entrypoints\/[^/]+\.content(?:\/|\.)/.test(relPath);
}

function scanContentScriptSourceImports(sourceTextByRelPath) {
  const findings = [];
  const entrypoints = [...sourceTextByRelPath.keys()]
    .filter((rel) => isContentScriptSourceEntrypoint(rel))
    .sort();

  for (const entryRel of entrypoints) {
    const visited = new Set([entryRel]);
    const queue = [entryRel];
    const reported = new Set();

    while (queue.length > 0) {
      const current = queue.shift();
      const text = sourceTextByRelPath.get(current);
      if (!text) continue;

      for (const specifier of extractStaticValueImports(text)) {
        const resolved = resolveSourceImport(current, specifier, sourceTextByRelPath);
        if (!resolved) continue;

        if (matchesRelPath(resolved, 'src/platform/secrets.ts')) {
          if (!reported.has(resolved)) {
            reported.add(resolved);
            findings.push(`${entryRel}: content script imports secrets module (${resolved})`);
          }
          continue;
        }

        if (!visited.has(resolved)) {
          visited.add(resolved);
          const targetText = sourceTextByRelPath.get(resolved);
          if (
            targetText &&
            !matchesRelPath(resolved, 'src/data/keys.ts') &&
            SOURCE_SECRET_KEY_RE.test(targetText) &&
            !reported.has(resolved)
          ) {
            reported.add(resolved);
            findings.push(
              `${entryRel}: content script reaches module referencing secret key (${resolved})`,
            );
          }
          queue.push(resolved);
        }
      }
    }
  }

  return findings;
}

function validateHtmlEntrypoints(htmlFiles, prefix, findings) {
  const expectedHtmlSet = new Set(EXPECTED_HTML_ENTRYPOINTS);
  for (const htmlFile of [...htmlFiles].sort()) {
    if (!expectedHtmlSet.has(htmlFile)) {
      findings.push(`${prefix}${htmlFile}: unexpected HTML entrypoint in production build`);
    }
  }
  for (const expectedHtml of EXPECTED_HTML_ENTRYPOINTS) {
    if (!htmlFiles.has(expectedHtml)) {
      findings.push(
        `${prefix}${expectedHtml}: missing expected HTML entrypoint in production build`,
      );
    }
  }
}

export async function scanZipArchive(zipPath, { displayPath = zipPath } = {}) {
  const findings = [];
  const zipLabel = displayPath.replaceAll('\\', '/');

  let archiveBytes;
  try {
    archiveBytes = await readFile(zipPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    findings.push(`${zipLabel}: unreadable zip archive (${message})`);
    return { findings, entryCount: 0 };
  }

  let rawEntries;
  try {
    rawEntries = unzipSync(new Uint8Array(archiveBytes));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    findings.push(`${zipLabel}: corrupt or invalid zip archive (${message})`);
    return { findings, entryCount: 0 };
  }

  const entries = new Map();
  for (const [name, data] of Object.entries(rawEntries)) {
    const normalized = name.replaceAll('\\', '/').replace(/^\/+/, '');
    if (!normalized || normalized.endsWith('/')) continue;
    entries.set(normalized, data);
  }

  const manifestBytes = entries.get('manifest.json');
  if (!manifestBytes) {
    findings.push(`${zipLabel}!manifest.json: missing manifest.json in zip archive`);
    return { findings, entryCount: 0 };
  }

  let manifest;
  try {
    manifest = JSON.parse(strFromU8(manifestBytes));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    findings.push(`${zipLabel}!manifest.json: invalid JSON (${message})`);
    return { findings, entryCount: 0 };
  }

  findings.push(...validateManifest(manifest, `${zipLabel}!manifest.json`));

  const htmlFiles = new Set();
  const bundleTextByRelPath = new Map();

  for (const [rel, data] of entries.entries()) {
    const ext = extname(rel).toLowerCase();
    if (ext === '.map') {
      findings.push(`${zipLabel}!${rel}: source map file must not ship in production build`);
      continue;
    }
    if (ext === '.html') {
      htmlFiles.add(rel);
    }
    if (!BUNDLE_TEXT_EXTENSIONS.has(ext)) continue;
    bundleTextByRelPath.set(rel, strFromU8(data));
  }

  const contentScriptBundles = collectReachableContentScriptBundles(manifest, bundleTextByRelPath);

  for (const [rel, text] of bundleTextByRelPath.entries()) {
    findings.push(
      ...scanBundleContent(`${zipLabel}!${rel}`, text, {
        isContentScript: contentScriptBundles.has(rel),
      }),
    );
  }

  validateHtmlEntrypoints(htmlFiles, `${zipLabel}!`, findings);

  return { findings, entryCount: bundleTextByRelPath.size };
}

async function fileExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function runScan({ rootDir = ROOT, sourceOnly = false, zip = false } = {}) {
  const findings = [];
  const sourceFiles = [];

  for (const root of SCAN_ROOTS) {
    for await (const file of walk(join(rootDir, root))) {
      if (!isSelf(file)) sourceFiles.push(file);
    }
  }
  for (const file of SCAN_FILES) {
    const full = join(rootDir, file);
    if (await fileExists(full)) sourceFiles.push(full);
  }

  const sourceTextByRelPath = new Map();

  for (const file of sourceFiles) {
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    const rel = relative(rootDir, file).replaceAll('\\', '/');
    if (rel.startsWith('src/')) {
      sourceTextByRelPath.set(rel, text);
      findings.push(...scanSourceContent(rel, text));
    } else {
      findings.push(...scanTextForForbidden(rel, text));
    }
  }

  findings.push(...scanContentScriptSourceImports(sourceTextByRelPath));

  let bundleFileCount = 0;

  if (!sourceOnly) {
    const outDir = join(rootDir, '.output', 'chrome-mv3');
    const builtManifest = join(outDir, 'manifest.json');

    let manifestText;
    try {
      manifestText = await readFile(builtManifest, 'utf8');
    } catch {
      findings.push(
        `${MANIFEST_REL}: missing or unreadable (run "npm run build" first, or pass --source-only)`,
      );
      return { findings, sourceFileCount: sourceFiles.length, bundleFileCount, zipFileCount: 0 };
    }

    let manifest;
    try {
      manifest = JSON.parse(manifestText);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      findings.push(`${MANIFEST_REL}: invalid JSON (${message})`);
      return { findings, sourceFileCount: sourceFiles.length, bundleFileCount, zipFileCount: 0 };
    }

    findings.push(...validateManifest(manifest));

    const htmlFiles = new Set();
    const bundleTextByRelPath = new Map();

    for await (const file of walk(outDir)) {
      const ext = extname(file).toLowerCase();
      const relOut = relative(outDir, file).replaceAll('\\', '/');
      if (ext === '.map') {
        findings.push(
          `.output/chrome-mv3/${relOut}: source map file must not ship in production build`,
        );
        continue;
      }
      if (ext === '.html') {
        htmlFiles.add(relOut);
      }
      if (!BUNDLE_TEXT_EXTENSIONS.has(ext)) continue;
      let text;
      try {
        text = await readFile(file, 'utf8');
      } catch {
        continue;
      }
      bundleTextByRelPath.set(relOut, text);
    }

    const contentScriptBundles = collectReachableContentScriptBundles(
      manifest,
      bundleTextByRelPath,
    );

    for (const [relOut, text] of bundleTextByRelPath.entries()) {
      bundleFileCount += 1;
      findings.push(
        ...scanBundleContent(`.output/chrome-mv3/${relOut}`, text, {
          isContentScript: contentScriptBundles.has(relOut),
        }),
      );
    }

    validateHtmlEntrypoints(htmlFiles, '.output/chrome-mv3/', findings);
  }

  let zipFileCount = 0;

  if (zip) {
    const outputRoot = join(rootDir, '.output');
    let outputEntries;
    try {
      outputEntries = await readdir(outputRoot, { withFileTypes: true });
    } catch {
      outputEntries = [];
    }

    const zipArchives = outputEntries
      .filter(
        (entry) =>
          entry.isFile() &&
          entry.name.toLowerCase().endsWith('.zip') &&
          !entry.name.toLowerCase().endsWith('-sources.zip'),
      )
      .map((entry) => entry.name)
      .sort();

    if (zipArchives.length === 0) {
      findings.push('.output/*.zip: missing release zip archive (run "npm run zip" first)');
    } else {
      for (const archiveName of zipArchives) {
        zipFileCount += 1;
        const archivePath = join(outputRoot, archiveName);
        const { findings: zipFindings } = await scanZipArchive(archivePath, {
          displayPath: `.output/${archiveName}`,
        });
        findings.push(...zipFindings);
      }
    }
  }

  return { findings, sourceFileCount: sourceFiles.length, bundleFileCount, zipFileCount };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}

if (isMainModule()) {
  const sourceOnly = process.argv.includes('--source-only');
  const zip = process.argv.includes('--zip');
  const { findings, sourceFileCount, bundleFileCount, zipFileCount } = await runScan({
    sourceOnly,
    zip,
  });

  if (findings.length > 0) {
    console.error('Security scan failed:\n');
    for (const finding of findings) console.error(`  - ${finding}`);
    process.exit(1);
  }

  if (sourceOnly && !zip) {
    console.log(`Security scan passed (${sourceFileCount} source files; --source-only).`);
  } else if (zip) {
    console.log(
      `Security scan passed (${sourceFileCount} source files, ${bundleFileCount} bundle files, ${zipFileCount} zip archive(s)).`,
    );
  } else {
    console.log(
      `Security scan passed (${sourceFileCount} source files, ${bundleFileCount} bundle files).`,
    );
  }
}
