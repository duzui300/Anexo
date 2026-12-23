// @vitest-environment node
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error ESM script without .d.ts declaration file
import * as scanner from '../../scripts/scan-forbidden.mjs';

interface ScanResult {
  findings: string[];
  sourceFileCount: number;
  bundleFileCount: number;
}

interface ScannerModule {
  EXPECTED_CONTENT_SCRIPT_MATCHES: string[];
  EXPECTED_EXTENSION_PAGES_CSP: string;
  EXPECTED_HOST_PERMISSIONS: string[];
  EXPECTED_HTML_ENTRYPOINTS: string[];
  EXPECTED_OPTIONAL_HOST_PERMISSIONS: string[];
  EXPECTED_PERMISSIONS: string[];
  validateManifest: (manifest: unknown) => string[];
  scanTextForForbidden: (relPath: string, text: string) => string[];
  scanSourceContent: (relPath: string, text: string) => string[];
  scanBundleContent: (relPath: string, text: string) => string[];
  runScan: (options?: { rootDir?: string; sourceOnly?: boolean }) => Promise<ScanResult>;
}

const {
  EXPECTED_CONTENT_SCRIPT_MATCHES,
  EXPECTED_EXTENSION_PAGES_CSP,
  EXPECTED_HOST_PERMISSIONS,
  EXPECTED_HTML_ENTRYPOINTS,
  EXPECTED_OPTIONAL_HOST_PERMISSIONS,
  EXPECTED_PERMISSIONS,
  validateManifest,
  scanSourceContent,
  scanBundleContent,
  runScan,
} = scanner as unknown as ScannerModule;

function makeValidManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    manifest_version: 3,
    name: 'Anexo',
    version: '0.4.2',
    permissions: [...EXPECTED_PERMISSIONS],
    host_permissions: [...EXPECTED_HOST_PERMISSIONS],
    optional_host_permissions: [...EXPECTED_OPTIONAL_HOST_PERMISSIONS],
    content_scripts: [
      {
        matches: [...EXPECTED_CONTENT_SCRIPT_MATCHES],
        js: ['content-scripts/chatgpt.js'],
      },
    ],
    content_security_policy: {
      extension_pages: EXPECTED_EXTENSION_PAGES_CSP,
    },
    ...overrides,
  };
}

const tempDirs: string[] = [];

