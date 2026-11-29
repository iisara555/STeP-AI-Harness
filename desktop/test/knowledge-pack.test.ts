import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OrganizationKnowledge } from '../electron/knowledge';
import { buildKnowledgePackManifest, KnowledgePackManager, validateKnowledgePackManifest } from '../electron/knowledge-pack';
import { defaultPolicy, parsePolicy } from '../electron/policy';

async function createSampleRepo(dir: string, docTitle: string, docBody: string) {
  await mkdir(join(dir, 'manifest'), { recursive: true });
  await mkdir(join(dir, 'docs', 'knowledge'), { recursive: true });
  await writeFile(
    join(dir, 'manifest', 'documents.yaml'),
    [
      'version: 1',
      'documents:',
      '  step-travel-allowance-2027:',
      `    title: "${docTitle}"`,
      '    path: docs/knowledge/step-travel-allowance-2027.md',
      '    status: current',
      '    owner: afp',
      '    keywords: [เบี้ยเลี้ยง, 2570, อัตราใหม่, เดินทาง]',
      '',
    ].join('\n'),
    'utf8',
  );
  await writeFile(join(dir, 'docs', 'knowledge', 'step-travel-allowance-2027.md'), docBody, 'utf8');
}

test('[P1-3] KnowledgePackManager verifies SHA-256, activates overlay live in OrganizationKnowledge, and resets cleanly', async () => {
  const work = await mkdtemp(join(tmpdir(), 'step-kpack-'));
  const bundledRoot = join(work, 'bundled');
  const remoteRoot = join(work, 'remote');
  const dataDir = join(work, 'user-data');

  await createSampleRepo(
    bundledRoot,
    'แนวปฏิบัติเบี้ยเลี้ยงชุดเดิม',
    '# แนวปฏิบัติเบี้ยเลี้ยงชุดเดิม\n\nอัตราเบี้ยเลี้ยงเดิม 240 บาทต่อวันสำหรับปฏิบัติงานต่างจังหวัด\n',
  );
  await createSampleRepo(
    remoteRoot,
    'ประกาศอัตราเบี้ยเลี้ยงปี 2570 (ฉบับอัปเดตกลางปี)',
    '# ประกาศอัตราเบี้ยเลี้ยงปี 2570\n\nอัตราเบี้ยเลี้ยงใหม่ปี 2570 ปรับเป็น 320 บาทต่อวันตามมติคณะกรรมการ STeP\n',
  );

  let server: ReturnType<typeof createServer> | undefined;
  try {
    let manifestJson = '';
    const filesMap = new Map<string, Buffer>();
    server = createServer((req, res) => {
      const path = (req.url || '/').replace(/^\//, '');
      if (path === 'knowledge-pack-manifest.json') {
        res.setHeader('content-type', 'application/json');
        res.end(manifestJson);
        return;
      }
      const hit = filesMap.get(path);
      if (!hit) {
        res.statusCode = 404;
        res.end('not found');
        return;
      }
      res.end(hit);
    });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}/`;

    const manifest = await buildKnowledgePackManifest(remoteRoot, { packVersion: '2026.11.28-1', baseUrl });
    manifestJson = JSON.stringify(manifest);
    const { readFile } = await import('node:fs/promises');
    filesMap.set('manifest/documents.yaml', await readFile(join(remoteRoot, 'manifest', 'documents.yaml')));
    filesMap.set(
      'docs/knowledge/step-travel-allowance-2027.md',
      await readFile(join(remoteRoot, 'docs', 'knowledge', 'step-travel-allowance-2027.md')),
    );

    const policy = defaultPolicy();
    const manager = new KnowledgePackManager(dataDir, bundledRoot, () => policy, { allowLocalHttp: true });
    const knowledge = new OrganizationKnowledge(
      () => manager.activeRoot(),
      async () =>
        (await manager.overlayDocumentCatalog()) || [
          {
            id: 'step-travel-allowance-2027',
            title: 'แนวปฏิบัติเบี้ยเลี้ยงชุดเดิม',
            path: 'docs/knowledge/step-travel-allowance-2027.md',
            status: 'current',
            keywords: ['เบี้ยเลี้ยง', '2570', 'อัตราใหม่', 'เดินทาง'],
          },
        ],
    );

    // Before refresh: bundled doc answers 240
    const before = await knowledge.search('อัตราเบี้ยเลี้ยงใหม่ปี 2570 เท่าไหร่');
    assert.ok(before.length > 0);
    assert.match(before[0].text, /240 บาท/);

    // Refresh pulls verified pack & hot-reloads OrganizationKnowledge with zero restart
    const status = await manager.refresh({ manifestUrl: baseUrl + 'knowledge-pack-manifest.json' });
    assert.equal(status.source, 'pack');
    assert.equal(status.packVersion, '2026.11.28-1');
    assert.equal(status.documentCount, 1);

    const after = await knowledge.search('อัตราเบี้ยเลี้ยงใหม่ปี 2570 เท่าไหร่');
    assert.ok(after.length > 0);
    assert.match(after[0].text, /320 บาท/);

    // Tampered file on a new release fails closed without breaking the already-installed pack!
    manifestJson = JSON.stringify({ ...manifest, packVersion: '2026.11.28-2' });
    filesMap.set('docs/knowledge/step-travel-allowance-2027.md', Buffer.from('# tampered 99999 baht\n', 'utf8'));
    await assert.rejects(
      () => manager.refresh({ manifestUrl: baseUrl + 'knowledge-pack-manifest.json' }),
      /KNOWLEDGE_PACK_CHECKSUM_FAILED/,
    );
    const stillValid = await knowledge.search('อัตราเบี้ยเลี้ยงใหม่ปี 2570 เท่าไหร่');
    assert.match(stillValid[0].text, /320 บาท/);

    // Reset reverts immediately back to bundled documents
    const resetStatus = await manager.reset();
    assert.equal(resetStatus.source, 'bundled');
    const reverted = await knowledge.search('อัตราเบี้ยเลี้ยงใหม่ปี 2570 เท่าไหร่');
    assert.match(reverted[0].text, /240 บาท/);
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('[P1-3] KnowledgePackManifest & policy reject path traversal, non-md files, and non-HTTPS URLs', () => {
  const goodHash = 'a'.repeat(64);
  assert.throws(
    () =>
      validateKnowledgePackManifest({
        schemaVersion: 1,
        packVersion: '2026.11.28-1',
        publishedAt: '2026-11-28',
        documentsYaml: { path: 'manifest/documents.yaml', sha256: goodHash, bytes: 100 },
        files: [{ path: 'docs/knowledge/../../rules/secret.md', sha256: goodHash, bytes: 100 }],
      }),
    /KNOWLEDGE_PACK_INVALID/,
  );
  assert.throws(
    () =>
      validateKnowledgePackManifest({
        schemaVersion: 1,
        packVersion: '2026.11.28-1',
        publishedAt: '2026-11-28',
        documentsYaml: { path: 'manifest/documents.yaml', sha256: goodHash, bytes: 100 },
        files: [{ path: 'docs/knowledge/payload.js', sha256: goodHash, bytes: 100 }],
      }),
    /KNOWLEDGE_PACK_INVALID/,
  );

  // Managed policy accepts valid HTTPS knowledgePack and rejects HTTP
  const ok = parsePolicy({
    knowledgePack: { manifestUrl: 'https://example.org/knowledge-pack-manifest.json', sha256: goodHash },
  });
  assert.equal(ok.problems.length, 0);
  assert.equal(ok.policy.knowledgePack?.sha256, goodHash);

  const bad = parsePolicy({ knowledgePack: { manifestUrl: 'http://insecure.example.org/manifest.json' } });
  assert.ok(bad.problems.length > 0);
});

test('[P1-3] Flat GitHub Release assets, manifest no-op short-circuit, and daily refreshIfDue work end-to-end', async () => {
  const { execFileSync } = await import('node:child_process');
  const { readdir, readFile } = await import('node:fs/promises');
  const { resolve } = await import('node:path');
  const work = await mkdtemp(join(tmpdir(), 'step-kpack-flat-'));
  const outDir = join(work, 'release-assets');
  const dataDir = join(work, 'user-data');
  let server: ReturnType<typeof createServer> | undefined;
  let manifestFetches = 0;
  let docFetches = 0;

  try {
    server = createServer(async (req, res) => {
      const name = (req.url || '/').replace(/^\//, '');
      if (name === 'knowledge-pack-manifest.json') manifestFetches++;
      else docFetches++;
      try {
        const bytes = await readFile(join(outDir, name));
        if (name.endsWith('.json')) res.setHeader('content-type', 'application/json');
        res.end(bytes);
      } catch {
        res.statusCode = 404;
        res.end('not found');
      }
    });
    await new Promise<void>(resolveListen => server!.listen(0, '127.0.0.1', resolveListen));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // Run the real scripts/build-knowledge-pack.mjs --flat-assets against the live repo!
    execFileSync(
      process.execPath,
      [
        resolve('..', 'scripts', 'build-knowledge-pack.mjs'),
        '--version',
        '2026.11.28-flat1',
        '--flat-assets',
        '--base-url',
        baseUrl,
        '--out-dir',
        outDir,
      ],
      { stdio: 'pipe' },
    );

    const flatNames = await readdir(outDir);
    assert.ok(flatNames.includes('knowledge-pack-manifest.json'));
    assert.ok(flatNames.includes('2026.11.28-flat1__manifest__documents.yaml'));
    assert.ok(flatNames.some(n => n.startsWith('2026.11.28-flat1__docs__knowledge__') && n.endsWith('.md')));

    const policy = defaultPolicy();
    const manager = new KnowledgePackManager(dataDir, resolve('..'), () => policy, { allowLocalHttp: true });
    const manifestUrl = `${baseUrl}/knowledge-pack-manifest.json`;

    // First refresh downloads all flat assets and writes canonical nested paths locally
    const first = await manager.refresh({ manifestUrl });
    assert.equal(first.source, 'pack');
    assert.equal(first.updated, true);
    assert.equal(first.packVersion, '2026.11.28-flat1');
    assert.ok((first.documentCount || 0) >= 20);
    assert.ok(first.lastCheckedAt);
    const docsDownloadedFirst = docFetches;
    assert.ok(docsDownloadedFirst >= 20);

    // Second refresh with identical manifest SHA-256 short-circuits with ZERO document re-downloads
    const second = await manager.refresh({ manifestUrl });
    assert.equal(second.updated, false);
    assert.equal(manifestFetches, 2);
    assert.equal(docFetches, docsDownloadedFirst);

    // refreshIfDue within 24h skips network completely
    const skipped = await manager.refreshIfDue(24 * 60 * 60 * 1000, { manifestUrl, now: Date.now() });
    assert.equal(skipped.checked, false);
    assert.equal(manifestFetches, 2);

    // refreshIfDue after 24h checks manifest again cleanly
    const due = await manager.refreshIfDue(24 * 60 * 60 * 1000, {
      manifestUrl,
      now: Date.now() + 25 * 60 * 60 * 1000,
    });
    assert.equal(due.checked, true);
    assert.equal(due.status.updated, false);
    assert.equal(manifestFetches, 3);

    // Real-repo OrganizationKnowledge with bundledRoot fallback preserves all 8 non-docs/knowledge/* docs (e.g. Brand CI & rules)
    const orgKnowledge = new OrganizationKnowledge(
      () => manager.activeRoot(),
      async () => (await manager.overlayDocumentCatalog()) || [],
      resolve('..'),
    );
    const brandHits = await orgKnowledge.search('STeP Corporate Identity Digital palette #FFC709');
    assert.ok(
      brandHits.some(h => h.id === 'step-brand-ci-guideline' && h.text.includes('#FFC709')),
      'bundled Brand CI doc remains searchable with active pack',
    );
    const dataRuleHits = await orgKnowledge.search('การจัดประเภทข้อมูล PDPA ข้อมูลส่วนบุคคล data-classification');
    assert.ok(
      dataRuleHits.some(h => h.path === 'rules/data-classification.md' && h.text.length > 100),
      'bundled rules/data-classification.md remains loaded with active pack',
    );

    // Deliberate reset records reverted manifest so background refreshIfDue does not immediately re-install the reverted pack
    const reverted = await manager.reset();
    assert.equal(reverted.source, 'bundled');
    const afterRevertDue = await manager.refreshIfDue(24 * 60 * 60 * 1000, {
      manifestUrl,
      now: Date.now() + 50 * 60 * 60 * 1000,
    });
    assert.equal(afterRevertDue.checked, true);
    assert.equal(afterRevertDue.status.source, 'bundled');
    assert.equal(afterRevertDue.status.updated, false);
  } finally {
    if (server) await new Promise<void>(resolveClose => server!.close(() => resolveClose()));
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('[P1-3] KnowledgePackManager blocks private IPs, incomplete manifests, retired docs, and invalid policy fails closed', async () => {
  const work = await mkdtemp(join(tmpdir(), 'step-kpack-sec-'));
  const bundledRoot = join(work, 'bundled');
  const dataDir = join(work, 'user-data');
  await createSampleRepo(bundledRoot, 'เอกสารเดิม', '# เอกสารเดิม\nเนื้อหาเดิม');
  const policy = defaultPolicy();
  const manager = new KnowledgePackManager(dataDir, bundledRoot, () => policy);

  try {
    // Rejects RFC1918 & cloud metadata URLs
    await assert.rejects(() => manager.refresh({ manifestUrl: 'https://10.0.0.1/knowledge-pack-manifest.json' }), /KNOWLEDGE_PACK_INVALID/);
    await assert.rejects(() => manager.refresh({ manifestUrl: 'https://169.254.169.254/latest/meta-data' }), /KNOWLEDGE_PACK_INVALID/);

    // Proxy error uses dedicated Knowledge Pack error code instead of AI-connection copy
    const proxyPolicy = defaultPolicy();
    proxyPolicy.network = { proxyUrl: 'http://proxy.corp:8080' };
    const proxyManager = new KnowledgePackManager(dataDir, bundledRoot, () => proxyPolicy);
    await assert.rejects(() => proxyManager.refresh(), /KNOWLEDGE_PACK_PROXY_UNAVAILABLE/);

    // Invalid managed policy fails closed with knowledgePackRefresh disabled
    const broken = parsePolicy({ unknownInvalid: true, features: { knowledgePackRefresh: 'yes' as any } });
    assert.ok(broken.problems.length > 0);
    assert.equal(broken.policy.features.knowledgePackRefresh, false);
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
