import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderDocument } from './render.mjs';

const size = { width: 277, height: 117, sourceWidth: 277, sourceHeight: 117 };
test('static layout and geometry share the same restricted viewport', () => {
  const svg = renderDocument({
    ...size,
    format: 'svg',
    source: '<svg viewBox="0 0 277 117"><text x="8" y="20">平行線</text></svg>',
  });
  assert.match(svg, /viewBox="0 0 277 117"/);
  assert.match(svg, /default-src 'none'/);
  assert.match(
    renderDocument({
      ...size,
      format: 'html',
      source:
        '<div style="display:grid;grid-template-columns:1fr 1fr"><p>中</p><p>日</p></div>',
    }),
    /grid-template-columns:1fr 1fr/
  );
});

test('accepts only allowed tags, attributes and style properties', () => {
  assert.throws(() =>
    renderDocument({ ...size, format: 'html', source: '<iframe></iframe>' })
  );
  assert.throws(() =>
    renderDocument({
      ...size,
      format: 'html',
      source: '<p style="background-image:none">a</p>',
    })
  );
  assert.throws(() =>
    renderDocument({
      ...size,
      format: 'svg',
      source: '<svg><rect width="20" onclick="x"/></svg>',
    })
  );
});