async function makeTempProject(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'anexo-scan-'));
  tempDirs.push(dir);
  await mkdir(join(dir, 'src'), { recursive: true });
  await writeFile(join(dir, 'src', 'index.ts'), 'export const ok = true;\n');
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('validateManifest', () => {
  it('accepts a valid production manifest', () => {
    expect(validateManifest(makeValidManifest())).toEqual([]);
  });

  it('rejects extra or missing permissions', () => {
    const extra = validateManifest(makeValidManifest({ permissions: ['storage', 'tabs'] }));
    expect(extra.some((f) => f.includes('unexpected "permissions" entry "tabs"'))).toBe(true);

    const missing = validateManifest(makeValidManifest({ permissions: [] }));
    expect(missing.some((f) => f.includes('missing required "permissions" entry "storage"'))).toBe(
      true,
    );
  });

  it('rejects non-empty optional_permissions', () => {
    const findings = validateManifest(makeValidManifest({ optional_permissions: ['tabs'] }));
    expect(findings.some((f) => f.includes('disallowed optional_permissions entry "tabs"'))).toBe(
      true,
    );
  });

  it('rejects leaked E2E host_permissions and wildcards', () => {
    const findings = validateManifest(
      makeValidManifest({
        host_permissions: [...EXPECTED_HOST_PERMISSIONS, 'http://127.0.0.1/*'],
      }),
    );
    expect(
      findings.some((f) => f.includes('unexpected "host_permissions" entry "http://127.0.0.1/*"')),
    ).toBe(true);
  });

  it('rejects unexpected optional_host_permissions', () => {
    const findings = validateManifest(
      makeValidManifest({
        optional_host_permissions: [...EXPECTED_OPTIONAL_HOST_PERMISSIONS, '<all_urls>'],
      }),
    );
    expect(
      findings.some((f) => f.includes('unexpected "optional_host_permissions" entry "<all_urls>"')),
    ).toBe(true);
  });

  it('rejects leaked E2E localhost origins in content_scripts', () => {
    const findings = validateManifest(
      makeValidManifest({
        content_scripts: [
          {
            matches: [
              ...EXPECTED_CONTENT_SCRIPT_MATCHES,
              'http://localhost:4173/*',
              'http://127.0.0.1:4173/*',
            ],
            js: ['content-scripts/chatgpt.js'],
          },
        ],
      }),
    );
    expect(findings.some((f) => f.includes('http://localhost:4173/*'))).toBe(true);
    expect(findings.some((f) => f.includes('http://127.0.0.1:4173/*'))).toBe(true);
  });

  it('rejects legacy or weakened extension_pages CSP', () => {
    const findings = validateManifest(
      makeValidManifest({
        content_security_policy: {
          extension_pages: "script-src 'self'; object-src 'self'",
        },
      }),
    );
    expect(findings.some((f) => f.includes('content_security_policy.extension_pages'))).toBe(true);
  });

  it('rejects externally_connectable', () => {
    const findings = validateManifest(
      makeValidManifest({
        externally_connectable: { matches: ['https://example.com/*'] },
      }),
    );
    expect(findings.some((f) => f.includes('"externally_connectable" must be absent'))).toBe(true);
  });

  it('rejects broad web_accessible_resources and allows ChatGPT-only matches', () => {
    const bad = validateManifest(
      makeValidManifest({
        web_accessible_resources: [{ resources: ['foo.js'], matches: ['<all_urls>'] }],
      }),
    );
    expect(bad.some((f) => f.includes('web_accessible_resources[0] match "<all_urls>"'))).toBe(
      true,
    );

    const ok = validateManifest(
      makeValidManifest({
        web_accessible_resources: [{ resources: ['foo.js'], matches: ['https://chatgpt.com/*'] }],
      }),
    );
    expect(ok).toEqual([]);
  });

  it('rejects content_scripts with all_frames not false/omitted', () => {
    const enabled = validateManifest(
      makeValidManifest({
        content_scripts: [
          {
            matches: [...EXPECTED_CONTENT_SCRIPT_MATCHES],
            js: ['content-scripts/chatgpt.js'],
            all_frames: true,
          },
        ],
      }),
    );
    expect(enabled.some((f) => f.includes('content_scripts[0].all_frames'))).toBe(true);

    const explicitFalse = validateManifest(
      makeValidManifest({
        content_scripts: [
          {
            matches: [...EXPECTED_CONTENT_SCRIPT_MATCHES],
            js: ['content-scripts/chatgpt.js'],
            all_frames: false,
          },
        ],
      }),
    );
    expect(explicitFalse).toEqual([]);
  });

  it('rejects content_scripts with world not ISOLATED/omitted', () => {
    const mainWorld = validateManifest(
      makeValidManifest({
        content_scripts: [
          {
            matches: [...EXPECTED_CONTENT_SCRIPT_MATCHES],
            js: ['content-scripts/chatgpt.js'],
            world: 'MAIN',
          },
        ],
      }),
    );
    expect(mainWorld.some((f) => f.includes('content_scripts[0].world'))).toBe(true);

    const isolatedWorld = validateManifest(
      makeValidManifest({
        content_scripts: [
          {
            matches: [...EXPECTED_CONTENT_SCRIPT_MATCHES],
            js: ['content-scripts/chatgpt.js'],
            world: 'ISOLATED',
          },
        ],
      }),
    );
    expect(isolatedWorld).toEqual([]);
  });

  it('rejects manifest.sandbox and content_security_policy.sandbox', () => {
    const withSandbox = validateManifest(
      makeValidManifest({
        sandbox: { pages: ['sandbox.html'] },
      }),
    );
    expect(withSandbox.some((f) => f.includes('"sandbox" must be absent'))).toBe(true);

    const withCspSandbox = validateManifest(
      makeValidManifest({
        content_security_policy: {
          extension_pages: EXPECTED_EXTENSION_PAGES_CSP,
          sandbox: "sandbox allow-scripts; script-src 'self'",
        },
      }),
    );
    expect(
      withCspSandbox.some((f) => f.includes('"content_security_policy.sandbox" must be absent')),
    ).toBe(true);
  });
});

