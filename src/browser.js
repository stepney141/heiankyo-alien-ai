import { chromium } from 'playwright';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

export const origin = 'https://heiankyo-alien.hyperware.workers.dev';

export function gameUrl() {
  const url = new URL('/wasm/browser/', origin);
  url.search = new URLSearchParams({
    nosw: 1, cacheBust: Date.now(), play: 'pc', local: 1, room: 'simple-1',
    autostart: 1, mute: 1, debug: 1, step: 1,
  });
  return url.href;
}

// The board runs locally. Allow only the document and static files used
// to draw it. Do not open a high score session or submit any play data.
export function allowed(method, address) {
  const url = new URL(address);
  return method === 'GET' && url.origin === origin && (
    url.pathname === '/wasm/browser/' ||
    /^\/(wasm\/browser|build\/wasm|source)\/.*\.(js|css|wasm|png|bmp|ico|webmanifest)$/i.test(url.pathname)
  );
}

export async function launch(headless) {
  const browser = await chromium.launch({ headless, handleSIGINT: false, handleSIGTERM: false });
  try {
    const context = await browser.newContext({
      serviceWorkers: 'block', viewport: headless ? { width: 1100, height: 810 } : null,
    });
    const cache = new Map();
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.route('**/*', async route => {
      const request = route.request();
      const address = request.url();
      if (!allowed(request.method(), address)) return route.abort('blockedbyclient');
      // Repeat games within a batch share one immutable set of assets in RAM.
      const key = new URL(address).pathname;
      if (!cache.has(key)) cache.set(key, route.fetch({ maxRedirects: 0, maxRetries: 1 }));
      const response = await cache.get(key).catch(() => null);
      if (!response?.ok()) {
        cache.delete(key);
        return route.abort('failed');
      }
      return route.fulfill({ response });
    });
    return { browser, context };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export async function bundle() {
  const { outputFiles } = await build({
    // Keep esbuild's source labels and the recorded hash stable across working directories.
    absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
    entryPoints: [fileURLToPath(new URL('./driver.js', import.meta.url))],
    bundle: true, write: false, platform: 'browser', loader: { '.css': 'text' },
  });
  return outputFiles[0].text;
}

export async function openGame(page, script, options) {
  try {
    await page.goto(gameUrl(), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.HeianBrowserHost?.isRunning());
  } catch (error) {
    throw new Error(`公式版を起動できません。ネットワーク接続と配信元の状態を確認してください。\n${error.message}`);
  }
  await page.addScriptTag({ content: script });
  return page.evaluate(options => window.heianAI.start(options), options);
}
