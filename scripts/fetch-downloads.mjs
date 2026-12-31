// Fetch latest Duet installers into public/downloads/ at website build time,
// so users download from the Duet website itself, never GitHub.
// Source of truth stays GitHub Releases (the desktop updater uses it too,
// invisibly). Cloudflare Pages serves files up to 25 MiB; the Windows
// installer (~15 MB) and Android APK (~9 MB) fit comfortably.
//
// Strictness (Batch D, D7):
// - Both installers are strict in CI/Pages (CF_PAGES / CI /
//   DUET_DOWNLOADS_STRICT=1): a missing/invalid .exe OR .apk fails the
//   deploy instead of shipping manifest android:false / windows:false
//   with a dead download button. Android releases are published
//   routinely now, so the old APK fail-soft only hid broken deploys.
// - Fail-soft locally only (offline rebuilds keep a valid existing
//   file). A fetched file is always magic-byte validated, so HTML can
//   never be served as Duet.apk / Duet-Setup.exe.
// Either way public/downloads/manifest.json records what actually landed
// ({ windows: bool, android: bool }) so the UI can hide a missing download.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const LATEST_JSON = process.env.DUET_LATEST_JSON_URL
  || 'https://github.com/Strange0000/duet/releases/latest/download/latest.json';
const RELEASES_API = process.env.DUET_RELEASES_API_URL
  || 'https://api.github.com/repos/Strange0000/duet/releases/latest';
const RELEASES_LIST_API = process.env.DUET_RELEASES_LIST_API_URL
  || 'https://api.github.com/repos/Strange0000/duet/releases?per_page=30';

// Magic bytes: Windows executables start "MZ"; an APK is a zip ("PK\x03\x04").
const MAGIC = {
  exe: [0x4d, 0x5a],
  apk: [0x50, 0x4b, 0x03, 0x04],
};

export function hasMagic(buf, kind) {
  const magic = MAGIC[kind];
  return Boolean(magic) && buf.length > magic.length
    && magic.every((byte, i) => buf[i] === byte);
}

const enabled = (value) => value !== undefined && !['', '0', 'false'].includes(String(value).toLowerCase());

// Android version for the in-app update check (manifest.androidVersion).
// The release tag tracks the desktop 0.4.x line, NOT the Android 1.0.x
// line, so the version must come from the APK asset name itself
// (e.g. "Duet-1.0.7.apk"). No version in the name -> null, and the app
// honestly reports the latest version as unpublished instead of
// comparing against a wrong number.
export function parseAndroidVersion(assetName) {
  const match = /(\d+\.\d+\.\d+)/.exec(String(assetName ?? ''));
  return match ? match[1] : null;
}

export function strictness(env = process.env) {
  const strict = enabled(env.DUET_DOWNLOADS_STRICT) || enabled(env.CF_PAGES) || enabled(env.CI);
  return { exe: strict, apk: strict };
}

async function download(url, file, kind, outDir, asset) {
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(150000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!hasMagic(buf, kind)) {
    throw new Error(`${file} from ${url} is not a valid ${kind} `
      + `(${buf.length} bytes, starts ${JSON.stringify(buf.subarray(0, 16).toString('utf8'))}) — refusing to serve it`);
  }
  if (buf.length > 25 * 1024 * 1024 || (asset?.size != null && asset.size !== buf.length)) throw new Error('Invalid download size');
  if (asset?.digest && asset.digest !== 'sha256:' + createHash('sha256').update(buf).digest('hex')) throw new Error('Download digest mismatch');
  const target = path.join(outDir, file);
  await writeFile(target + '.part', buf);
  await rename(target + '.part', target);
  console.log(`[downloads] ${file} ${(buf.length / 1048576).toFixed(1)} MB`);
  return buf.length;
}

// A previously fetched, still-valid file counts as present (local rebuilds
// offline); a missing/invalid one does not.
async function existingValid(file, kind, outDir) {
  try { return hasMagic(await readFile(path.join(outDir, file)), kind); }
  catch { return false; }
}

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15000), headers });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

