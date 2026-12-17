'use strict';
// sync.js --exam against a fake Canvas: created unpublished and assigned to nobody, questions replaced
// only while unpublished, dates and settings always, items added in Canvas left alone, hot spot images
// in the quiz's storage, and nothing read about students.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { makeProject, parseEvents } = require('./helpers');
const { startFakeCanvas } = require('./fake-canvas');

const block = (q) => `\`\`\`text\n${q.trim()}\n\`\`\`\n`;
const EXAM = (question = 'Wat is 2 + 2?', extra = '') => `---\ntitle: Examen januari\ngroup: Examens\ntimeLimit: 60\n---\n\nSucces.\n\n`
  + block(`Type: meerkeuze\nPunten: 2\nVraag: ${question}\nOpties:\nA. 3\nB. 4\nJuist: B`)
  + block('Type: open vraag\nPunten: 3\nVraag: Leg uit.') + extra;
const HOTSPOT = block('Type: hotspot\nVraag: Klik op de router.\nAfbeelding: images/net.png\nZone: rechthoek 10 10 50 50');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const CODE = 'geheim-4321';

async function setup(t, files = {}, canvasOptions = {}) {
  const canvas = await startFakeCanvas({ groups: [{ id: 7, name: 'Test jezelf', group_weight: 0 }], ...canvasOptions });
  const project = makeProject({
    withContent: false,
    files: { assets: null, 'exams/jan.md': EXAM(), ...files },
    config: (c) => ({ ...c, baseUrl: canvas.baseUrl, courseId: canvas.courseId, blocks: {}, extraTocGroups: [] }),
    env: { CANVAS_TOKEN: 'test-token' },
  });
  t.after(async () => { project.cleanup(); await canvas.close(); });
  const run = (args = [], env = { EXAM_ACCESS_CODE: CODE }) => project.runAsync(['--exam', 'exams/jan.md', '--json', ...args], 'sync.js', env);
  const publish = async (args, env) => {
    const r = await run(args, env);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const events = parseEvents(r.stdout);
    return { r, events, result: events[events.length - 1], exam: events.find((e) => e.type === 'exam') };
  };
  const writes = () => canvas.requests.filter((r) => r.method !== 'GET');
  const map = () => JSON.parse(project.read('canvas-map.json'))._exams['exams/jan.md'];
  return { canvas, project, run, publish, writes, map };
}

test('a new exam: unpublished, assigned to nobody, in its group with weight 0, dates and code set', async (t) => {
  const { canvas, project, publish, map } = await setup(t, {
    'exam-publish.json': JSON.stringify({ unlockAt: '2027-01-20T08:00:00Z', dueAt: '2027-01-20T10:00:00Z', lockAt: null }),
  });
  const { r, exam, result } = await publish();
  assert.strictEqual(exam.action, 'created');
  assert.strictEqual(result.questionsReplaced, true);

  assert.strictEqual(canvas.quizzes.length, 1);
  const q = canvas.quizzes[0];
  assert.strictEqual(q.published, false);
  assert.strictEqual(q.only_visible_to_overrides, true, 'assigned to nobody');
  assert.ok(!canvas.requests.some((x) => /overrides/.test(x.path)), 'no overrides made');
  assert.deepStrictEqual(canvas.groups.find((g) => g.name === 'Examens'), { id: q.assignment_group_id, name: 'Examens', group_weight: 0 });
  assert.strictEqual(q.points_possible, 5);
  assert.strictEqual(q.unlock_at, '2027-01-20T08:00:00Z');
  assert.strictEqual(q.due_at, '2027-01-20T10:00:00Z');
  assert.strictEqual(q.lock_at, null);
  assert.strictEqual(q.quiz_settings.student_access_code, CODE);
  assert.strictEqual(q.quiz_settings.session_time_limit_in_seconds, 3600);
  assert.deepStrictEqual(q.items.map((i) => i.entry.interaction_type_slug), ['choice', 'essay']);
  assert.deepStrictEqual(map().items, q.items.map((i) => i.id), 'the ids of the items the tool made');
  assert.match(map().hash, /^[0-9a-f]{64}$/);

  // The access code is only in what Canvas receives.
  assert.ok(!project.read('canvas-map.json').includes(CODE));
  assert.ok(!(r.stdout + r.stderr).includes(CODE));
});

