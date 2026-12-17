import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const probe = createServer();
await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const { port } = probe.address();
await new Promise(resolve => probe.close(resolve));
const secret = randomBytes(24).toString('hex');
const worker = spawn(
  process.execPath,
  [new URL('./index.mjs', import.meta.url).pathname],
  {
    env: {
      ...process.env,
      WQN_STD_VISUAL_RENDER_HOST: '127.0.0.1',
      WQN_STD_VISUAL_RENDER_PORT: String(port),
      WQN_STD_VISUAL_RENDER_SECRET: secret,
    },
    stdio: 'inherit',
  }
);
const url = 'http://127.0.0.1:' + port + '/render';
try {
  let available = false;
  for (let attempt = 0; attempt < 40 && !available; ++attempt) {
    try {
      const response = await fetch(url);
      assert.equal(response.status, 401);
      available = true;
    } catch {
      await delay(100);
    }
  }
  assert(available, 'renderer did not start');
  for (const [format, source] of [
    [
      'svg',
      '<svg viewBox="0 0 277 117"><path d="M8 20L90 96" stroke="black" stroke-width="3"/></svg>',
    ],
    [
      'html',
      '<div style="display:grid;grid-template-columns:1fr 1fr"><p>ABC</p><p>123</p></div>',
    ],
  ]) {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + secret,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        format,
        source,
        width: 277,
        height: 117,
        sourceWidth: 277,
        sourceHeight: 117,
      }),
      signal: AbortSignal.timeout(9000),
    });
    assert.equal(response.status, 200, format + ' renderer status');
    const png = Buffer.from(await response.arrayBuffer());
    assert.equal(png.readUInt32BE(16), 277);
    assert.equal(png.readUInt32BE(20), 117);
    console.log(format, '277×117 PNG', png.length, 'bytes');
  }
} finally {
  worker.kill();
}
