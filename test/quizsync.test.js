'use strict';
// Which Canvas quiz a Test jezelf is written to, against a fake Canvas: a new one, the one in the map,
// or (without a map) the existing quiz with the same title. And --inventory, what the Markdown uses.

const test = require('node:test');
const assert = require('node:assert');
const { makeProject, parseEvents } = require('./helpers');
const { startFakeCanvas } = require('./fake-canvas');

const quiz = (title, question = 'Wat is 1 + 1?') => `### ${title}\n\n\`\`\`text\nType: juist/fout\nVraag: ${question}\nJuist: Juist\nFeedback: Zie 1.1.\n\`\`\`\n`;
const page = (n, ...quizzes) => `---\nmodule: ${n}\npublished: true\n---\n\n# Module ${n}\n\n## ${n}.1 Start\n\nTekst.\n\n${quizzes.join('\n')}`;
const GROUP = { id: 7, name: 'Test jezelf' };
const OTHER = { id: 8, name: 'Examen' };

async function setup(t, files, canvasOptions = {}, config = {}) {
  const canvas = await startFakeCanvas({ groups: [GROUP, OTHER], ...canvasOptions });
  const project = makeProject({
    withContent: false,
    files: { assets: null, ...files },
    config: (c) => ({ ...c, baseUrl: canvas.baseUrl, courseId: canvas.courseId, blocks: {}, extraTocGroups: [], ...config }),
    env: { CANVAS_TOKEN: 'test-token' },
  });
  t.after(async () => { project.cleanup(); await canvas.close(); });
  const publish = async () => {
    const r = await project.runAsync(['--json']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const events = parseEvents(r.stdout);
    return { events, quizzes: events.filter((e) => e.type === 'quiz'), stats: events[events.length - 1].quizzes };
  };
  const created = () => canvas.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/quizzes')).length;
  return { canvas, project, publish, created };
}

test('without a map, existing quizzes are taken over and none is created', async (t) => {
  const { canvas, project, publish, created } = await setup(t, {
    'content/module-1.md': page(1, quiz('Test jezelf 1.1 – A'), quiz('Test jezelf 1.2 – B')),
    'content/module-2.md': page(2, quiz('Test jezelf 2.1 – C')),
  });
  const first = await publish();
  assert.deepStrictEqual(first.stats, { created: 3, adopted: 0, updated: 0, unchanged: 0 });
  const before = JSON.parse(project.read('canvas-map.json'))._quizzes;

  require('fs').rmSync(require('path').join(project.dir, 'canvas-map.json'));
  canvas.reset();
  const second = await publish();
  assert.strictEqual(created(), 0);
  assert.deepStrictEqual(second.stats, { created: 0, adopted: 3, updated: 0, unchanged: 0 });
  assert.deepStrictEqual(second.quizzes.map((e) => e.action), ['adopted', 'adopted', 'adopted']);
  assert.deepStrictEqual(JSON.parse(project.read('canvas-map.json'))._quizzes, before, 'the same ids, links and hashes');
  assert.deepStrictEqual(canvas.quizzes.map((q) => q.items.length), [1, 1, 1], 'questions are replaced, not added');

  canvas.reset();
  assert.deepStrictEqual((await publish()).stats, { created: 0, adopted: 0, updated: 0, unchanged: 3 });
  assert.ok(!canvas.requests.some((r) => r.method === 'GET' && r.path.endsWith('/quizzes')), 'a known quiz needs no list');
});

test('a quiz with the same title in another group, or with another title, is left alone', async (t) => {
  const { canvas, publish } = await setup(t, { 'content/module-1.md': page(1, quiz('Test jezelf 1.1 – A')) }, {
    quizzes: [
      { id: '20', title: 'Test jezelf 1.1 – A', assignment_group_id: '8', items: [{ id: 1 }] },
      { id: '21', title: 'Test jezelf 1.1 – a', assignment_group_id: '7', items: [{ id: 2 }] },
    ],
  });
  assert.deepStrictEqual((await publish()).stats, { created: 1, adopted: 0, updated: 0, unchanged: 0 });
  assert.ok(!canvas.requests.some((r) => r.method !== 'GET' && /\/(quizzes|assignments)\/2[01]\b/.test(r.path)));
});

test('of several quizzes with the title the oldest is used, with a warning', async (t) => {
  const title = 'Test jezelf 1.1 – A';
  const { project, publish, created } = await setup(t, { 'content/module-1.md': page(1, quiz(title)) }, {
    quizzes: ['101', '30', '29'].map((id) => ({ id, title, assignment_group_id: '7' })),
  });
  const { events, stats } = await publish();
  assert.strictEqual(stats.adopted, 1);
  assert.strictEqual(created(), 0);
  assert.strictEqual(JSON.parse(project.read('canvas-map.json'))._quizzes['module-1.md#test-jezelf-1-1-a'].id, '29');
  const warning = events.find((e) => e.code === 'quiz-adopted-ambiguous');
  assert.strictEqual(warning.file, 'content/module-1.md');
  assert.match(warning.message, /^3 quizzes in Canvas are called "Test jezelf 1\.1 – A"/);
});

test('two quizzes with one title each get their own', async (t) => {
  const { project, publish } = await setup(t, {
    'content/module-1.md': page(1, quiz('Test jezelf')), 'content/module-2.md': page(2, quiz('Test jezelf')),
  }, { quizzes: ['30', '31'].map((id) => ({ id, title: 'Test jezelf', assignment_group_id: '7' })) });
  assert.strictEqual((await publish()).stats.adopted, 2);
  assert.deepStrictEqual(Object.values(JSON.parse(project.read('canvas-map.json'))._quizzes).map((q) => q.id), ['30', '31']);
});

test('a new {#id} still makes a fresh quiz: the old one is in the map', async (t) => {
  const { project, publish, created } = await setup(t, { 'content/module-1.md': page(1, quiz('Test jezelf 1.1 – A')) });
  await publish();
  project.write('content/module-1.md', page(1, quiz('Test jezelf 1.1 – A {#tj-v2}')));
  assert.deepStrictEqual((await publish()).stats, { created: 1, adopted: 0, updated: 0, unchanged: 0 });
  assert.strictEqual(created(), 2);
});

test('without a configured group the title alone decides', async (t) => {
  const { publish } = await setup(t, { 'content/module-1.md': page(1, quiz('Test jezelf 1.1 – A')) }, {
    quizzes: [{ id: '20', title: 'Test jezelf 1.1 – A', assignment_group_id: '3' }],
  }, { quizzes: { assignmentGroup: null } });
  assert.strictEqual((await publish()).stats.adopted, 1);
});

test('--inventory lists the pages, quizzes and files the Markdown uses', (t) => {
  const project = makeProject({
    withContent: false,
    files: {
      'content/_sjabloon.md': '# Sjabloon\n',
      'content/module-1.md': `${page(1, quiz('Test jezelf 1.1 – A'))}\n![x](images/x.png) ![weg](images/weg.png) [zip](files/a.zip) ![ver](https://example.org/y.png)\n`,
      'content/images/x.png': 'png',
      'content/images/ongebruikt.png': 'png',
      'content/files/a.zip': 'zip',
    },
    config: (c) => ({ ...c, blocks: { oefening: { logo: 'assets/oefening.png' } }, extraTocGroups: [] }),
  });
  t.after(() => project.cleanup());
  const r = project.run(['--dry-run', '--json', '--inventory', '.canvas/inventory.json']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const inventory = JSON.parse(project.read('.canvas/inventory.json'));
  assert.deepStrictEqual(inventory.pages, ['module-1.md']);
  assert.deepStrictEqual(inventory.quizzes, ['module-1.md#test-jezelf-1-1-a']);
  assert.ok(inventory.files.includes('content/images/weg.png'), 'a missing file is still in use');
  assert.ok(inventory.files.includes('assets/oefening.png'));
  assert.deepStrictEqual(inventory.files.filter((f) => f.startsWith('content/')),
    ['content/files/a.zip', 'content/images/weg.png', 'content/images/x.png']);

  assert.match(project.run(['--json', '--inventory', 'x.json']).stdout, /only works with --dry-run/);
});
