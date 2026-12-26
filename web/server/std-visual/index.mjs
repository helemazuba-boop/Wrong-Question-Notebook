import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { renderDocument } from './render.mjs';

const secret = process.env.WQN_STD_VISUAL_RENDER_SECRET;
if (!secret) throw new Error('Missing renderer secret');
const bearer = Buffer.from('Bearer ' + secret);
let busy = false;
let browser;

const server = createServer(async (req, res) => {
  const supplied = Buffer.from(req.headers.authorization ?? '');
  if (supplied.length !== bearer.length || !timingSafeEqual(supplied, bearer)) {
    res.writeHead(401).end();
    return;
  }
  if (req.method !== 'POST' || req.url !== '/render') {
    res.writeHead(404).end();
    return;
  }
  if (busy) {
    res.writeHead(429).end();
    return;
  }
  busy = true;
  let context;
  let timer;
  let png;
  let status = 422;
  try {
    const parts = [];
    let bytes = 0;
    for await (const part of req) {
      bytes += part.length;
      if (bytes > 40_000) throw new Error('Request too large');
      parts.push(part);
    }
    const input = JSON.parse(Buffer.concat(parts));
    const markup = renderDocument(input);
    status = 503;
    if (!browser?.isConnected())
      browser = await chromium.launch({
        chromiumSandbox: true,
        timeout: 3500,
      });
    const renderingBrowser = browser;
    timer = setTimeout(() => {
      void renderingBrowser.close().catch(() => {});
    }, 4000);
    context = await browser.newContext({
      viewport: { width: input.width, height: input.height },
      deviceScaleFactor: 1,
      javaScriptEnabled: false,
      serviceWorkers: 'block',
      acceptDownloads: false,
      offline: true,
    });
    await context.route('**/*', route => route.abort());
    const page = await context.newPage();
    await page.setContent(markup, { timeout: 2000 });
    if (
      input.format === 'html' &&
      (await page
        .locator('body > main')
        .evaluate(
          canvas =>
            canvas.scrollWidth > canvas.clientWidth ||
            canvas.scrollHeight > canvas.clientHeight
        ))
    ) {
      status = 422;
    } else {
      png = await page.screenshot({ timeout: 2000, animations: 'disabled' });
    }
  } catch {
    // Only the bounded result or an HTTP status crosses the service boundary.
  } finally {
    if (context) await context.close().catch(() => {});
    clearTimeout(timer);
    busy = false;
  }
  if (png)
    res
      .writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': png.length,
      })
      .end(png);
  else res.writeHead(status).end();
});
server.requestTimeout = 6000;
server.headersTimeout = 5000;
server.listen({
  host: process.env.WQN_STD_VISUAL_RENDER_HOST || '127.0.0.1',
  port: Number(process.env.WQN_STD_VISUAL_RENDER_PORT || 7314),
});
const stop = () => {
  server.close();
  void browser?.close().catch(() => {});
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
