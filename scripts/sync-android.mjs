import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const root = process.cwd();
const distDownloads = path.join(root, 'dist', 'downloads');

console.log('[android:sync] Building web bundle…');
execSync('npm run build', { stdio: 'inherit', cwd: root });

// Exclude desktop installer assets & download manifests from APK bundle to keep size down.
if (fs.existsSync(distDownloads)) {
  console.log('[android:sync] Removing desktop-only dist/downloads from APK assets…');
  fs.rmSync(distDownloads, { recursive: true, force: true });
}

console.log('[android:sync] Syncing Capacitor Android project…');
execSync('npx cap sync android', { stdio: 'inherit', cwd: root });
