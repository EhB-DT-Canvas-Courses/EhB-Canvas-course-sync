'use strict';
// The glossary (glossary.json): a page of its own and a link in every overview with --with-glossary,
// gone again with --without-glossary, left alone without either. And the last chapter of the PDF.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { makeProject, parseEvents } = require('./helpers');
const { startFakeCanvas } = require('./fake-canvas');

const page = (n, title = `Module ${n}`) => `---\nmodule: ${n}\npublished: true\n---\n\n# ${title}\n\n## ${n}.1 Start\n\nTekst.\n`;
const TERMS = [
  { term: 'variable', article: 'de', plural: 'variables', dutch: 'variabele' },
  { term: 'array', article: 'de', plural: 'arrays', description: 'geordende lijst van waarden' },
  { term: 'DRY', dutch: "Don't Repeat Yourself", note: 'altijd in hoofdletters' },
];
const json = (terms = TERMS, title = 'Termenlijst') => JSON.stringify({ title, terms });
const overviewLink = (html) => [...html.matchAll(/<a href="([^"]+)" class="cs_overview_pdf"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[2], m[1]]);

async function setup(t, files = {}, canvasOptions = {}) {
  const canvas = await startFakeCanvas(canvasOptions);
  const project = makeProject({
    withContent: false,
    files: { assets: null, 'content/module-1.md': page(1), 'content/module-2.md': page(2), 'glossary.json': json(), ...files },
    config: (c) => ({ ...c, baseUrl: canvas.baseUrl, courseId: canvas.courseId, blocks: {}, extraTocGroups: [] }),
    env: { CANVAS_TOKEN: 'test-token' },
  });
  t.after(async () => { project.cleanup(); await canvas.close(); });
  const run = async (...args) => {
    canvas.reset();
    const r = await project.runAsync(['--json', ...args]);
    const events = parseEvents(r.stdout);
    return { status: r.status, events, last: events[events.length - 1] };
  };
  const publish = async (...args) => {
    const r = await run(...args);
    assert.strictEqual(r.status, 0, JSON.stringify(r.last));
    return { ...r, glossaryEvent: r.events.find((e) => e.type === 'page' && e.file === 'glossary.json') };
  };
  const writes = () => canvas.requests.filter((r) => r.method !== 'GET').length;
  const body = (url) => canvas.pages.find((p) => p.url === url).body;
  const map = () => JSON.parse(project.read('canvas-map.json'));
  return { canvas, project, run, publish, writes, body, map };
}

test('with, again, and without the glossary', async (t) => {
  const { canvas, publish, writes, body, map } = await setup(t);
  const first = await publish('--with-glossary');
  const href = `${canvas.baseUrl}/courses/1/pages/termenlijst`;
  assert.strictEqual(first.last.glossary, 'created');
  assert.strictEqual(first.last.pages, 2, 'the glossary is not a content page');
  assert.deepStrictEqual(first.glossaryEvent, { type: 'page', file: 'glossary.json', action: 'created', url: href });
  for (const n of [1, 2]) assert.deepStrictEqual(overviewLink(body(`module-${n}`)), [['Termenlijst', href]]);
  const glossary = canvas.pages.find((p) => p.url === 'termenlijst');
  const made = canvas.requests.find((r) => r.method === 'POST' && r.body?.wiki_page?.title === 'Termenlijst');
  assert.strictEqual(made.body.wiki_page.published, false, 'hidden until it has its text');
  assert.strictEqual(glossary.published, true);
  assert.deepStrictEqual(overviewLink(glossary.body), [['Termenlijst', '#cs_top']]);
  assert.match(glossary.body, /Module 2/, 'the glossary has the overview too');

  const again = await publish('--with-glossary');
  assert.strictEqual(writes(), 0);
  assert.strictEqual(again.last.glossary, 'unchanged');
  assert.strictEqual(again.glossaryEvent.action, 'skipped');

  // Neither option, as on the command line: everything stays.
  const plain = await publish();
  assert.strictEqual(writes(), 0);
  assert.strictEqual(plain.last.glossary, null);

  const without = await publish('--without-glossary');
  assert.strictEqual(without.last.glossary, 'unlinked');
  assert.strictEqual(without.last.pagesUpdated, 2);
  assert.deepStrictEqual(overviewLink(body('module-1')), []);
  assert.ok(canvas.pages.includes(glossary) && glossary.published, 'the page stays');
  assert.strictEqual(map()._glossary.linked, false);
  assert.ok(!without.events.some((e) => e.type === 'orphan'));
  assert.ok(!canvas.requests.some((r) => r.method === 'DELETE'));
  assert.strictEqual((await publish('--without-glossary')).last.glossary, null);
  await publish();
  assert.strictEqual(writes(), 0, 'the link does not come back by itself');

  const back = await publish('--with-glossary');
  assert.strictEqual(canvas.pages.length, 3, 'the same page is used again');
  assert.strictEqual(back.last.pagesUpdated, 2);
  assert.strictEqual(map()._glossary.linked, true);
});

