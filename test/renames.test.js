'use strict';
// canvas-renames.json: a renamed page keeps its Canvas page and its quizzes, against a fake Canvas.
// Without the file the same rename gives an orphan and a new quiz, which is what the file prevents.

const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const { makeProject, parseEvents } = require('./helpers');
const { startFakeCanvas } = require('./fake-canvas');
const { applyRenames, readRenames } = require('../lib/renames');

const quiz = (title) => `### ${title}\n\n\`\`\`text\nType: juist/fout\nVraag: Wat is 1 + 1?\nJuist: Juist\nFeedback: Zie 3.1.\n\`\`\`\n`;
const page = (n) => `---\nmodule: ${n}\npublished: true\n---\n\n# Module ${n}\n\n## ${n}.1 Start\n\nTekst.\n\n${quiz(`Test jezelf ${n}.1 – Start`)}`;
const GROUP = { id: 7, name: 'Test jezelf' };

async function setup(t) {
  const canvas = await startFakeCanvas({ groups: [GROUP] });
  const project = makeProject({
    withContent: false,
    files: { assets: null, 'content/module-3.md': page(3) },
    config: (c) => ({ ...c, baseUrl: canvas.baseUrl, courseId: canvas.courseId, blocks: {}, extraTocGroups: [] }),
    env: { CANVAS_TOKEN: 'test-token' },
  });
  t.after(async () => { project.cleanup(); await canvas.close(); });
  const run = async (...args) => {
    const r = await project.runAsync(['--json', ...args]);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    return parseEvents(r.stdout);
  };
  const posts = (suffix) => canvas.requests.filter((r) => r.method === 'POST' && r.path.endsWith(suffix)).length;
  const rename = (from, to) => {
    fs.renameSync(path.join(project.dir, 'content', from), path.join(project.dir, 'content', to));
  };
  return { canvas, project, run, posts, rename };
}

test('a renamed page keeps its Canvas page and its quiz: no orphan, nothing new', async (t) => {
  const { canvas, project, run, posts, rename } = await setup(t);
  await run();
  const before = JSON.parse(project.read('canvas-map.json'));
  assert.ok(before['module-3.md']);
  assert.strictEqual(posts('/pages'), 1);
  assert.strictEqual(posts('/quizzes'), 1);

  rename('module-3.md', 'module-5.md');
  project.write('canvas-renames.json', JSON.stringify({ renames: [{ from: 'module-3.md', to: 'module-5.md' }] }));
  canvas.reset();
  const events = await run();

  assert.strictEqual(posts('/pages'), 0, 'no new page');
  assert.strictEqual(posts('/quizzes'), 0, 'no new quiz');
  assert.deepStrictEqual(events.filter((e) => e.type === 'orphan'), [], 'no orphan');
  const after = JSON.parse(project.read('canvas-map.json'));
  assert.strictEqual(after['module-3.md'], undefined);
  assert.strictEqual(after['module-5.md'].page_id, before['module-3.md'].page_id);
  const quizKeys = (m) => Object.keys(m._quizzes || {});
  assert.deepStrictEqual(quizKeys(after), quizKeys(before).map((k) => k.replace('module-3.md#', 'module-5.md#')));
  assert.strictEqual(Object.values(after._quizzes)[0].id, Object.values(before._quizzes)[0].id);
  assert.ok(events.some((e) => e.type === 'progress' && e.step === 'rename'));

  // The same file again changes nothing: the old name is no longer in the map.
  canvas.reset();
  await run();
  assert.strictEqual(posts('/pages') + posts('/quizzes'), 0);
  assert.deepStrictEqual(JSON.parse(project.read('canvas-map.json'))['module-5.md'], after['module-5.md']);
});

test('without canvas-renames.json the rename gives an orphan and a new quiz', async (t) => {
  const { canvas, run, posts, rename } = await setup(t);
  await run();
  rename('module-3.md', 'module-5.md');
  canvas.reset();
  const events = await run();
  assert.strictEqual(posts('/quizzes'), 1, 'a new quiz');
  assert.ok(events.some((e) => e.type === 'orphan'), 'the old page is an orphan');
});

test('a dry run moves the keys in memory only', async (t) => {
  const { project, run, rename } = await setup(t);
  await run();
  const before = project.read('canvas-map.json');
  rename('module-3.md', 'module-5.md');
  project.write('canvas-renames.json', JSON.stringify({ renames: [{ from: 'module-3.md', to: 'module-5.md' }] }));
  const events = await run('--dry-run');
  assert.deepStrictEqual(events.filter((e) => e.type === 'orphan'), []);
  assert.strictEqual(project.read('canvas-map.json'), before, 'the map file is untouched');
});

test('applyRenames never overwrites an entry, moves quizzes and the front page, and skips unknown names', () => {
  const map = {
    'a.md': { page_id: 1, url: 'a' },
    'b.md': { page_id: 2, url: 'b' },
    'c.md': { page_id: 3, url: 'c' },
    _quizzes: { 'a.md#q': { id: '10' }, 'c.md#q': { id: '30' } },
    _frontPage: { file: 'c.md', page_id: 3, url: 'c' },
  };
  const { moved, conflicts } = applyRenames(map, [
    { from: 'a.md', to: 'b.md' }, // b.md is taken: left alone
    { from: 'c.md', to: 'd.md' },
    { from: 'x.md', to: 'y.md' }, // never sent: skipped
  ]);
  assert.deepStrictEqual(conflicts, [{ from: 'a.md', to: 'b.md' }]);
  assert.deepStrictEqual(moved, [{ from: 'c.md', to: 'd.md', quizzes: 1 }]);
  assert.deepStrictEqual(map['a.md'], { page_id: 1, url: 'a' });
  assert.deepStrictEqual(map['b.md'], { page_id: 2, url: 'b' });
  assert.deepStrictEqual(map['d.md'], { page_id: 3, url: 'c' });
  assert.strictEqual(map['c.md'], undefined);
  assert.deepStrictEqual(map._quizzes, { 'a.md#q': { id: '10' }, 'd.md#q': { id: '30' } });
  assert.strictEqual(map._frontPage.file, 'd.md');
});

test('a conflicting rename is a warning in a run', async (t) => {
  const { project, run } = await setup(t);
  project.write('content/module-4.md', page(4));
  await run();
  project.write('canvas-renames.json', JSON.stringify({ renames: [{ from: 'module-3.md', to: 'module-4.md' }] }));
  const events = await run('--dry-run');
  assert.ok(events.some((e) => e.type === 'warning' && e.code === 'rename-conflict'));
});

test('a malformed canvas-renames.json is refused', (t) => {
  const project = makeProject({ withContent: false });
  t.after(() => project.cleanup());
  for (const bad of ['{}', '{"renames":[{"from":"a.md","to":"a.md"}]}', '{"renames":[{"from":"../a.md","to":"b.md"}]}']) {
    project.write('canvas-renames.json', bad);
    assert.throws(() => readRenames(project.dir));
  }
  project.write('canvas-renames.json', '{"renames":[{"from":"a.md","to":"b.md"}]}');
  assert.deepStrictEqual(readRenames(project.dir), [{ from: 'a.md', to: 'b.md' }]);
});
