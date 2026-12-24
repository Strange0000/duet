// Fetch latest Duet installers into public/downloads/ at website build time,
// so users download from the Duet website itself, never GitHub.
// Source of truth stays GitHub Releases (the desktop updater uses it too,
// invisibly). Cloudflare Pages serves files up to 25 MiB; the Windows
// installer (~15 MB) and Android APK (~9 MB) fit comfortably.
// Fail-soft locally (offline dev still builds); strict in CI/Pages builds
// (CF_PAGES / CI / DUET_DOWNLOADS_STRICT=1) so a broken download fails loudly.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const strict = Boolean(process.env.CF_PAGES || process.env.CI || process.env.DUET_DOWNLOADS_STRICT);
const outDir = path.join(process.cwd(), 'public', 'downloads');
const LATEST_JSON = 'https://github.com/Strange0000/duet/releases/latest/download/latest.json';
const RELEASES_API = 'https://api.github.com/repos/Strange0000/duet/releases/latest';

async function download(url, file) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(path.join(outDir, file), buf);
  console.log(`[downloads] ${file} ${(buf.length / 1048576).toFixed(1)} MB`);
  return buf.length;
}

async function main() {
  await mkdir(outDir, { recursive: true });
  // Windows installer: URL from the updater manifest (always the latest).
  const manifest = await (await fetch(LATEST_JSON, { redirect: 'follow' })).json();
  const exeUrl = manifest?.platforms?.['windows-x86_64']?.url;
  if (!exeUrl) throw new Error('latest.json has no windows-x86_64 url');
  await download(exeUrl, 'Duet-Setup.exe');
  console.log(`[downloads] Windows version ${manifest.version}`);

  // Android APK: latest release asset ending .apk, if one is published.
  try {
    const rel = await (await fetch(RELEASES_API, { headers: { accept: 'application/vnd.github+json' } })).json();
    const apk = (rel.assets || []).find((a) => a.name.toLowerCase().endsWith('.apk'));
    if (apk) await download(apk.browser_download_url, 'Duet.apk');
    else console.warn('[downloads] No APK asset on latest release yet — Android button will 404 until one is published.');
  } catch (e) {
    console.warn(`[downloads] APK fetch skipped: ${e.message}`);
  }
}

main().catch((e) => {
  if (strict) { console.error(`[downloads] FAILED: ${e.message}`); process.exit(1); }
  console.warn(`[downloads] Skipped (offline/local): ${e.message}`);
});
