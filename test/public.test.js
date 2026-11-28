'use strict';
// Public export flags (README "Public export flags"): --public-markers only adds data-ti-*
// attributes; --quiz-data and --page-data describe the same parsed quizzes and pages the Canvas
// output is built from. Without the flags the output is the golden one (golden.test.js).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { makeProject, parseEvents } = require('./helpers');
const { loadConfig } = require('../lib/config');
const { createRenderer, slugify } = require('../lib/render');
const { parseQuiz, buildPayload, publicQuiz } = require('../lib/quiz');
const { quizOptions } = require('../lib/quizsync');

const GOLDEN = path.join(__dirname, 'golden', 'out');
const FLAGS = ['--dry-run', '--public-markers', '--quiz-data', '.public/quizzes', '--page-data', '.public/pages.json'];

const stripMarkers = (html) => html.replace(/ data-ti-[a-z-]+(="[^"]*")?/g, '');

test('--public-markers only adds data-ti-* attributes', (t) => {
  const project = makeProject();
  t.after(() => project.cleanup());
  const r = project.run(FLAGS);
  assert.strictEqual(r.status, 0, r.stderr);

  for (const html of fs.readdirSync(GOLDEN).filter((f) => f.endsWith('.html'))) {
    const got = project.read(`out/${html}`);
    assert.ok(stripMarkers(got) === fs.readFileSync(path.join(GOLDEN, html), 'utf8'), `out/${html} differs beyond the markers`);
  }
  // The Canvas quiz payloads are untouched too.
  for (const q of fs.readdirSync(path.join(GOLDEN, 'quizzes'))) {
    assert.strictEqual(project.read(`out/quizzes/${q}`), fs.readFileSync(path.join(GOLDEN, 'quizzes', q), 'utf8'), q);
  }
});

test('markers sit on quizzes, the overview, page links and downloads', (t) => {
  const project = makeProject();
  t.after(() => project.cleanup());
  assert.strictEqual(project.run(FLAGS).status, 0);

  const m1 = project.read('out/module-1.html');
  assert.match(m1, /<div class="ti_overview" id="ti_overview" data-ti-overview[ >]/);
  const quizBlocks = m1.match(/<div class="ti_block ti_block_quiz"[^>]*>/g);
  assert.strictEqual(quizBlocks.length, 3);
  for (const block of quizBlocks) assert.match(block, /data-ti-quiz="module-1\.md#[a-z0-9-]+"/);
  assert.match(m1, /<a href="[^"]+" data-ti-page-link="module-1-oefeningen\.md"[ >]/);

  const ex = project.read('out/module-1-oefeningen.html');
  assert.match(ex, /data-ti-page-link="module-1\.md#1_6"/);
  assert.match(ex, /data-ti-file="content\/files\/module-1\/pingtabel\.csv"/);

  // Every link to another page carries the marker (the overview's own links excepted).
  for (const file of project.list('out').filter((f) => f.endsWith('.html'))) {
    const body = project.read(`out/${file}`).split('class="ti_content"')[1];
    for (const a of body.match(/<a [^>]*href="https:\/\/canvas\.ehb\.be\/courses\/[^"]*\/pages\/[^"]*"[^>]*>/g) || []) {
      assert.match(a, /data-ti-page-link=/, `${file}: ${a}`);
    }
  }
});

test('the public flags only work in a dry run and need a value', (t) => {
  const project = makeProject();
  t.after(() => project.cleanup());
  for (const args of [['--public-markers'], ['--quiz-data', 'x'], ['--page-data', 'x.json']]) {
    const r = project.run([...args, '--json']);
    assert.notStrictEqual(r.status, 0, args.join(' '));
    assert.match(r.stdout, /only works with --dry-run/);
  }
  const r = project.run(['--dry-run', '--json', '--quiz-data']);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stdout, /--quiz-data needs a path/);
});