test('publishing again without changed questions only updates settings, dates and code', async (t) => {
  const { canvas, project, publish, writes } = await setup(t);
  await publish();
  const items = canvas.quizzes[0].items.map((i) => i.id);
  canvas.reset();
  project.write('exam-publish.json', JSON.stringify({ dueAt: '2027-02-01T10:00:00Z' }));
  project.write('exams/jan.md', EXAM().replace('timeLimit: 60', 'timeLimit: 90'));

  const { exam } = await publish([], { EXAM_ACCESS_CODE: 'nieuw' });
  assert.strictEqual(exam.action, 'settings');
  assert.strictEqual(exam.questionsReplaced, false);
  assert.deepStrictEqual(writes().map((w) => w.method), ['PATCH'], 'only the quiz settings');
  const q = canvas.quizzes[0];
  assert.strictEqual(q.due_at, '2027-02-01T10:00:00Z');
  assert.strictEqual(q.quiz_settings.session_time_limit_in_seconds, 5400);
  assert.strictEqual(q.quiz_settings.student_access_code, 'nieuw');
  assert.deepStrictEqual(q.items.map((i) => i.id), items);
  assert.ok(!canvas.requests.some((x) => x.path.includes('/assignments/')), 'the published state is not even read');
});

test('changed questions are replaced while unpublished; items added in Canvas stay', async (t) => {
  const { canvas, project, publish, map } = await setup(t);
  await publish();
  const bank = { id: '999', entry_type: 'BankEntry', entry: { title: 'Uit de itembank' } };
  canvas.quizzes[0].items.push(bank);
  const before = map().items;

  project.write('exams/jan.md', EXAM('Wat is 3 + 1?'));
  const { exam } = await publish();
  assert.strictEqual(exam.action, 'updated');
  assert.strictEqual(exam.questionsReplaced, true);
  const items = canvas.quizzes[0].items;
  assert.ok(items.includes(bank), 'the bank entry added by hand stays');
  assert.strictEqual(items.length, 3);
  assert.ok(before.every((id) => !items.some((i) => i.id === id)), 'the old questions are gone');
  assert.match(items.find((i) => i.entry.interaction_type_slug === 'choice').entry.item_body, /3 \+ 1/);
  assert.deepStrictEqual(map().items, items.filter((i) => i !== bank).map((i) => i.id));
  assert.strictEqual(canvas.quizzes[0].published, false, 'the published state is never changed');
  assert.strictEqual(canvas.quizzes[0].only_visible_to_overrides, true);
});

test('a published exam: changed questions are refused before anything is written; dates still change', async (t) => {
  const { canvas, project, run, publish, writes } = await setup(t);
  await publish();
  canvas.quizzes[0].published = true; // the teacher published it in Canvas
  canvas.reset();

  project.write('exams/jan.md', EXAM('Wat is 3 + 1?'));
  const r = await run();
  assert.strictEqual(r.status, 1);
  const error = parseEvents(r.stdout).find((e) => e.type === 'error');
  assert.strictEqual(error.code, 'exam-published');
  assert.deepStrictEqual(writes(), [], 'nothing was written');

  // Only dates: allowed.
  project.write('exams/jan.md', EXAM());
  project.write('exam-publish.json', JSON.stringify({ lockAt: '2027-01-21T12:00:00Z' }));
  const { exam } = await publish();
  assert.strictEqual(exam.action, 'settings');
  assert.strictEqual(canvas.quizzes[0].lock_at, '2027-01-21T12:00:00Z');
  assert.strictEqual(canvas.quizzes[0].published, true, 'left published');
});