test('a changed list updates only its own page', async (t) => {
  const { project, publish, writes, body } = await setup(t);
  await publish('--with-glossary');
  project.write('glossary.json', json([{ term: 'loop', dutch: 'lus' }]));
  const { last } = await publish('--with-glossary');
  assert.strictEqual(last.glossary, 'updated');
  assert.strictEqual(last.pagesUpdated, 0);
  assert.strictEqual(writes(), 1);
  assert.match(body('termenlijst'), />loop</);
});

test('a page with the same title that the tool did not write is never touched', async (t) => {
  const { canvas, publish, map } = await setup(t, {}, { pages: [{ title: 'Termenlijst', body: 'zelf gemaakt', published: true }] });
  await publish('--with-glossary');
  assert.strictEqual(canvas.pages[0].body, 'zelf gemaakt');
  assert.strictEqual(map()._glossary.url, 'termenlijst-2');
  assert.ok(!canvas.requests.some((r) => r.method === 'PUT' && r.path.endsWith('/termenlijst')));
});

test('a content page with the same title gets its own page', async (t) => {
  const { canvas, project, publish, map } = await setup(t);
  await publish('--with-glossary');
  project.write('content/module-3.md', page(3, 'Termenlijst'));
  await publish('--with-glossary');
  assert.notStrictEqual(map()['module-3.md'].page_id, map()._glossary.page_id);
  assert.strictEqual(canvas.pages.length, 4);
});

test('a page deleted in Canvas is made again; a renamed one gets its title back', async (t) => {
  const { canvas, publish, body, map } = await setup(t);
  await publish('--with-glossary');
  canvas.pages.splice(canvas.pages.findIndex((p) => p.url === 'termenlijst'), 1);
  assert.strictEqual((await publish('--with-glossary')).last.glossary, 'created');
  assert.match(body('termenlijst'), />array</);
  canvas.pages.find((p) => p.url === 'termenlijst').title = 'Anders';
  await publish('--with-glossary');
  assert.strictEqual(canvas.pages.find((p) => p.page_id === map()._glossary.page_id).title, 'Termenlijst');
});

test('a publish that fails halfway keeps the link in the map', async (t) => {
  const { canvas, run, publish, map } = await setup(t);
  await publish('--with-glossary');
  canvas.failUpdateOf = 'module-2';
  assert.strictEqual((await run('--without-glossary')).status, 1);
  assert.strictEqual(map()._glossary.linked, true, 'module 2 still links to it');
  canvas.failUpdateOf = null;
  assert.strictEqual((await publish('--without-glossary')).last.glossary, 'unlinked');
});

test('the table: alphabetical, values as text, no empty columns', async (t) => {
  const { project, publish, body } = await setup(t, {
    'glossary.json': json([...TERMS, { term: '<b>x</b> & "y"', description: '`a | b` **vet** 🎉 <script>alert(1)</script>' }]),
  });
  await publish('--with-glossary');
  const cells = (html) => [...html.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1].replace(/<\/?strong[^>]*>/g, ''));
  const all = cells(body('termenlijst'));
  assert.deepStrictEqual(all.slice(0, 3), ['Term', 'Meervoud', 'Betekenis']);
  assert.deepStrictEqual(all.slice(-9), [
    'array (de)', 'arrays', 'geordende lijst van waarden',
    'DRY', '', "Don't Repeat Yourself; altijd in hoofdletters",
    'variable (de)', 'variables', 'variabele',
  ]);
  assert.strictEqual(all[3], '&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;');
  assert.strictEqual(all[5], '`a | b` **vet** 🎉 &lt;script&gt;alert(1)&lt;/script&gt;');

  project.write('glossary.json', json([{ term: 'loop', dutch: 'lus' }]));
  await publish('--with-glossary');
  assert.deepStrictEqual(cells(body('termenlijst')), ['Term', 'Betekenis', 'loop', 'lus']);
});

