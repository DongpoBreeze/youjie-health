import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildManifestJson,
  finalizeWebPwaDist,
  normalizeBasePath,
  rewriteBundleAssetPaths,
  rewriteHtmlForPwa,
} from './build-web-pwa.mjs';

test('normalizeBasePath normalizes root and GitHub Pages subpaths cleanly', () => {
  assert.equal(normalizeBasePath(''), '');
  assert.equal(normalizeBasePath('/'), '');
  assert.equal(normalizeBasePath('youjie-health'), '/youjie-health');
  assert.equal(normalizeBasePath('/youjie-health/'), '/youjie-health');
});

test('rewriteHtmlForPwa and rewriteBundleAssetPaths support both root and subpath hosting', () => {
  const rawHtml = '<!DOCTYPE html><html lang="en"><head><meta name="viewport" content="width=device-width"/><title>有节</title><link rel="icon" href="/favicon.ico"/></head><body><noscript>You need to enable JavaScript to run this app.</noscript><script src="/_expo/static/js/web/app.js" defer></script></body></html>';
  const pagesHtml = rewriteHtmlForPwa(rawHtml, '/youjie-health');
  assert.match(pagesHtml, /<html lang="zh-CN">/);
  assert.match(pagesHtml, /name="youjie-pwa" content="enabled"/);
  assert.match(pagesHtml, /name="theme-color" content="#F4F5F1" media="\(prefers-color-scheme: light\)"/);
  assert.match(pagesHtml, /name="theme-color" content="#101311" media="\(prefers-color-scheme: dark\)"/);
  assert.match(pagesHtml, /rel="manifest" href="\.\/manifest\.webmanifest"/);
  assert.match(pagesHtml, /src="\/youjie-health\/_expo\/static\/js\/web\/app\.js"/);
  assert.match(pagesHtml, /href="\/youjie-health\/favicon\.ico"/);

  const rootHtml = rewriteHtmlForPwa(rawHtml, '');
  assert.match(rootHtml, /src="\.\/_expo\/static\/js\/web\/app\.js"/);

  const js = 'd.exports="/assets/node_modules/@expo/vector-icons/Fonts/Ionicons.1234abcd.ttf";';
  assert.equal(
    rewriteBundleAssetPaths(js, '/youjie-health'),
    'd.exports="/youjie-health/assets/node_modules/@expo/vector-icons/Fonts/Ionicons.1234abcd.ttf";',
  );
  assert.equal(
    rewriteBundleAssetPaths(js, ''),
    'd.exports="./assets/node_modules/@expo/vector-icons/Fonts/Ionicons.1234abcd.ttf";',
  );
});

test('finalizeWebPwaDist emits manifest, SW, icons, .nojekyll, 404.html and blocks leaked domains', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'youjie-pwa-test-'));
  t.after(async () => fs.rm(tmp, { recursive: true, force: true }));

  const dist = path.join(tmp, 'dist');
  const icons = path.join(tmp, 'icons');
  await fs.mkdir(path.join(dist, '_expo', 'static', 'js', 'web'), { recursive: true });
  await fs.mkdir(path.join(dist, 'assets', 'node_modules', '@expo', 'vector-icons', 'Fonts'), { recursive: true });
  await fs.mkdir(icons, { recursive: true });

  await fs.writeFile(path.join(dist, 'index.html'), '<!DOCTYPE html><html lang="en"><head><title>有节</title><link rel="icon" href="/favicon.ico"/></head><body><script src="/_expo/static/js/web/index.js"></script></body></html>');
  await fs.writeFile(path.join(dist, 'favicon.ico'), 'ico');
  await fs.writeFile(path.join(dist, '_expo', 'static', 'js', 'web', 'index.js'), 'console.log("/assets/node_modules/@expo/vector-icons/Fonts/Ionicons.deadbeef.ttf");');
  await fs.writeFile(path.join(dist, 'assets', 'node_modules', '@expo', 'vector-icons', 'Fonts', 'Ionicons.deadbeef.ttf'), 'font');
  for (const name of ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png']) {
    await fs.writeFile(path.join(icons, name), 'png');
  }

  const report = await finalizeWebPwaDist({ distDir: dist, iconsDir: icons, basePath: '/youjie-health' });
  assert.equal(report.basePath, '/youjie-health');
  assert.match(report.cacheName, /^youjie-pwa-[0-9a-f]{12}$/);
  assert.ok(report.ioniconsFont?.endsWith('Ionicons.deadbeef.ttf'));

  const manifest = JSON.parse(await fs.readFile(path.join(dist, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.orientation, 'any');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.theme_color, '#F4F5F1');
  assert.equal(manifest.background_color, '#F4F5F1');
  assert.equal(manifest.icons.length, 3);
  assert.equal(manifest.name, JSON.parse(buildManifestJson()).name);

  const sw = await fs.readFile(path.join(dist, 'sw.js'), 'utf8');
  assert.match(sw, /youjie-pwa-/);
  assert.match(sw, /Ionicons\.deadbeef\.ttf/);
  assert.match(sw, /url\.origin !== self\.location\.origin/);
  const installHandler = sw.match(/self\.addEventListener\('install'[\s\S]*?\n\}\);/)?.[0];
  assert.ok(installHandler);
  assert.match(installHandler, /cache\.addAll\(PRECACHE_URLS\)/);
  assert.doesNotMatch(installHandler, /skipWaiting\(/);
  assert.match(sw, /event\.data\.type === 'SKIP_WAITING'\) \{\s*self\.skipWaiting\(\)/);
  assert.match(sw, /key\.startsWith\(CACHE_PREFIX\) && key !== CACHE_NAME/);

  await fs.access(path.join(dist, '.nojekyll'));
  await fs.access(path.join(dist, '404.html'));

  // Security scan rejects third-party relay domain if ever reintroduced
  await fs.writeFile(path.join(dist, '_expo', 'static', 'js', 'web', 'index.js'), 'const bad = "https://api.bblabu.ai/v1";');
  await assert.rejects(
    () => finalizeWebPwaDist({ distDir: dist, iconsDir: icons, basePath: '/youjie-health' }),
    /third-party relay domain/,
  );
});