test('--quiz-data is the parsed quiz the Canvas payload is built from', (t) => {
  const project = makeProject();
  t.after(() => project.cleanup());
  assert.strictEqual(project.run(FLAGS).status, 0);

  const config = loadConfig(project.dir);
  const renderer = createRenderer(config);
  const opts = quizOptions(config);
  const contentDir = path.join(project.dir, 'content');
  const parsed = fs.readdirSync(contentDir).filter((f) => f.endsWith('.md') && !f.startsWith('_'))
    .flatMap((file) => renderer.analyze(fs.readFileSync(path.join(contentDir, file), 'utf8'), file).quizzes
      .map((q) => parseQuiz({ ...q, file })))
    .filter((q) => !q.problems.length);
  assert.deepStrictEqual(project.list('.public/quizzes'), parsed.map((q) => `${slugify(q.key)}.json`).sort());

  for (const q of parsed) {
    const data = JSON.parse(project.read(`.public/quizzes/${slugify(q.key)}.json`));
    const { items } = buildPayload(q, { opts, sectionHref: () => null });
    assert.strictEqual(data.key, q.key);
    assert.strictEqual(data.id, slugify(q.key));
    assert.strictEqual(data.questions.length, q.questions.length);
    assert.strictEqual(data.questions.length, items.length, 'one question per Canvas item');
    data.questions.forEach((d, i) => {
      const src = q.questions[i];
      assert.strictEqual(d.type, src.type);
      assert.strictEqual(d.position, items[i].item.position);
      assert.deepStrictEqual((d.options || []).map((o) => o.id), src.options.map((o) => o.letter));
      if (src.type === 'meerkeuze') assert.strictEqual(d.correct, src.correct.trim());
      if (src.type === 'meerdere antwoorden') assert.deepStrictEqual(d.correct, src.correct.split(',').map((s) => s.trim()));
      if (src.type === 'juist/fout') assert.strictEqual(typeof d.correct, 'boolean');
      if (src.type === 'ordenen') assert.strictEqual(d.correct.length, src.order.length);
      if (src.type === 'koppelen') assert.strictEqual(d.correct.length, src.pairs.length);
      assert.match(d.id, /^[0-9a-f]{16}$/);
    });
    // "zie 1.1" links point at the page and anchor, marked for the export.
    for (const d of data.questions) {
      for (const html of [d.feedback.general, ...Object.values(d.feedback.options)]) {
        for (const a of html.match(/<a [^>]*>/g) || []) assert.match(a, /data-ti-page-link="[a-z0-9-]+\.md#[0-9_]+"/);
      }
    }
  }
});

test('question ids are stable and follow the question text', () => {
  const text = 'Sectie: 1.1\nType: juist/fout\nVraag: Is dit juist?\nJuist: juist\nFeedback: Ja.\n';
  const quiz = (t) => parseQuiz({ key: 'm.md#q', title: 'Test jezelf', texts: [t], where: 'm.md', file: 'm.md' });
  const a = publicQuiz(quiz(text)).questions[0].id;
  assert.strictEqual(publicQuiz(quiz(text)).questions[0].id, a);
  assert.notStrictEqual(publicQuiz(quiz(text.replace('Is dit juist?', 'Is dit fout?'))).questions[0].id, a);
  // The source block is not part of a Canvas payload.
  assert.ok(!JSON.stringify(quiz(text).questions[0]).includes('Is dit juist?\\nJuist'));
  assert.ok(!Object.keys(quiz(text).questions[0]).includes('source'));
});

test('--page-data lists every page with the anchors the HTML uses', (t) => {
  const project = makeProject();
  t.after(() => project.cleanup());
  const r = project.run([...FLAGS, '--json']);
  assert.strictEqual(r.status, 0, r.stderr);
  parseEvents(r.stdout);

  const pages = JSON.parse(project.read('.public/pages.json'));
  assert.deepStrictEqual(pages.map((p) => p.file).sort(), project.list('content').filter((f) => /^[^_/][^/]*\.md$/.test(f)).sort());
  const ex = pages.find((p) => p.file === 'module-1-oefeningen.md');
  assert.deepStrictEqual(ex.sections.map((s) => s.variant), ['easy', 'medium', 'hard', 'home', 'extra', 'case']);
  assert.strictEqual(pages.find((p) => p.file === 'module-2-concept.md').published, false);
  for (const p of pages) {
    const html = project.read(`out/${p.file.replace(/\.md$/, '.html')}`);
    for (const s of p.sections) assert.ok(html.includes(`<a id="${s.id}"`), `${p.file}#${s.id}`);
    for (const key of p.quizzes) assert.ok(html.includes(`data-ti-quiz="${key}"`), key);
  }
});
