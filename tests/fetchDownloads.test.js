// Regression (H2 + Batch D D7): a missing APK used to only warn, so a
// deploy could ship manifest android:false with a dead download. Both
// installers are now strict in CI/Pages and always magic-byte
// validated; manifest.json records what actually landed.
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { hasMagic, strictness } from '../scripts/fetch-downloads.mjs';

const script = fileURLToPath(new URL('../scripts/fetch-downloads.mjs', import.meta.url));
const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64)]);
const apk = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)]);
const html = Buffer.from('<!doctype html><title>Not found</title>');

describe('magic bytes + strictness', () => {
  it('accepts MZ/PK and rejects HTML', () => {
    expect(hasMagic(exe, 'exe')).toBe(true);
    expect(hasMagic(apk, 'apk')).toBe(true);
    expect(hasMagic(html, 'exe')).toBe(false);
    expect(hasMagic(html, 'apk')).toBe(false);
    expect(hasMagic(Buffer.from('MZ'), 'exe')).toBe(false);
  });
  it('both installers strict in CI/Pages, fail-soft only locally', () => {
    expect(strictness({})).toEqual({ exe: false, apk: false });
    expect(strictness({ CI: 'true' })).toEqual({ exe: true, apk: true });
    expect(strictness({ CF_PAGES: '1' })).toEqual({ exe: true, apk: true });
    expect(strictness({ DUET_DOWNLOADS_STRICT: '1' })).toEqual({ exe: true, apk: true });
    expect(strictness({ CI: 'false', DUET_DOWNLOADS_STRICT: '0' })).toEqual({ exe: false, apk: false });
  });
});

let server;
afterEach(() => server?.close());

// Serves latest.json + release API pointing back at itself; `files` maps
// /setup.exe and /app.apk to Buffers (absent = 404, assets omitted if no apk).
async function run({ files = {}, env = {} }) {
  server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    if (req.url === '/latest.json') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({
        version: '9.9.9',
        platforms: { 'windows-x86_64': { url: `${base}/setup.exe` } },
      }));
    }
    if (req.url === '/release') {
      res.setHeader('content-type', 'application/json');
      const assets = files.apk ? [{ name: 'Duet.apk', browser_download_url: `${base}/app.apk` }] : [];
      if (files.exe) assets.push({ name: 'setup.exe', browser_download_url: base + '/setup.exe',
        size: files.exe.length, digest: 'sha256:' + createHash('sha256').update(files.exe).digest('hex') });
      return res.end(JSON.stringify({ tag_name: 'v9.9.9', assets }));
    }
    const body = req.url === '/setup.exe' ? files.exe : req.url === '/app.apk' ? files.apk : null;
    if (!body) { res.statusCode = 404; return res.end(html); }
    return res.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'duet-downloads-'));
  const result = await new Promise((resolve) => {
    execFile(process.execPath, [script], {
      cwd,
      env: {
        PATH: process.env.PATH,
        DUET_LATEST_JSON_URL: `${base}/latest.json`,
        DUET_RELEASES_API_URL: `${base}/release`,
        ...env,
      },
    }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
  });
  const out = path.join(cwd, 'public', 'downloads');
  const manifest = JSON.parse(await readFile(path.join(out, 'manifest.json'), 'utf8'));
  const exists = async (file) => stat(path.join(out, file)).then(() => true, () => false);
  return { ...result, manifest, exists };
}

describe('fetch-downloads end to end', () => {
  it('fetches both installers and writes a full manifest', async () => {
    const r = await run({ files: { exe, apk }, env: { CI: 'true' } });
    expect(r.code).toBe(0);
    expect(r.manifest).toEqual({ windows: true, android: true, androidUrl: '/downloads/Duet.apk' });
    expect(await r.exists('Duet-Setup.exe')).toBe(true);
    expect(await r.exists('Duet.apk')).toBe(true);
  });

  it('missing APK fails a CI/Pages build instead of shipping android:false', async () => {
    const r = await run({ files: { exe }, env: { CF_PAGES: '1' } });
    expect(r.code).toBe(1);
    expect(r.manifest).toEqual({ windows: true, android: false });
    expect(r.stderr).toContain('FAILED: Android APK');
    expect(await r.exists('Duet.apk')).toBe(false);
  });

  it('missing APK is fail-soft only for a local build', async () => {
    const r = await run({ files: { exe } });
    expect(r.code).toBe(0);
    expect(r.manifest).toEqual({ windows: true, android: false });
    expect(r.stderr).toContain('WARNING: Android APK unavailable');
  });

  it('missing APK fails under DUET_DOWNLOADS_STRICT=1', async () => {
    const r = await run({ files: { exe }, env: { DUET_DOWNLOADS_STRICT: '1' } });
    expect(r.code).toBe(1);
    expect(r.manifest).toEqual({ windows: true, android: false });
    expect(r.stderr).toContain('FAILED: Android APK');
  });

  it('HTML served as the APK is rejected, never written', async () => {
    const r = await run({ files: { exe, apk: html }, env: { DUET_DOWNLOADS_STRICT: '1' } });
    expect(r.code).toBe(1);
    expect(r.manifest.android).toBe(false);
    expect(await r.exists('Duet.apk')).toBe(false);
  });

  it('missing/invalid exe fails in CI but is fail-soft locally', async () => {
    const ci = await run({ files: { exe: html, apk }, env: { CI: 'true' } });
    expect(ci.code).toBe(1);
    expect(ci.manifest).toEqual({ windows: false, android: true, androidUrl: '/downloads/Duet.apk' });
    expect(await ci.exists('Duet-Setup.exe')).toBe(false);
    const local = await run({ files: { apk } });
    expect(local.code).toBe(0);
    expect(local.manifest).toEqual({ windows: false, android: true, androidUrl: '/downloads/Duet.apk' });
    expect(local.stderr).toContain('WARNING: Windows installer unavailable');
  });
});
