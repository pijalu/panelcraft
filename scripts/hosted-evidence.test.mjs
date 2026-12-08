// SPDX-License-Identifier: GPL-3.0-only
// Regression test for scripts/hosted-evidence.mjs: the release evidence must
// distinguish "this deployment is wrong" from "these two bundles came from
// different toolchains", and must keep failing on the former from any machine.
//
// Fixture deployments are served from 127.0.0.1, so nothing here reaches the
// network beyond loopback and no real site is touched.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'hosted-evidence.mjs');
const SHA = 'a'.repeat(40);
/** A developer machine: the reported defect was macOS + Node 26 against CI's build. */
const LOCAL = { node: 'v26.14.0', platform: 'darwin', arch: 'arm64' };
/** The runner that builds and deploys the site. */
const CI = { node: 'v24.11.0', platform: 'linux', arch: 'x64' };

const sha256 = (body) => createHash('sha256').update(body).digest('hex');
const roots = [];

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function tempDir(label) {
  const dir = mkdtempSync(join(tmpdir(), `hosted-evidence-${label}-`));
  roots.push(dir);
  return dir;
}

/**
 * Write a bundle-shaped directory. `referenced` lists the files index.html pulls
 * in; `omit` names files that exist but are missing from `build-info.json`.
 */
function bundle(dir, { sha = SHA, toolchain = CI, js = 'served-js', referenced, omit = [] } = {}) {
  const files = {
    'assets/app.js': js,
    'assets/app.css': 'body{}',
    'manifest.webmanifest': '{}',
  };
  const links = referenced ?? Object.keys(files);
  mkdirSync(join(dir, 'assets'), { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  const assets = {};
  for (const [name, body] of Object.entries(files)) {
    if (!omit.includes(name)) assets[name] = sha256(body);
  }
  const refs = links
    .map((name) => (name.endsWith('.js') ? `<script src="${name}"></script>` : `<link rel="${name.endsWith('.css') ? 'stylesheet' : 'manifest'}" href="${name}">`))
    .join('');
  writeFileSync(
    join(dir, 'index.html'),
    `<!doctype html><html><head><meta name="panelcraft-build" content="${sha.slice(0, 7)}">${refs}</head><body></body></html>`,
  );
  const info = {
    schema: 2,
    sha,
    shortSha: sha.slice(0, 7),
    ref: 'main',
    builtAt: '2026-01-01T00:00:00.000Z',
    ...(toolchain === null ? {} : { toolchain }),
    assets,
  };
  writeFileSync(join(dir, 'build-info.json'), JSON.stringify(info, null, 2));
  return dir;
}

/** Serve a directory on loopback. Unknown paths fall back to index.html. */
async function serve(root) {
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://127.0.0.1').pathname;
    const file = path === '/' ? join(root, 'index.html') : join(root, decodeURIComponent(path));
    let body;
    try {
      body = readFileSync(file);
    } catch {
      body = readFileSync(join(root, 'index.html'));
    }
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  return { url, close: () => new Promise((resolve) => server.close(resolve)) };
}

/** Run the evidence script and report its exit code with the printed report. */
function evidence(args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT, ...args], (error, stdout) => {
      resolve({ code: error === null ? 0 : (error.code ?? 1), report: stdout });
    });
  });
}

/** One served deployment plus a local build, checked by one evidence run. */
async function check({ served, local, args = [], tamper }) {
  const site = await serve(served.root);
  try {
    if (tamper !== undefined) writeFileSync(join(served.root, tamper.path), tamper.body);
    return await evidence([
      '--url',
      site.url,
      ...(local === null ? [] : ['--dist', local]),
      '--expect-sha',
      SHA,
      '--out',
      tempDir('out'),
      ...args,
    ]);
  } finally {
    await site.close();
  }
}

test('a local build from another toolchain does not turn a correct deployment into a failure', async () => {
  const served = { root: bundle(tempDir('served'), { js: 'served-js' }) };
  const local = bundle(tempDir('local'), { toolchain: LOCAL, js: 'differently-minified-js' });
  const { code, report } = await check({ served, local });
  assert.equal(code, 0, report);
  assert.match(report, /byte comparison skipped/);
  assert.match(report, /node v24\.11\.0 on linux\/x64/);
  assert.match(report, /node v26\.14\.0 on darwin\/arm64/);
  assert.match(report, /against the served manifest: 3\/3/);
  assert.match(report, /Verdict: PASS/);
});

test('the same toolchain still compares bytes and fails on a differently built bundle', async () => {
  const served = { root: bundle(tempDir('served'), { js: 'served-js' }) };
  const local = bundle(tempDir('local'), { js: 'other-js' });
  const { code, report } = await check({ served, local });
  assert.equal(code, 1, report);
  assert.match(report, /served asset manifest differs from the built one/);
  assert.match(report, /Verdict: FAIL/);
});

test('the same toolchain and the same build passes', async () => {
  const served = { root: bundle(tempDir('served')) };
  const local = bundle(tempDir('local'));
  const { code, report } = await check({ served, local });
  assert.equal(code, 0, report);
  assert.match(report, /byte-identical: 3\/3/);
});

test('a served file that contradicts the deployment own manifest fails from any machine', async () => {
  const served = { root: bundle(tempDir('served'), { js: 'served-js' }) };
  const local = bundle(tempDir('local'), { toolchain: LOCAL });
  const { code, report } = await check({ served, local, tamper: { path: 'assets/app.js', body: 'stale-upload' } });
  assert.equal(code, 1, report);
  assert.match(report, /assets\/app\.js: served hash \w+ ≠ served manifest \w+/);
});

test('a file missing from the deployment own manifest fails', async () => {
  const served = { root: bundle(tempDir('served'), { omit: ['assets/app.css'] }) };
  const local = bundle(tempDir('local'), { toolchain: LOCAL });
  const { code, report } = await check({ served, local });
  assert.equal(code, 1, report);
  assert.match(report, /assets\/app\.css: served but not part of the served manifest/);
});

test('an unexpected revision fails', async () => {
  const served = { root: bundle(tempDir('served'), { sha: 'b'.repeat(40) }) };
  const local = bundle(tempDir('local'), { toolchain: LOCAL });
  const { code, report } = await check({ served, local });
  assert.equal(code, 1, report);
  assert.match(report, /served build sha bbbb/);
});

test('--require-comparable keeps a toolchain difference a failure, as CI demands', async () => {
  const served = { root: bundle(tempDir('served'), { js: 'served-js' }) };
  const local = bundle(tempDir('local'), { toolchain: LOCAL, js: 'other' });
  const { code, report } = await check({ served, local, args: ['--require-comparable'] });
  assert.equal(code, 1, report);
  assert.match(report, /byte comparison skipped/);
  assert.match(report, /Verdict: FAIL/);
});

test('a deployment record without a toolchain is not compared byte-for-byte', async () => {
  const served = { root: bundle(tempDir('served'), { toolchain: null, js: 'served-js' }) };
  const local = bundle(tempDir('local'), { toolchain: LOCAL, js: 'other' });
  const { code, report } = await check({ served, local });
  assert.equal(code, 0, report);
  assert.match(report, /an unrecorded toolchain/);
});

test('no --dist still checks the deployment against its own manifest', async () => {
  const served = { root: bundle(tempDir('served')) };
  const { code, report } = await check({ served, local: null });
  assert.equal(code, 0, report);
  assert.match(report, /no --dist given/);
  assert.match(report, /against the served manifest: 3\/3/);
});