describe('scanSourceContent', () => {
  it('rejects any storage.local reference in src/platform/secrets.ts', () => {
    const findings = scanSourceContent(
      'src/platform/secrets.ts',
      'await browser.storage.local.get("foo");',
    );
    expect(
      findings.some((f) => f.includes('secrets module must not reference storage.local')),
    ).toBe(true);
  });

  it('allows legitimate storage.local usage outside secrets.ts', () => {
    const findings = scanSourceContent(
      'src/data/db-service.ts',
      'await browser.storage.local.set({ [DB_KEY]: validated });',
    );
    expect(findings).toEqual([]);
  });

  it('rejects storage.local.set calls referencing secret keys in src/', () => {
    for (const keyExpr of [
      '{ [SESSION_SECRET_KEY]: trimmed }',
      '{ [API_KEY_ENTRY]: key }',
      "{ 'anexo:sessionKey': key }",
      '{ aiApiKey: key }',
    ]) {
      const findings = scanSourceContent(
        'src/background/index.ts',
        `await browser.storage.local.set(${keyExpr});`,
      );
      expect(findings.some((f) => f.includes('writes secret key to storage.local'))).toBe(true);
    }
  });

  it('flags dangerous DOM and eval sinks in src/ without false positives on React dangerouslySetInnerHTML', () => {
    expect(
      scanSourceContent('src/a.ts', 'const x = eval(input);').some((f) => f.includes('eval(')),
    ).toBe(true);
    expect(
      scanSourceContent('src/a.ts', 'const fn = new Function("return 1");').some((f) =>
        f.includes('new Function('),
      ),
    ).toBe(true);
    expect(
      scanSourceContent('src/a.ts', 'el.innerHTML = html;').some((f) => f.includes('innerHTML')),
    ).toBe(true);
    expect(
      scanSourceContent('src/a.ts', 'el.outerHTML = html;').some((f) => f.includes('outerHTML')),
    ).toBe(true);
    expect(
      scanSourceContent('src/a.ts', 'document.write("<p>hi</p>");').some((f) =>
        f.includes('document.write'),
      ),
    ).toBe(true);

    expect(
      scanSourceContent(
        'src/ui/Markdown.tsx',
        '<div dangerouslySetInnerHTML={{ __html: html }} />',
      ),
    ).toEqual([]);
  });
});

describe('scanBundleContent', () => {
  it('flags forbidden strings in compiled bundles', () => {
    const findings = scanBundleContent(
      '.output/chrome-mv3/background.js',
      'const url = "https://api.gptmaster.app/v1";',
    );
    expect(findings.some((f) => f.includes('api.gptmaster.app'))).toBe(true);
  });

  it('flags remote script tags in built HTML or JS', () => {
    const findings = scanBundleContent(
      '.output/chrome-mv3/options.html',
      '<script src="https://cdn.example.com/app.js"></script>',
    );
    expect(findings.some((f) => f.includes('remote <script> tag'))).toBe(true);
  });

  it('flags secret storage regressions in content scripts and storage.local writes', () => {
    const csFindings = scanBundleContent(
      '.output/chrome-mv3/content-scripts/chatgpt.js',
      'const db = indexedDB.open("anexo-secrets");',
    );
    expect(csFindings.some((f) => f.includes('secret storage key'))).toBe(true);

    const localFindings = scanBundleContent(
      '.output/chrome-mv3/background.js',
      'chrome.storage.local.set({ aiApiKey: key });',
    );
    expect(localFindings.some((f) => f.includes('writes secret key to storage.local'))).toBe(true);
  });
});

