import { parseDocument } from 'htmlparser2';

const htmlTags = new Set(
  'div section article aside header footer main p span h1 h2 h3 h4 strong b i em small sub sup br hr ul ol li table thead tbody tfoot tr td th figure figcaption pre code'.split(
    ' '
  )
);
const svgTags = new Set(
  'svg g rect circle ellipse line path polyline polygon text tspan defs marker clipPath'.split(
    ' '
  )
);
const svgAttributes = new Set(
  'id viewBox preserveAspectRatio x y x1 x2 y1 y2 dx dy cx cy r rx ry width height d points transform fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray fill-rule opacity fill-opacity stroke-opacity font-size font-weight text-anchor dominant-baseline marker-start marker-mid marker-end markerWidth markerHeight markerUnits orient refX refY clip-path clipPathUnits'.split(
    ' '
  )
);
const htmlAttributes = new Set(['colspan', 'rowspan', 'lang', 'dir']);
const styleProperties = new Set(
  'display grid-template-columns grid-template-rows grid-column grid-row gap row-gap column-gap align-items align-self justify-content justify-items flex flex-direction flex-wrap flex-grow flex-shrink box-sizing width height min-width max-width min-height max-height margin margin-top margin-bottom margin-left margin-right padding padding-top padding-bottom padding-left padding-right border border-width border-color border-style border-top border-bottom border-left border-right border-radius border-collapse background-color color font-size font-weight font-style line-height letter-spacing text-align text-decoration vertical-align white-space overflow-wrap list-style-type fill stroke stroke-width text-anchor'.split(
    ' '
  )
);
const voidTags = new Set(['br', 'hr']);
const escape = value =>
  value.replace(
    /[&<>"']/g,
    c =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c]
  );

function style(value) {
  return value
    .split(';')
    .filter(s => s.trim())
    .map(s => {
      const index = s.indexOf(':');
      const key = s.slice(0, index).trim().toLowerCase();
      const val = s.slice(index + 1).trim();
      if (
        index < 1 ||
        !styleProperties.has(key) ||
        val.length > 200 ||
        !/^[a-z0-9 .,%#()+/-]+$/i.test(val) ||
        /(?:url|image|attr|var)\s*\(/i.test(val)
      )
        throw new Error('Unsupported style');
      return key + ':' + val;
    })
    .join(';');
}

export function renderDocument(input) {
  const { format, source, width, height, sourceWidth, sourceHeight } = input;
  const svg = format === 'svg';
  if (
    (format !== 'html' && !svg) ||
    typeof source !== 'string' ||
    Buffer.byteLength(source) > 16384 ||
    !source.trim() ||
    [width, height, sourceWidth, sourceHeight].some(
      (n, i) => !Number.isInteger(n) || n < 1 || n > (i % 2 ? 256 : 384)
    )
  )
    throw new Error('Invalid render request');
  const nodes = parseDocument(source, { xmlMode: svg }).children.filter(
    n => n.type !== 'comment' && (n.type !== 'text' || n.data.trim())
  );
  if (svg && (nodes.length !== 1 || nodes[0].name !== 'svg'))
    throw new Error('Expected SVG root');
  let count = 0;
  function serialize(node, depth) {
    if (++count > 400 || depth > 20) throw new Error('Markup too complex');
    if (node.type === 'text') return escape(node.data);
    if (node.type === 'comment') return '';
    if (node.type !== 'tag' || !(svg ? svgTags : htmlTags).has(node.name))
      throw new Error('Unsupported element');
    let attrs = '';
    for (const [key, value] of Object.entries(node.attribs)) {
      if (svg && depth === 0 && ['width', 'height', 'xmlns'].includes(key))
        continue;
      if (key === 'style') attrs += ' style="' + escape(style(value)) + '"';
      else {
        if (
          !(svg ? svgAttributes : htmlAttributes).has(key) ||
          value.length > 4096 ||
          (svg && !/^[a-z0-9 .,%#()+/-]*$/i.test(value)) ||
          (/url/i.test(value) && !/^url\(#[a-z][a-z0-9-]{0,63}\)$/i.test(value))
        )
          throw new Error('Unsupported attribute');
        attrs += ' ' + key + '="' + escape(value) + '"';
      }
    }
    if (svg && depth === 0)
      attrs +=
        ' width="' +
        sourceWidth +
        '" height="' +
        sourceHeight +
        '"' +
        (node.attribs.viewBox
          ? ''
          : ' viewBox="0 0 ' + sourceWidth + ' ' + sourceHeight + '"');
    return (
      '<' +
      node.name +
      attrs +
      '>' +
      (voidTags.has(node.name)
        ? ''
        : node.children.map(child => serialize(child, depth + 1)).join('') +
          '</' +
          node.name +
          '>')
    );
  }
  const content = nodes.map(node => serialize(node, 0)).join('');
  return (
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" ' +
    "content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" +
    '<style>*{box-sizing:border-box}html,body{margin:0;overflow:hidden;background:white;color:black}' +
    'body{font:16px/1.3 "Noto Sans CJK SC","Noto Sans CJK JP",sans-serif}' +
    'p,h1,h2,h3,h4,figure{margin:0 0 4px}svg{display:block}</style>' +
    '<main style="width:' +
    sourceWidth +
    'px;height:' +
    sourceHeight +
    'px;transform-origin:top left;transform:scale(' +
    width / sourceWidth +
    ',' +
    height / sourceHeight +
    ')">' +
    content +
    '</main>'
  );
}
