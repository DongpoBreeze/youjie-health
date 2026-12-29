import { expect, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const BASE_PREFIX = '/youjie-health';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
};

function startSubpathServer() {
  const notFoundPaths: string[] = [];
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === BASE_PREFIX) {
      res.writeHead(302, { Location: `${BASE_PREFIX}/` });
      res.end();
      return;
    }

    if (!pathname.startsWith(`${BASE_PREFIX}/`)) {
      notFoundPaths.push(pathname);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Not Found outside subpath: ${pathname}`);
      return;
    }

    const relPath = pathname.slice(BASE_PREFIX.length + 1) || 'index.html';
    const filePath = path.resolve(distDir, relPath);
    if (!filePath.startsWith(distDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    try {
      const stat = await fs.stat(filePath);
      const target = stat.isDirectory() ? path.join(filePath, 'index.html') : filePath;
      const body = await fs.readFile(target);
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(body);
    } catch {
      notFoundPaths.push(pathname);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Not Found: ${pathname}`);
    }
  });

  return new Promise<{ url: string; notFoundPaths: string[]; close: () => Promise<void> }>((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Failed to bind static server'));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${address.port}${BASE_PREFIX}/`,
        notFoundPaths,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

test('GitHub Pages subpath (/youjie-health/): ?demo=1 auto-loads 7-day sample, PWA SW caches offline, IndexedDB persists across reload', async ({ browser }) => {
  test.setTimeout(90_000);
  await fs.access(path.join(distDir, 'index.html'));
  await fs.access(path.join(distDir, 'sw.js'));
  await fs.access(path.join(distDir, 'manifest.webmanifest'));

  const srv = await startSubpathServer();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'allow',
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('dialog', (dialog) => { void dialog.accept(); });

  try {
    // 1) Open GitHub Pages subpath with ?demo=1
    await page.goto(`${srv.url}?demo=1`, { waitUntil: 'networkidle' });

    // Demo data auto-loaded and rendered
    await expect(page.getByTestId('today-demo-active')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('today-nutrition')).toContainText('有营养估算 2 餐');
    await expect(page.getByTestId('today-latest-training')).toContainText('拉日');
    await expect(page.getByTestId('today-sleep-value')).toContainText('7.3');
    await expect(page.getByTestId('today-weight-value')).toContainText('71.2 kg');

    // Verify manifest and all icons resolve under /youjie-health/ with HTTP 200
    const manifestCheck = await page.evaluate(async () => {
      const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
      if (!link) return { ok: false, reason: 'missing manifest link' };
      const res = await fetch(link.href);
      const manifest = await res.json();
      const iconStatuses = await Promise.all(
        manifest.icons.map(async (icon: { src: string }) => (await fetch(new URL(icon.src, link.href).href)).status),
      );
      return { ok: res.ok && iconStatuses.every((s) => s === 200), display: manifest.display, iconStatuses };
    });
    expect(manifestCheck.ok).toBe(true);
    expect(manifestCheck.display).toBe('standalone');

    // Wait for Service Worker to become active and control the page
    const swScope = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return reg.active ? reg.scope : null;
    });
    expect(swScope).toBe(srv.url);

    // Ensure zero 404s outside or inside subpath (including Ionicons .ttf font)
    expect(srv.notFoundPaths).toEqual([]);

    // 2) Switch to Settings -> check Web PWA & IndexedDB persistence card
    await page.getByRole('tab', { name: '设置', exact: true }).click();
    await expect(page.getByTestId('settings-web-pwa')).toBeVisible();
    await expect(page.getByTestId('settings-web-storage')).toBeVisible();
    await expect(page.getByTestId('settings-web-pwa')).toContainText('添加到主屏幕（PWA）');
    await expect(page.getByTestId('settings-web-storage')).toContainText('浏览器 IndexedDB 持久化');

    // 3) Go COMPLETELY OFFLINE and reload clean subpath URL -> must render from SW + IndexedDB!
    await context.setOffline(true);
    await page.goto(srv.url, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('today-nutrition')).toContainText('有营养估算 2 餐', { timeout: 15_000 });
    await expect(page.getByTestId('today-weight-value')).toContainText('71.2 kg');

    // 4) Back online -> Clear demo data -> empty state shows manual "加载示例" banner -> reload demo
    await context.setOffline(false);
    await page.getByTestId('today-clear-demo').click();
    await expect(page.getByTestId('today-demo-banner')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('today-nutrition')).toContainText('有营养估算 0 餐');

    await page.getByTestId('today-load-demo').click();
    await expect(page.getByTestId('today-demo-active')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('today-nutrition')).toContainText('有营养估算 2 餐');

    // Check Trends & Module History are alive with Demo data
    await page.getByRole('tab', { name: '趋势', exact: true }).click();
    await expect(page.getByTestId('trends-food-over-target-count')).toContainText('1');

    expect(errors).toEqual([]);
    expect(srv.notFoundPaths).toEqual([]);
  } finally {
    await context.close();
    await srv.close();
  }
});