test('a dry run writes the page and the link', async (t) => {
  const { project, canvas, run } = await setup(t);
  const { last } = await run('--dry-run', '--with-glossary');
  assert.ok(last.written.includes('out/_glossary.html'));
  assert.deepStrictEqual(overviewLink(project.read('out/module-1.html')), [['Termenlijst', `${canvas.baseUrl}/courses/1/pages/termenlijst`]]);
  assert.strictEqual(canvas.requests.length, 0);
  await run('--dry-run');
  assert.deepStrictEqual(overviewLink(project.read('out/module-1.html')), []);
});

test('refused before anything is sent to Canvas', async (t) => {
  const { project, canvas, run } = await setup(t);
  for (const args of [['--with-glossary', '--without-glossary'], ['--with-glossary', '--only', 'module-1.md'], ['--without-glossary', '--only', 'module-1.md']]) {
    assert.strictEqual((await run(...args)).last.code, 'usage');
    assert.strictEqual(canvas.requests.length, 0);
  }
  for (const text of [json([]), json([{ term: ' ' }]), '{', null]) {
    if (text === null) fs.rmSync(path.join(project.dir, 'glossary.json'));
    else project.write('glossary.json', text);
    assert.strictEqual((await run('--with-glossary')).last.code, 'glossary');
    assert.strictEqual(canvas.requests.length, 0);
  }
});

// A course project can run these tests without ever making a PDF.
const chromium = fs.existsSync(require('playwright').chromium.executablePath());
test('the PDF: the last chapter, in the table of contents with its page', { skip: !chromium && 'Chromium is not installed' }, (t) => {
  const project = makeProject({
    withContent: false, files: { 'content/module-1.md': page(1), 'content/module-2.md': page(2), 'glossary.json': json() },
  });
  t.after(() => project.cleanup());
  const pdf = (...args) => {
    const r = project.run(['--json', ...args], 'convert-pdf.js');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const events = parseEvents(r.stdout);
    return { ...events[events.length - 1], html: project.read('out/pdf/' + events[events.length - 1].name.replace(/pdf$/, 'html')) };
  };
  const plain = pdf();
  assert.ok(!plain.html.includes('Termenlijst'));
  const full = pdf('--with-glossary');
  assert.strictEqual(full.modules, 2);
  assert.strictEqual(full.pageCount, plain.pageCount + 1);
  const chapters = [...full.html.matchAll(/<h1>([^<]+)<\/h1>/g)].map((m) => m[1]);
  assert.strictEqual(chapters[chapters.length - 1], 'Termenlijst');
  const toc = full.html.match(/<a href="#_glossary-top"[\s\S]*?<\/a>/)[0];
  assert.match(toc, new RegExp(`>${full.pageCount}</span></a>$`));
  project.write('glossary.json', json([{ term: 'loop' }]));
  assert.notStrictEqual(pdf('--with-glossary').hash, full.hash);
  assert.strictEqual(pdf().hash, plain.hash);
});

// Which PDF a publish makes: convert-pdf.js is replaced by one that only notes what it was asked.
test('the PDF of a publish follows the choice for the glossary', async (t) => {
  const { project, publish } = await setup(t, {
    'convert-pdf.js': `module.exports = { async generatePdf(o) { require('fs').writeFileSync(__dirname + '/asked.json', JSON.stringify(o)); throw new Error('genoeg'); } };\n`,
  });
  await publish('--with-glossary');
  const asked = async (...args) => {
    await project.runAsync(['--json', '--with-pdf', ...args]);
    return JSON.parse(project.read('asked.json')).glossary;
  };
  assert.strictEqual(await asked('--with-glossary'), true);
  assert.strictEqual(await asked('--without-glossary'), false);
  assert.strictEqual(await asked('--only', 'module-1.md'), true, 'left as it is: in Canvas');
  await publish('--without-glossary');
  assert.strictEqual(await asked('--only', 'module-1.md'), false, 'left as it is: not in Canvas');
  await publish('--with-glossary');
  fs.rmSync(path.join(project.dir, 'glossary.json'));
  assert.strictEqual(await asked(), false, 'a command-line project has no list');
});