test('hot spot images go to the quiz storage, not to the course files', async (t) => {
  const { canvas, project, publish } = await setup(t, { 'exams/jan.md': EXAM(undefined, HOTSPOT) });
  fs.mkdirSync(path.join(project.dir, 'exams', 'images'), { recursive: true });
  fs.writeFileSync(path.join(project.dir, 'exams', 'images', 'net.png'), PNG);
  const { r } = await publish();

  assert.strictEqual(canvas.uploads.length, 1);
  assert.strictEqual(canvas.uploads[0].contentType, 'image/png');
  assert.strictEqual(canvas.uploads[0].size, PNG.length);
  const upload = canvas.requests.find((x) => x.path.startsWith('/media-upload/'));
  assert.strictEqual(upload.auth, undefined, 'the token never goes to the storage address');
  assert.ok(!canvas.requests.some((x) => /\/files\b/.test(x.path)), 'nothing in the course files');
  const item = canvas.quizzes[0].items.find((i) => i.entry.interaction_type_slug === 'hot-spot');
  assert.strictEqual(item.entry.interaction_data.image_url, `${canvas.baseUrl}${canvas.uploads[0].path}`, 'the address without its signature');
  assert.ok(!(r.stdout + project.read('canvas-map.json')).includes('signature'));

  // A new image is a changed question.
  canvas.reset();
  fs.writeFileSync(path.join(project.dir, 'exams', 'images', 'net.png'), Buffer.concat([PNG, PNG]));
  assert.strictEqual((await publish()).exam.questionsReplaced, true);
  assert.strictEqual(canvas.uploads.length, 2);
});

test('an exam deleted in Canvas is created again, with a warning', async (t) => {
  const { canvas, publish } = await setup(t);
  await publish();
  canvas.quizzes.length = 0;
  const { events, exam } = await publish();
  assert.strictEqual(exam.action, 'recreated');
  assert.ok(events.some((e) => e.type === 'warning' && e.code === 'exam-recreated'));
  assert.strictEqual(canvas.quizzes[0].only_visible_to_overrides, true);
});

test('nothing about students is read: only the quiz, its items, the group list and the published flag', async (t) => {
  const { canvas, project, publish } = await setup(t);
  await publish();
  project.write('exams/jan.md', EXAM('Wat is 3 + 1?'));
  await publish();
  const reads = [...new Set(canvas.requests.filter((r) => r.method === 'GET').map((r) => r.path.replace(/\d+/g, ':id')))].sort();
  assert.deepStrictEqual(reads, [
    '/api/quiz/v:id/courses/:id/quizzes/:id',
    '/api/v:id/courses/:id/assignment_groups',
    '/api/v:id/courses/:id/assignments/:id',
  ]);
  assert.ok(!canvas.requests.some((r) => /submission|users|enrollments|students|overrides/.test(r.path)));
});

test('--exam: problems stop it, a dry run writes the payload without the code, other flags are refused', async (t) => {
  const { canvas, project, run } = await setup(t, { 'exams/fout.md': '---\ntitle: Fout\n---\n\n' + block('Type: formule\nVraag: [x]?\nFormule: x +') });
  let r = await project.runAsync(['--exam', 'exams/fout.md', '--json']);
  assert.strictEqual(r.status, 1);
  const events = parseEvents(r.stdout);
  assert.ok(events.some((e) => e.type === 'warning' && e.code === 'exam-invalid'));
  assert.strictEqual(events.find((e) => e.type === 'error').code, 'blocked-exam');
  assert.strictEqual(canvas.requests.length, 0);

  r = await run(['--dry-run']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const payload = project.read('out/exams/jan.json');
  assert.ok(!payload.includes(CODE));
  assert.strictEqual(JSON.parse(payload).quiz.quiz_settings.require_student_access_code, true);
  assert.strictEqual(canvas.requests.length, 0);

  for (const flag of [['--only', 'module-1.md'], ['--with-pdf'], ['--with-glossary']]) {
    r = await run(flag);
    assert.strictEqual(r.status, 1);
    assert.strictEqual(parseEvents(r.stdout).find((e) => e.type === 'error').code, 'usage', flag[0]);
  }
  for (const bad of ['content/module-1.md', 'exams/../x.md', 'exams/nee.md']) {
    r = await project.runAsync(['--exam', bad, '--json']);
    assert.strictEqual(r.status, 1, bad);
  }
});

test('a course publish never reads exams/', async (t) => {
  const { canvas, project } = await setup(t, {
    'content/module-1.md': '---\nmodule: 1\npublished: true\n---\n\n# Module 1\n\nTekst.\n',
    'exams/jan.md': '---\ntitle: Kapot\n---\n\n' + block('Type: onbekend\nVraag: ?'), // would stop an exam publish
  });
  const r = await project.runAsync(['--json']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.strictEqual(canvas.quizzes.length, 0);
  assert.ok(!('_exams' in JSON.parse(project.read('canvas-map.json'))));
  assert.ok(!r.stdout.includes('exams/'));
});
