import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import {
  createVisualTurn,
  getVisualArtifact,
  packVisualBw1,
} from '../ai-visual';
import { insertVisual, VisualReferences } from '../visual-reference';
import type { PipelinePusher } from '../sse-pipeline-types';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('packs odd widths without extending the dimensions', () => {
  const data = packVisualBw1(Uint8Array.from([255, 0, 255, 0, 255, 0]), 3, 2);
  expect(data.length).toBe(22);
  expect([...data.subarray(20)]).toEqual([0xa0, 0x40]);
  expect(data.readUInt16LE(8)).toBe(3);
});

it('scopes temporary downloads, resolves split references and appends unreferenced art once', async () => {
  const owner = { userId: 'user-a', deviceId: 'device-a' };
  vi.stubEnv('WQN_ESP32_STD_VISUALS', 'true');
  vi.stubEnv('WQN_STD_VISUAL_RENDER_URL', 'http://renderer.internal/render');
  vi.stubEnv('WQN_STD_VISUAL_RENDER_SECRET', 'test');
  const png = await sharp({
    create: {
      width: 173,
      height: 42,
      channels: 3,
      background: '#fff',
    },
  })
    .png()
    .toBuffer();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new Uint8Array(png)))
  );
  const turn = createVisualTurn(owner)!;
  const args = JSON.stringify({
    format: 'svg',
    source: '<svg/>',
    layout: 'inline',
    placement: 'left',
    width: 173,
    height: 42,
    alt_text: '公式',
  });
  const a = await turn.render('render_visual', args);
  const b = await turn.render('render_visual', args);
  expect(a.ok && b.ok).toBe(true);
  const artifact = getVisualArtifact(owner, a.visual!.visual_id)!;
  expect(createHash('sha256').update(inflateSync(artifact)).digest('hex')).toBe(
    a.visual!.sha256
  );
  expect(
    getVisualArtifact({ ...owner, deviceId: 'device-b' }, a.visual!.visual_id)
  ).toBeUndefined();
  expect(
    getVisualArtifact({ ...owner, userId: 'user-b' }, a.visual!.visual_id)
  ).toBeUndefined();

  const result: string[] = [];
  const sender = {
    appendDelta: (text: string) => result.push(text),
    closeSentence: () => {},
    emitVisual: (_: string, value: { occurrence_id: number }) =>
      result.push('<visual ' + value.occurrence_id + '>'),
  } as unknown as PipelinePusher;
  const reader = new VisualReferences(turn, sender);
  const reply =
    [
      '先看图。\n!',
      '[图](wqn:fig_',
      '1)\n',
      '解释。\n',
      '![又一遍](wqn:fig_1)\n',
    ]
      .map(delta => reader.push(delta))
      .join('') + reader.push('', true);
  for (const ref of turn.visuals.keys()) insertVisual(turn, ref, sender);
  expect(reply).toBe('先看图。\n解释。\n');
  expect(result.join('')).toBe('先看图。\n<visual 1>解释。\n<visual 2>');
});

it('keeps a reference in code as text and degrades an unknown reference', () => {
  const turn = {
    visuals: new Map(),
    used: new Set(),
    occurrences: 0,
  } as NonNullable<ReturnType<typeof createVisualTurn>>;
  const pusher = { appendDelta: () => {} } as unknown as PipelinePusher;
  const reader = new VisualReferences(turn, pusher);
  expect(reader.push('\x60\x60')).toBe('');
  expect(
    reader.push('\x60md\n![x](wqn:fig_1)\n\x60\x60\x60\n![x](wqn:fig_1)', true)
  ).toBe('\x60\x60\x60md\n![x](wqn:fig_1)\n\x60\x60\x60\n[插图不可用]');
});