export async function main(env = process.env) {
  const strict = strictness(env);
  const outDir = path.join(process.cwd(), 'public', 'downloads');
  await mkdir(outDir, { recursive: true });
  const manifest = { windows: false, android: false };
  const failures = [];
  const ghToken = env.GITHUB_TOKEN || env.GH_TOKEN || '';
  const ghHeaders = {
    accept: 'application/vnd.github+json',
    'user-agent': 'duet-build',
    ...(ghToken && { authorization: `Bearer ${ghToken}` }),
  };

  const release = await fetchJson(RELEASES_API, ghHeaders).catch(() => null);
  // Windows installer: URL from the updater manifest (always the latest).
  try {
    const latest = await fetchJson(LATEST_JSON);
    const exeUrl = latest?.platforms?.['windows-x86_64']?.url;
    if (!exeUrl) throw new Error('latest.json has no windows-x86_64 url');
    const asset = release?.assets?.find(item => item.browser_download_url === exeUrl);
    if (strict.exe && (!asset?.digest || release.tag_name !== 'v' + latest.version)) throw new Error('Release metadata missing or inconsistent');
    await download(exeUrl, 'Duet-Setup.exe', 'exe', outDir, asset);
    console.log(`[downloads] Windows version ${latest.version}`);
    manifest.windows = true;
  } catch (e) {
    manifest.windows = !strict.exe && await existingValid('Duet-Setup.exe', 'exe', outDir);
    failures.push({ label: 'Windows installer', error: e, strict: strict.exe, present: manifest.windows });
  }

  // Android APK: newest android-v* release (published --latest=false so
  // Windows stays the latest release), fallback latest release asset.
  try {
    let listError = null;
    const releases = await fetchJson(RELEASES_LIST_API, ghHeaders).catch((err) => { listError = err; return []; });
    const androidRel = (Array.isArray(releases) ? releases : [])
      .filter((r) => !r.draft && /^android-v\d+\.\d+\.\d+$/.test(r.tag_name || ''))
      .sort((a, b) => String(b.tag_name).localeCompare(String(a.tag_name), undefined, { numeric: true }))[0];
    const rel = androidRel || release || {};
    const apk = (rel.assets || []).find((a) => a.name?.toLowerCase().endsWith('.apk'));
    if (!apk) {
      const hint = listError ? ` (GitHub API error: ${listError.message})` : '';
      throw new Error(`no *.apk asset on an android-v* GitHub release${hint} — publish one `
        + '(see DESKTOP.md "Website downloads")');
    }
    await download(apk.browser_download_url, 'Duet.apk', 'apk', outDir, apk);
    manifest.android = true;
    // In-app update check fields: where the APK lives on this site and
    // which Android version it is (from the asset name, see above).
    manifest.androidUrl = '/downloads/Duet.apk';
    const androidVersion = parseAndroidVersion(apk.name);
    if (androidVersion) manifest.androidVersion = androidVersion;
    else console.warn(`[downloads] WARNING: APK asset "${apk.name}" has no x.y.z version in its name — `
      + 'in-app update check will report the latest version as unpublished. '
      + 'Name the asset like Duet-1.0.7.apk to fix this.');
  } catch (e) {
    manifest.android = !strict.apk && await existingValid('Duet.apk', 'apk', outDir);
    failures.push({ label: 'Android APK', error: e, strict: strict.apk, present: manifest.android });
  }

  await writeFile(path.join(outDir, 'manifest.json'), JSON.stringify(manifest) + '\n');
  console.log(`[downloads] manifest.json ${JSON.stringify(manifest)}`);

  let fatal = false;
  for (const { label, error, strict: isStrict, present } of failures) {
    if (present) {
      console.warn(`[downloads] WARNING: ${label} fetch failed (${error.message}); keeping existing valid file.`);
    } else if (isStrict) {
      console.error(`[downloads] FAILED: ${label}: ${error.message}`);
      fatal = true;
    } else {
      console.warn(`[downloads] WARNING: ${label} unavailable: ${error.message}`);
    }
  }
  if (fatal) process.exitCode = 1;
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    // Unexpected failure (e.g. cannot write public/downloads).
    const strict = strictness();
    if (strict.exe || strict.apk) { console.error(`[downloads] FAILED: ${e.message}`); process.exit(1); }
    console.warn(`[downloads] Skipped (offline/local): ${e.message}`);
  });
}
