'use strict';
// The class prefix. Pages that were published with "ti_" keep that config, so it must give exactly
// what it always gave; "cs_" gives the same pages with only the prefix changed.

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { TOOL, makeProject, listFiles } = require('./helpers');

const GOLDEN = path.join(__dirname, 'golden');
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const OLD = (config) => ({ ...config, classPrefix: 'ti_', topId: 'ti_top' });

test('a "ti_" config gives the pages of before the change, and "cs_" the same with another prefix', (t) => {
  const project = makeProject({ config: OLD });
  t.after(() => project.cleanup());
  const r = project.run(['--dry-run']);
  assert.strictEqual(r.status, 0, r.stderr);

  // sha256 of every golden file as it was with ti_, recorded before this change.
  const recorded = JSON.parse(fs.readFileSync(path.join(__dirname, 'golden-ti.json'), 'utf8'));
  const got = { 'log.stderr.txt': r.stderr, 'log.stdout.txt': r.stdout };
  for (const rel of project.list('out')) got[`out/${rel}`] = project.read(`out/${rel}`);
  assert.deepStrictEqual(Object.fromEntries(Object.entries(got).map(([f, text]) => [f, sha(text)])), recorded);

  assert.deepStrictEqual(Object.keys(got).sort(), listFiles(GOLDEN));
  for (const [file, text] of Object.entries(got)) {
    assert.ok(text.replaceAll('ti_', 'cs_') === fs.readFileSync(path.join(GOLDEN, file), 'utf8'), `${file}: more than the prefix changed`);
  }
});

test('without a prefix in the config it is cs_, everywhere', (t) => {
  const project = makeProject({ config: ({ classPrefix, topId, ...rest }) => rest });
  t.after(() => project.cleanup());
  assert.strictEqual(project.run(['--dry-run']).status, 0);
  for (const rel of listFiles(path.join(GOLDEN, 'out'))) {
    assert.strictEqual(project.read(`out/${rel}`), fs.readFileSync(path.join(GOLDEN, 'out', rel), 'utf8'), rel);
  }
});

test('the anchor at the top of the page follows topId', (t) => {
  const project = makeProject({ config: (c) => ({ ...c, topId: 'boven' }) });
  t.after(() => project.cleanup());
  assert.strictEqual(project.run(['--dry-run']).status, 0);
  const html = project.read('out/module-1.html');
  assert.match(html, /^<a id="boven"><\/a>/);
  assert.ok(html.includes('href="#boven"') && !html.includes('cs_top"></a>'));
});

test('the style sources and the template hold no literal prefix', () => {
  for (const file of ['css/style.css', 'css/pdf.css', 'theme/canvas-theme.css', 'theme/canvas-mobile.css', 'template.html']) {
    const text = fs.readFileSync(path.join(TOOL, file), 'utf8');
    assert.doesNotMatch(text, /\b(ti|cs)_/, file);
    assert.match(text, /\bpx_/, file);
  }
});

function buildTheme(t, args, files = {}) {
  const project = makeProject({ withContent: false, files });
  t.after(() => project.cleanup());
  for (const entry of ['build-theme.js', 'theme']) fs.cpSync(path.join(TOOL, entry), path.join(project.dir, entry), { recursive: true });
  const r = spawnSync(process.execPath, ['build-theme.js', ...args], { cwd: project.dir, encoding: 'utf8' });
  return { ...r, upload: r.status === 0 ? project.read('theme-upload/canvas-upload.css') : '', mobile: r.status === 0 ? project.read('theme-upload/canvas-mobile.css') : '' };
}
const selectors = (css, prefix) => css.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => l.includes(`.${prefix}`));

test('the theme is built for the prefix of the config, or for several', (t) => {
  const one = buildTheme(t, []);
  assert.strictEqual(one.status, 0, one.stderr);
  for (const css of [one.upload, one.mobile]) {
    assert.ok(selectors(css, 'cs_').length > 5);
    assert.doesNotMatch(css, /\b(ti|px)_/);
  }

  const both = buildTheme(t, ['--prefix', 'cs_', '--prefix', 'ti_']);
  assert.strictEqual(both.status, 0, both.stderr);
  for (const [css, alone] of [[both.upload, one.upload], [both.mobile, one.mobile]]) {
    assert.deepStrictEqual(selectors(css, 'cs_'), selectors(alone, 'cs_'));
    assert.deepStrictEqual(selectors(css, 'ti_').map((l) => l.replaceAll('ti_', 'cs_')), selectors(css, 'cs_'));
    assert.doesNotMatch(css, /\bpx_/);
  }

  assert.notStrictEqual(buildTheme(t, ['--prefix', 'x{}']).status, 0);
});

test('the rules a sub-account already had come first, unchanged', (t) => {
  const own = 'pre[class*="language-"] { color: red; }\n.px_not_ours { color: blue; }\n';
  const { upload, mobile } = buildTheme(t, [], { 'theme/existing.css': own });
  assert.ok(upload.includes(own) && upload.indexOf(own) < upload.indexOf('.cs_page'));
  assert.ok(!mobile.includes('language-'));
});

test('the theme has no colours of its own, so it fits every programme', () => {
  const css = fs.readFileSync(path.join(TOOL, 'theme/canvas-theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  // The text colour of a page; black see-through. Nothing with a hue.
  assert.deepStrictEqual([...new Set(css.match(/#[0-9a-f]{3,8}\b/gi) || [])], ['#2d3b45']);
});
