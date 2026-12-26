import { createHash, randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { z } from 'zod';
import type { ToolExecutor } from './sse-pipeline-chat';
import { throwIfVoiceStopped } from './voice-operation';

const widthLimit = 384;
const heightLimit = 256;
const maxSourceBytes = 16 * 1024;
const maxImages = 3;
const lifetimeMs = 30 * 60_000;
const maxArtifacts = 512;

export const visualSchema = z.strictObject({
  format: z.enum(['svg', 'html']),
  layout: z.enum(['inline', 'page']),
  placement: z.enum(['auto', 'center', 'left', 'right', 'wide']),
  width: z.number().int().min(1).max(widthLimit),
  height: z.number().int().min(1).max(heightLimit),
  source: z.string().min(1).max(maxSourceBytes),
  alt_text: z.string().trim().min(1).max(100),
});

export interface VisualDescriptor {
  visual_id: string;
  sha256: string;
  width: number;
  height: number;
  layout: 'inline' | 'page';
  placement: 'auto' | 'center' | 'left' | 'right' | 'wide';
  alt_text: string;
}

type Owner = { userId: string; deviceId: string };
type Artifact = { owner: Owner; expires: number; compressed: Buffer };
// Next's route modules can be separately bundled in the same App process.
const shared = globalThis as typeof globalThis & {
  __wqnStdVisualArtifacts?: Map<string, Artifact>;
};
const artifacts = (shared.__wqnStdVisualArtifacts ??= new Map());

export function getVisualArtifact(owner: Owner, id: string) {
  const item = artifacts.get(id);
  if (!item) return;
  if (item.expires <= Date.now()) {
    artifacts.delete(id);
    return;
  }
  if (
    item.owner.userId === owner.userId &&
    item.owner.deviceId === owner.deviceId
  )
    return item.compressed;
}

export function packVisualBw1(gray: Uint8Array, width: number, height: number) {
  if (
    !Number.isInteger(width) ||
    width < 1 ||
    width > widthLimit ||
    !Number.isInteger(height) ||
    height < 1 ||
    height > heightLimit ||
    gray.length !== width * height
  )
    throw new Error('Invalid visual geometry');
  const stride = Math.ceil(width / 8);
  const image = Buffer.alloc(20 + stride * height);
  image.write('WQNI', 0, 'ascii');
  image[4] = 2;
  image[5] = 1;
  image.writeUInt16LE(3, 6);
  image.writeUInt16LE(width, 8);
  image.writeUInt16LE(height, 10);
  image.writeUInt32LE(stride * height, 12);
  for (let y = 0; y < height; ++y)
    for (let x = 0; x < width; ++x)
      if (gray[y * width + x] >= 180)
        image[20 + y * stride + (x >> 3)] |= 0x80 >> (x & 7);
  image.writeUInt32LE(crc32(image.subarray(20)), 16);
  return image;
}

function rendererConfig() {
  const endpoint = process.env.WQN_STD_VISUAL_RENDER_URL;
  const secret = process.env.WQN_STD_VISUAL_RENDER_SECRET;
  if (process.env.WQN_ESP32_STD_VISUALS !== 'true' || !endpoint || !secret)
    return;
  try {
    const url = new URL(endpoint);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return;
    return { url, secret };
  } catch {
    return;
  }
}

export function createVisualTurn(owner: Owner) {
  const config = rendererConfig();
  if (!config) return;
  const visuals = new Map<string, VisualDescriptor>();
  let attempts = 0;
  const render: ToolExecutor = async (_name, raw, meta) => {
    const failure = (code: string, display: string) => ({
      ok: false,
      display,
      error: { code, message: display },
    });
    if (++attempts > maxImages)
      return failure('visual_limit', '本轮绘图次数已达上限，请继续文字回答。');
    let input: z.infer<typeof visualSchema>;
    try {
      if (Buffer.byteLength(raw) > maxSourceBytes * 2) throw new Error();
      input = visualSchema.parse(JSON.parse(raw));
      if (
        Buffer.byteLength(input.source) > maxSourceBytes ||
        Buffer.byteLength(input.alt_text) > 320 ||
        (input.layout === 'page' &&
          (input.width !== 384 || input.height !== 256))
      )
        throw new Error();
    } catch {
      return failure('invalid_visual', '请使用支持的绘图参数和像素尺寸。');
    }
    const scale =
      input.placement === 'wide' && input.layout === 'inline'
        ? Math.min(widthLimit / input.width, heightLimit / input.height)
        : 1;
    const width = Math.max(1, Math.round(input.width * scale));
    const height = Math.max(1, Math.round(input.height * scale));
    try {
      const timeout = AbortSignal.timeout(8000);
      const signal = meta?.signal
        ? AbortSignal.any([meta.signal, timeout])
        : timeout;
      const response = await fetch(config.url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + config.secret,
        },
        body: JSON.stringify({
          format: input.format,
          source: input.source,
          width,
          height,
          sourceWidth: input.width,
          sourceHeight: input.height,
        }),
        signal,
      });
      if (!response.ok || !response.body) throw new Error();
      const chunks: Uint8Array[] = [];
      let size = 0;
      const reader = response.body.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 450_000) throw new Error();
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      const { data, info } = await sharp(Buffer.concat(chunks), {
        limitInputPixels: widthLimit * heightLimit,
      })
        .flatten({ background: '#fff' })
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
      if (info.width !== width || info.height !== height || info.channels !== 1)
        throw new Error();
      throwIfVoiceStopped(meta?.signal);
      const image = packVisualBw1(data, width, height);
      const visual: VisualDescriptor = {
        visual_id: randomUUID(),
        sha256: createHash('sha256').update(image).digest('hex'),
        width,
        height,
        layout: input.layout,
        placement: input.placement,
        alt_text: input.alt_text,
      };
      if (artifacts.size >= maxArtifacts)
        artifacts.delete(artifacts.keys().next().value!);
      artifacts.set(visual.visual_id, {
        owner,
        compressed: deflateSync(image),
        expires: Date.now() + lifetimeMs,
      });
      const ref = 'fig_' + (visuals.size + 1);
      visuals.set(ref, visual);
      return {
        ok: true,
        display: '已生成插图',
        data: {
          ref,
          width,
          height,
          usage: '在正文独立一行写 ![说明](wqn:' + ref + ')',
        },
        visual,
      };
    } catch {
      throwIfVoiceStopped(meta?.signal);
      return failure('visual_render_failed', '绘图失败，请继续用文字解释。');
    }
  };
  return { render, visuals, used: new Set<string>(), occurrences: 0 };
}

export type VisualTurn = NonNullable<ReturnType<typeof createVisualTurn>>;