describe('runScan', () => {
  it('fails closed when built manifest is missing', async () => {
    const dir = await makeTempProject();
    const result = await runScan({ rootDir: dir });
    expect(result.findings.some((f) => f.includes('missing or unreadable'))).toBe(true);
  });

  it('allows missing manifest when sourceOnly is true', async () => {
    const dir = await makeTempProject();
    const result = await runScan({ rootDir: dir, sourceOnly: true });
    expect(result.findings).toEqual([]);
    expect(result.sourceFileCount).toBe(1);
    expect(result.bundleFileCount).toBe(0);
  });

  it('fails closed when built manifest contains malformed JSON', async () => {
    const dir = await makeTempProject();
    const outDir = join(dir, '.output', 'chrome-mv3');
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'manifest.json'), '{not valid json');

    const result = await runScan({ rootDir: dir });
    expect(result.findings.some((f) => f.includes('invalid JSON'))).toBe(true);
  });

  it('fails when unexpected HTML files are present in production build output', async () => {
    const dir = await makeTempProject();
    const outDir = join(dir, '.output', 'chrome-mv3');
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'manifest.json'), JSON.stringify(makeValidManifest()));
    for (const html of EXPECTED_HTML_ENTRYPOINTS) {
      await writeFile(join(outDir, html), '<!doctype html><html></html>');
    }
    await writeFile(join(outDir, 'lab.html'), '<!doctype html><html></html>');
    await writeFile(join(outDir, 'debug.html'), '<!doctype html><html></html>');

    const result = await runScan({ rootDir: dir });
    expect(result.findings.some((f) => f.includes('lab.html'))).toBe(true);
    expect(result.findings.some((f) => f.includes('debug.html'))).toBe(true);
  });

  it('fails when expected HTML entrypoints are missing from production build output', async () => {
    const dir = await makeTempProject();
    const outDir = join(dir, '.output', 'chrome-mv3');
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'manifest.json'), JSON.stringify(makeValidManifest()));
    await writeFile(join(outDir, 'options.html'), '<!doctype html><html></html>');

    const result = await runScan({ rootDir: dir });
    expect(result.findings.some((f) => f.includes('popup.html') && f.includes('missing'))).toBe(
      true,
    );
    expect(result.findings.some((f) => f.includes('welcome.html') && f.includes('missing'))).toBe(
      true,
    );
  });

  it('flags source sink regressions during runScan', async () => {
    const dir = await makeTempProject();
    await writeFile(join(dir, 'src', 'bad.ts'), 'export const run = (s: string) => eval(s);\n');

    const result = await runScan({ rootDir: dir, sourceOnly: true });
    expect(result.findings.some((f) => f.includes('src/bad.ts') && f.includes('eval('))).toBe(true);
  });

  it('passes on a clean production build and reports scanned file counts', async () => {
    const dir = await makeTempProject();
    const outDir = join(dir, '.output', 'chrome-mv3');
    await mkdir(join(outDir, 'content-scripts'), { recursive: true });
    await writeFile(join(outDir, 'manifest.json'), JSON.stringify(makeValidManifest()));
    for (const html of EXPECTED_HTML_ENTRYPOINTS) {
      await writeFile(join(outDir, html), '<!doctype html><html></html>');
    }
    await writeFile(join(outDir, 'background.js'), 'console.log("ok");\n');
    await writeFile(join(outDir, 'content-scripts', 'chatgpt.js'), 'console.log("ok");\n');

    const result = await runScan({ rootDir: dir });
    expect(result.findings).toEqual([]);
    expect(result.sourceFileCount).toBe(1);
    expect(result.bundleFileCount).toBe(6);
  });
});
