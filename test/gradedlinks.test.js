'use strict';
// Links from a page to an assignment or exam: ../assignments/x.md and ../exams/x.md go to that item
// in Canvas (canvas-map.json _assignments, _exams). Not sent yet: a warning, the link as written.
// In the public export such a link is plain text: assignments and exams aren't on the public site.

const test = require('node:test');
const assert = require('node:assert');
const { makeProject, parseEvents } = require('./helpers');

const BASE = 'https://canvas.example.test';
const PAGE = `---\nmodule: 1\npublished: true\n---\n\n# Module 1\n\n## 1.1 Start\n\nMaak [de eerste opdracht](../assignments/opdracht-1.md) en daarna [het examen](../exams/januari.md). Zie ook [de tweede](../assignments/opdracht-2.md).\n`;
const MAP = {
  _assignments: { 'assignments/opdracht-1.md': { id: '41', url: `${BASE}/courses/1/assignments/41`, fixed: 'x' } },
  _exams: { 'exams/januari.md': { id: '51', url: `${BASE}/courses/1/assignments/51`, hash: null, items: [] } },
};

function project(t) {
  const p = makeProject({
    withContent: false,
    files: { assets: null, 'content/module-1.md': PAGE, 'canvas-map.json': JSON.stringify(MAP) },
    config: (c) => ({ ...c, baseUrl: BASE, courseId: 1, blocks: {}, extraTocGroups: [] }),
  });
  t.after(() => p.cleanup());
  return p;
}

test('links to an assignment or exam in Canvas go there; one not sent yet is a warning', (t) => {
  const p = project(t);
  const r = p.run(['--dry-run', '--json']);
  assert.strictEqual(r.status, 0, r.stderr);
  const html = p.read('out/module-1.html');
  assert.ok(html.includes(`href="${BASE}/courses/1/assignments/41"`), 'the assignment');
  assert.ok(html.includes(`href="${BASE}/courses/1/assignments/51"`), 'the exam');
  assert.ok(html.includes('href="../assignments/opdracht-2.md"'), 'not sent yet: as written');
  assert.ok(!/target="_blank"[^>]*assignments\/41|assignments\/41"[^>]*target="_blank"/.test(html), 'a Canvas link stays in the tab');

  const warnings = parseEvents(r.stdout).filter((e) => e.type === 'warning');
  assert.deepStrictEqual(warnings.map((w) => w.code), ['link-unknown-assignment']);
  assert.match(warnings[0].message, /assignments\/opdracht-2\.md/);
  assert.ok(!warnings.some((w) => w.code === 'link-unknown-page'), 'not an unknown page');
});

test('in the public export a link to an assignment or exam is plain text', (t) => {
  const p = project(t);
  const r = p.run(['--dry-run', '--public-markers', '--quiz-data', '.public/quizzes', '--page-data', '.public/pages.json']);
  assert.strictEqual(r.status, 0, r.stderr);
  const html = p.read('out/module-1.html');
  assert.ok(html.includes('Maak de eerste opdracht en daarna het examen. Zie ook de tweede.'), html.slice(0, 2000));
  assert.ok(!html.includes('assignments/'), 'no link to an assignment');
  assert.ok(!html.includes('exams/'), 'no link to an exam');
});
