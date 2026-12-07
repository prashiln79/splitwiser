import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEBSITE_ROOT = path.resolve(__dirname, '..');
const BROWSER_DIST = path.join(WEBSITE_ROOT, 'dist', 'tapit-web', 'browser');

function copyIfExists(srcRel, destRel) {
  const srcPath = path.join(BROWSER_DIST, srcRel);
  const destPath = path.join(BROWSER_DIST, destRel);
  if (!fs.existsSync(srcPath)) {
    console.warn(`[postbuild] Skipping missing source: ${srcRel}`);
    return false;
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(srcPath, destPath);
  console.log(`[postbuild] Copied ${srcRel} -> ${destRel}`);
  return true;
}

function run() {
  if (!fs.existsSync(BROWSER_DIST)) {
    throw new Error(`[postbuild] Browser output directory not found: ${BROWSER_DIST}`);
  }

  // Ensure GitHub Pages does not ignore folders starting with underscores
  fs.writeFileSync(path.join(BROWSER_DIST, '.nojekyll'), '', 'utf8');
  console.log('[postbuild] Created .nojekyll');

  // Preserve legacy Play Store HTML endpoints so existing links never 404
  copyIfExists('privacy-policy/index.html', 'privacy-policy.html');
  copyIfExists('delete-account/index.html', 'delete-account.html');

  // GitHub Pages serves 404.html automatically on missing paths
  if (!copyIfExists('404/index.html', '404.html')) {
    copyIfExists('index.html', '404.html');
  }
}

run();
