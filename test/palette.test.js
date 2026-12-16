'use strict';
// "colors" in course.config.json: a programme's own colours on the Canvas pages.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { TOOL, makeProject } = require('./helpers');
const { pageColours, pdfColours } = require('../lib/palette');

const CSS = fs.readFileSync(path.join(TOOL, 'css', 'style.css'), 'utf8');
const TEAL = ['#25b4b1', '#167572', '#0f6e6b', '#0d5c5a', '#0d2b2a', '#c8e6e5', '#d7ecec', '#e3f1f1', '#eaf7f7', '#f3fafa'];

const luminance = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const coloured = (colour, colors) => pageColours(`a{color:${colour}}`, colors).slice(8, -1);

test('without colours the stylesheet stays as it is', () => {
  assert.strictEqual(pageColours(CSS, undefined), CSS);
  assert.strictEqual(pageColours(CSS, {}), CSS);
});

test('with colours no teal is left, and colours with a meaning stay', () => {
  const css = pageColours(CSS, { main: '#8A1C5B', accent: '#e0559f' });
  const all = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const extra = /^.*_extra\s*\{.*$/gm;
  assert.ok(all.match(extra).length >= 2 && all.match(extra).every((rule) => rule.includes('#0d5c5a')), 'the level "extra" stays teal');
  const rules = all.replace(extra, '');
  for (const teal of TEAL) assert.ok(!rules.includes(teal), teal);
  assert.ok(!rules.includes('rgba(13, 92, 90'));
  assert.ok(rules.includes('background-color: #8a1c5b') && rules.includes('border-left: 4px solid #e0559f'));
  for (const fixed of ['#2e7d32', '#b42318', '#fdf4e6', '#eef4fc', '#0d1117']) assert.ok(rules.includes(fixed), fixed);
});

test('the accent colour is only used for lines', () => {
  const rules = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const line of rules.split('\n').filter((l) => l.includes('#25b4b1'))) assert.match(line, /border/);
});

test('every text stays readable for every main colour that is readable on white', () => {
  const TINTS = ['#f3fafa', '#eaf7f7'];
  // Backgrounds with a meaning that a link can be on.
  const FIXED = ['#edf7f0', '#eef4fc', '#fdf4e6', '#f3f5f6', '#edf7ee', '#edf3fb', '#fdeceb', '#f4effa', '#eceff1'];
  let tested = 0;
  for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) {
    const main = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
    if (contrast(main, '#ffffff') < 4.5) continue;
    tested++;
    const c = (colour) => coloured(colour, { main });
    const pairs = [
      ['#ffffff', c('#167572')], ['#ffffff', c('#0d5c5a')],
      ...['#0f6e6b', '#0d5c5a', '#0d2b2a'].flatMap((text) => ['#ffffff', ...TINTS.map(c), ...FIXED].map((bg) => [c(text), bg])),
      ...['#2d3b45', '#5a6a73'].flatMap((text) => TINTS.map((bg) => [text, c(bg)])),
    ];
    for (const [text, bg] of pairs) assert.ok(contrast(text, bg) >= 4.5, `${main}: ${text} on ${bg} is ${contrast(text, bg).toFixed(2)}`);
  }
  assert.ok(tested > 1000, `${tested} colours`);
});

test('the pages get the colours; the PDF keeps its own accent', (t) => {
  const project = makeProject({ config: (c) => ({ ...c, colors: { main: '#8a1c5b' } }) });
  t.after(() => project.cleanup());
  assert.strictEqual(project.run(['--dry-run']).status, 0);
  const html = project.read('out/module-1.html');
  assert.ok(html.includes('#8a1c5b') && !TEAL.some((teal) => html.includes(teal)));
  assert.ok(pdfColours('#167572', { accent: '#E30613' }) === '#e30613');
});

test('a colour that is none stops the run with a clear message', (t) => {
  for (const colors of [{ main: 'red' }, { accent: '#167572' }, { main: '#167572', accent: '#fff' }]) {
    const project = makeProject({ config: (c) => ({ ...c, colors }) });
    t.after(() => project.cleanup());
    const r = project.run(['--dry-run']);
    assert.notStrictEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /colors\.(main|accent) must be a colour like/);
  }
});
