import { access, readFile, readdir } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
const REMOTE_SCRIPT_TAG_RE = /<script\b[^>]*\bsrc\s*=\s*['"]\s*(?:https?:)?\/\//i;
const CONTENT_SCRIPT_SECRET_RE = /\b(?:anexo-secrets|anexo:sessionKey|aiApiKey)\b/;
const LOCAL_STORAGE_SECRET_WRITE_RE = /storage\.local\.set\s*\([^)]*(?:anexo:sessionKey|aiApiKey)/;

const MANIFEST_REL = '.output/chrome-mv3/manifest.json';

function isSelf(file) {
  const normalized = file.replaceAll('\\', '/');
  return (
    normalized.endsWith('/scripts/scan-forbidden.mjs') ||
    normalized.endsWith('/tests/unit/scan-forbidden.test.ts')
  );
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

function validateExactArrayAllowlist(actual, expected, fieldName, findings) {
  if (!Array.isArray(actual)) {
    findings.push(`${MANIFEST_REL}: "${fieldName}" must be an array`);
    return;
  }
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);

  for (const entry of actual) {
    if (!expectedSet.has(entry)) {
      findings.push(`${MANIFEST_REL}: unexpected "${fieldName}" entry "${entry}"`);
    }
  }
  for (const entry of expected) {
    if (!actualSet.has(entry)) {
      findings.push(`${MANIFEST_REL}: missing required "${fieldName}" entry "${entry}"`);
    }
  }
}

export function validateManifest(manifest) {
  const findings = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    findings.push(`${MANIFEST_REL}: manifest must be a JSON object`);
    return findings;
  }

  validateExactArrayAllowlist(manifest.permissions, EXPECTED_PERMISSIONS, 'permissions', findings);

  if (manifest.optional_permissions !== undefined) {
    if (!Array.isArray(manifest.optional_permissions)) {
      findings.push(`${MANIFEST_REL}: "optional_permissions" must be absent or an empty array`);
    } else if (manifest.optional_permissions.length > 0) {
      for (const perm of manifest.optional_permissions) {
        findings.push(`${MANIFEST_REL}: disallowed optional_permissions entry "${perm}"`);
      }
    }
  }

  validateExactArrayAllowlist(
    manifest.host_permissions,
    EXPECTED_HOST_PERMISSIONS,
    'host_permissions',
    findings,
  );

  validateExactArrayAllowlist(
    manifest.optional_host_permissions,
    EXPECTED_OPTIONAL_HOST_PERMISSIONS,
    'optional_host_permissions',
    findings,
  );

  const allowedContentMatches = new Set(EXPECTED_CONTENT_SCRIPT_MATCHES);
  if (!Array.isArray(manifest.content_scripts) || manifest.content_scripts.length === 0) {
    findings.push(`${MANIFEST_REL}: "content_scripts" must be a non-empty array`);
  } else {
    for (const [index, cs] of manifest.content_scripts.entries()) {
      if (!cs || !Array.isArray(cs.matches) || cs.matches.length === 0) {
        findings.push(
          `${MANIFEST_REL}: content_scripts[${index}].matches must be a non-empty array`,
        );
        continue;
      }
      for (const match of cs.matches) {
        if (!allowedContentMatches.has(match)) {
          findings.push(`${MANIFEST_REL}: unexpected content_scripts[${index}] match "${match}"`);
        }
      }
    }
  }

  const csp = manifest.content_security_policy?.extension_pages;
  if (csp !== EXPECTED_EXTENSION_PAGES_CSP) {
    findings.push(
      `${MANIFEST_REL}: content_security_policy.extension_pages must equal "${EXPECTED_EXTENSION_PAGES_CSP}" (got ${JSON.stringify(csp)})`,
    );
  }

  if (manifest.externally_connectable !== undefined) {
    findings.push(`${MANIFEST_REL}: "externally_connectable" must be absent`);
  }

  if (manifest.web_accessible_resources !== undefined) {
    if (!Array.isArray(manifest.web_accessible_resources)) {
      findings.push(`${MANIFEST_REL}: "web_accessible_resources" must be an array when present`);
    } else {
      for (const [index, entry] of manifest.web_accessible_resources.entries()) {
        const matches = entry?.matches;
        if (!Array.isArray(matches) || matches.length === 0) {
          findings.push(
            `${MANIFEST_REL}: web_accessible_resources[${index}].matches must be a non-empty array`,
          );
          continue;
        }
        for (const match of matches) {
          if (match === '<all_urls>' || !allowedContentMatches.has(match)) {
            findings.push(
              `${MANIFEST_REL}: unexpected web_accessible_resources[${index}] match "${match}"`,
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

export function scanBundleContent(relPath, text) {
  const findings = scanTextForForbidden(relPath, text);
  if (REMOTE_SCRIPT_TAG_RE.test(text)) {
    findings.push(`${relPath}: contains remote <script> tag`);
  }
  if (relPath.includes('content-scripts/') && CONTENT_SCRIPT_SECRET_RE.test(text)) {
    findings.push(`${relPath}: content script references secret storage key`);
  }
  if (LOCAL_STORAGE_SECRET_WRITE_RE.test(text)) {
    findings.push(`${relPath}: writes secret key to storage.local`);
  }
  return findings;
}

async function fileExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function runScan({ rootDir = ROOT, sourceOnly = false } = {}) {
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

  for (const file of sourceFiles) {
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    const rel = relative(rootDir, file).replaceAll('\\', '/');
    findings.push(...scanTextForForbidden(rel, text));
  }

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
      return { findings, sourceFileCount: sourceFiles.length, bundleFileCount };
    }

    let manifest;
    try {
      manifest = JSON.parse(manifestText);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      findings.push(`${MANIFEST_REL}: invalid JSON (${message})`);
      return { findings, sourceFileCount: sourceFiles.length, bundleFileCount };
    }

    findings.push(...validateManifest(manifest));

    const labHtmlPath = join(outDir, 'lab.html');
    if (await fileExists(labHtmlPath)) {
      findings.push(
        '.output/chrome-mv3/lab.html: internal lab entrypoint must not ship in production builds',
      );
    }

    for await (const file of walk(outDir)) {
      const ext = extname(file).toLowerCase();
      if (!BUNDLE_TEXT_EXTENSIONS.has(ext)) continue;
      let text;
      try {
        text = await readFile(file, 'utf8');
      } catch {
        continue;
      }
      bundleFileCount += 1;
      const rel = relative(rootDir, file).replaceAll('\\', '/');
      findings.push(...scanBundleContent(rel, text));
    }
  }

  return { findings, sourceFileCount: sourceFiles.length, bundleFileCount };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}

if (isMainModule()) {
  const sourceOnly = process.argv.includes('--source-only');
  const { findings, sourceFileCount, bundleFileCount } = await runScan({ sourceOnly });

  if (findings.length > 0) {
    console.error('Security scan failed:\n');
    for (const finding of findings) console.error(`  - ${finding}`);
    process.exit(1);
  }

  if (sourceOnly) {
    console.log(`Security scan passed (${sourceFileCount} source files; --source-only).`);
  } else {
    console.log(
      `Security scan passed (${sourceFileCount} source files, ${bundleFileCount} bundle files).`,
    );
  }
}
