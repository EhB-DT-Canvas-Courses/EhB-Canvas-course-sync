'use strict';
// sync.js --assignment against a fake Canvas: created unpublished and assigned to nobody, the description
// rendered like a page, images in the course Files, points and the like only while unpublished, what the
// tool doesn't manage left alone, orphans reported and nothing deleted.

const test = require('node:test');
const assert = require('node:assert');
const { makeProject, parseEvents } = require('./helpers');
const { startFakeCanvas } = require('./fake-canvas');
const { createRenderer } = require('../lib/render');

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const FM = (o = {}) => '---\n' + Object.entries({ title: 'Opdracht 1', group: 'Opdrachten', points: 20, submission: '[upload, text]', fileTypes: 'pdf', ...o })
  .filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join('\n') + '\n---\n\n';
const BODY = 'Lees eerst [module 1](module-1.md#intro).\n\n![Het netwerk](images/net.png)\n\n## Wat je doet\n\nMaak een ontwerp.\n';

async function setup(t, files = {}, canvasOptions = {}) {
  const canvas = await startFakeCanvas({ groups: [{ id: 7, name: 'Examens', group_weight: 30 }], ...canvasOptions });
  const project = makeProject({
    withContent: false,
    files: { assets: null, 'assignments/opdracht-1.md': FM() + BODY, 'canvas-map.json': JSON.stringify({ 'module-1.md': { url: 'module-1-start' } }), ...files },
    config: (c) => ({ ...c, baseUrl: canvas.baseUrl, courseId: canvas.courseId, blocks: {}, extraTocGroups: [], files: { hidden: true } }),
    env: { CANVAS_TOKEN: 'test-token' },
  });
  project.write('assignments/images/net.png', PNG);
  t.after(async () => { project.cleanup(); await canvas.close(); });
  const run = (args = []) => project.runAsync(['--assignment', 'assignments/opdracht-1.md', '--json', ...args]);
  const publish = async (args) => {
    const r = await run(args);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const events = parseEvents(r.stdout);
    return { events, result: events[events.length - 1], assignment: events.find((e) => e.type === 'assignment') };
  };
  const writes = () => canvas.requests.filter((r) => r.method !== 'GET');
  const map = () => JSON.parse(project.read('canvas-map.json'));
  return { canvas, project, run, publish, writes, map };
}

const errorOf = (r) => parseEvents(r.stdout).find((e) => e.type === 'error');

test('a new assignment: unpublished, assigned to nobody, in its group with weight 0, with its settings and dates', async (t) => {
  const { canvas, project, publish, map } = await setup(t, {
    'assignment-publish.json': JSON.stringify({ unlockAt: '2027-01-10T08:00:00Z', dueAt: '2027-01-20T22:00:00Z', lockAt: null }),
  });
  const { assignment, result } = await publish();
  assert.strictEqual(assignment.action, 'created');
  assert.strictEqual(result.action, 'created');

  assert.strictEqual(canvas.assignments.length, 1);
  const a = canvas.assignments[0];
  assert.strictEqual(a.published, false);
  assert.strictEqual(a.only_visible_to_overrides, true, 'assigned to nobody');
  assert.ok(!canvas.requests.some((x) => /overrides/.test(x.path)), 'no overrides made');
  const group = canvas.groups.find((g) => g.name === 'Opdrachten');
  assert.deepStrictEqual(group, { id: a.assignment_group_id, name: 'Opdrachten', group_weight: 0 });
  assert.strictEqual(canvas.groups.find((g) => g.name === 'Examens').group_weight, 30, 'other groups untouched');
  assert.strictEqual(a.name, 'Opdracht 1');
  assert.strictEqual(a.points_possible, 20);
  assert.deepStrictEqual(a.submission_types, ['online_upload', 'online_text_entry']);
  assert.deepStrictEqual(a.allowed_extensions, ['pdf']);
  assert.strictEqual(a.allowed_attempts, -1);
  assert.strictEqual(a.unlock_at, '2027-01-10T08:00:00Z');
  assert.strictEqual(a.due_at, '2027-01-20T22:00:00Z');
  assert.strictEqual(a.lock_at, null);

  const entry = map()._assignments['assignments/opdracht-1.md'];
  assert.strictEqual(entry.id, String(a.id));
  assert.strictEqual(entry.url, `${canvas.baseUrl}/courses/${canvas.courseId}/assignments/${a.id}`);
  assert.match(entry.fixed, /^[0-9a-f]{64}$/);
  assert.ok(!project.read('canvas-map.json').includes('2027-01'), 'no dates in canvas-map.json');
});

test('the description is a page body: links to Canvas pages, images uploaded to the course Files, page look without the overview', async (t) => {
  const { canvas, project, publish, map } = await setup(t);
  await publish();
  const html = canvas.assignments[0].description;
  const course = `${canvas.baseUrl}/courses/${canvas.courseId}`;

  // Images: uploaded once, in the tool's folder, hidden as the config says, and remembered under _files.
  assert.strictEqual(canvas.files.length, 1);
  assert.strictEqual(canvas.files[0].folder, 'course-sync/assignments/images');
  assert.strictEqual(canvas.files[0].hidden, true);
  assert.ok(canvas.files[0].size > PNG.length, 'the image was sent');
  assert.deepStrictEqual(Object.keys(map()._files), ['assignments/images/net.png']);
  assert.ok(html.includes(`src="${course}/files/${canvas.files[0].id}/preview"`), html);
  assert.ok(html.includes(`href="${course}/pages/module-1-start#intro"`), 'a link to a page goes to the page in Canvas');

  // The same body the page renderer makes, in the page wrapper without the overview or its column.
  const config = JSON.parse(project.read('course.config.json'));
  const renderer = createRenderer(config, {});
  const analyzed = renderer.analyze(FM() + BODY, 'opdracht-1.md');
  assert.strictEqual(analyzed.sections.length, 1);
  assert.match(html, /^<a id="cs_top"><\/a>\n<div class="cs_page"[^>]*>\n<div class="cs_assignment">\n<div class="cs_section cs_intro"/);
  assert.ok(!html.includes('cs_overview') && !html.includes('cs_content'), 'no overview, no content column');
  assert.ok(html.includes('id="wat-je-doet"'));
  assert.ok(!/<style/.test(html) && html.includes('style="'), 'CSS inlined');

  // A second send uploads nothing again.
  canvas.reset();
  await publish();
  assert.strictEqual(canvas.files.length, 1);
  assert.ok(!canvas.requests.some((r) => r.path.endsWith('/files')));
});

test('unpublished in Canvas: everything is sent again, also points and the group', async (t) => {
  const { canvas, project, publish, map } = await setup(t);
  await publish();
  const before = map()._assignments['assignments/opdracht-1.md'].fixed;
  project.write('assignments/opdracht-1.md', FM({ points: 25, group: 'Projecten' }) + BODY);
  canvas.reset();
  const { assignment } = await publish();
  assert.strictEqual(assignment.action, 'updated');
  const a = canvas.assignments[0];
  assert.strictEqual(a.points_possible, 25);
  assert.strictEqual(a.assignment_group_id, canvas.groups.find((g) => g.name === 'Projecten').id);
  assert.strictEqual(canvas.assignments.length, 1);
  assert.notStrictEqual(map()._assignments['assignments/opdracht-1.md'].fixed, before);
  const put = canvas.requests.find((r) => r.method === 'PUT');
  assert.ok(!('published' in put.body.assignment) && !('only_visible_to_overrides' in put.body.assignment), 'never the state or assignees');
});

test('published in Canvas: points changed -> refused before anything is written', async (t) => {
  const { canvas, project, run, publish, writes, map } = await setup(t);
  await publish();
  canvas.assignments[0].published = true;
  const mapBefore = project.read('canvas-map.json');
  project.write('assignments/opdracht-1.md', FM({ points: 30 }) + BODY.replace('net.png', 'net2.png'));
  project.write('assignments/images/net2.png', Buffer.concat([PNG, Buffer.from('x')]));
  canvas.reset();

  const r = await run();
  assert.strictEqual(r.status, 1);
  assert.strictEqual(errorOf(r).code, 'assignment-published');
  assert.deepStrictEqual(writes(), [], 'nothing written, no image uploaded');
  assert.strictEqual(canvas.assignments[0].points_possible, 20);
  assert.strictEqual(project.read('canvas-map.json'), mapBefore);
  assert.ok(map()._assignments);
});

test('published in Canvas: a new title, text and dates go along; points, rubric and peer review set in Canvas stay', async (t) => {
  const { canvas, project, publish, map } = await setup(t);
  await publish();
  const a = canvas.assignments[0];
  Object.assign(a, { published: true, points_possible: 40, rubric: [{ id: 'r1' }], peer_reviews: true, omit_from_final_grade: true, group_category_id: 5 });
  const fixed = map()._assignments['assignments/opdracht-1.md'].fixed;
  project.write('assignments/opdracht-1.md', FM({ title: 'Opdracht 1 (nieuw)' }) + BODY.replace('Maak een ontwerp.', 'Maak twee ontwerpen.'));
  project.write('assignment-publish.json', JSON.stringify({ dueAt: '2027-02-01T22:00:00Z' }));
  canvas.reset();

  const { assignment } = await publish();
  assert.strictEqual(assignment.action, 'text');
  assert.strictEqual(a.name, 'Opdracht 1 (nieuw)');
  assert.ok(a.description.includes('Maak twee ontwerpen.'));
  assert.strictEqual(a.due_at, '2027-02-01T22:00:00Z');
  assert.strictEqual(a.points_possible, 40, 'a change made in Canvas stays');
  assert.deepStrictEqual(a.rubric, [{ id: 'r1' }]);
  assert.strictEqual(a.peer_reviews, true);
  assert.strictEqual(a.omit_from_final_grade, true);
  assert.strictEqual(a.group_category_id, 5);
  assert.strictEqual(a.published, true);
  const put = canvas.requests.find((r) => r.method === 'PUT');
  assert.deepStrictEqual(Object.keys(put.body.assignment).sort(), ['description', 'due_at', 'name']);
  assert.ok(!canvas.requests.some((r) => /assignment_groups/.test(r.path)), 'the group is not even looked up');
  assert.strictEqual(map()._assignments['assignments/opdracht-1.md'].fixed, fixed);
});

test('deleted in Canvas: created again, with a warning', async (t) => {
  const { canvas, publish, map } = await setup(t);
  await publish();
  const oldId = map()._assignments['assignments/opdracht-1.md'].id;
  canvas.assignments.length = 0;
  const { events, assignment } = await publish();
  assert.strictEqual(assignment.action, 'recreated');
  assert.ok(events.some((e) => e.type === 'warning' && e.code === 'assignment-recreated'));
  assert.notStrictEqual(map()._assignments['assignments/opdracht-1.md'].id, oldId);
  assert.strictEqual(canvas.assignments[0].only_visible_to_overrides, true);
  assert.strictEqual(canvas.assignments[0].published, false);
});

test('a file that is gone: reported as an orphan, nothing deleted', async (t) => {
  const { canvas, project, publish } = await setup(t);
  await publish();
  project.write('assignments/opdracht-2.md', FM({ title: 'Opdracht 2' }) + 'Tekst.\n');
  await project.runAsync(['--assignment', 'assignments/opdracht-2.md', '--json']);
  project.write('assignments/opdracht-1.md', '');
  require('fs').rmSync(`${project.dir}/assignments/opdracht-1.md`);
  canvas.reset();
  const r = await project.runAsync(['--assignment', 'assignments/opdracht-2.md', '--json']);
  assert.strictEqual(r.status, 0, r.stdout);
  const events = parseEvents(r.stdout);
  const orphans = events.filter((e) => e.type === 'orphan');
  assert.deepStrictEqual(orphans, [{ type: 'orphan', kind: 'assignment', file: 'assignments/opdracht-1.md', url: `${canvas.baseUrl}/courses/${canvas.courseId}/assignments/${canvas.assignments[0].id}` }]);
  assert.strictEqual(events[events.length - 1].orphans, 1);
  assert.strictEqual(canvas.assignments.length, 2);
  assert.ok(!canvas.requests.some((x) => x.method === 'DELETE'));
});

test('blocked: markers, a Test jezelf, a missing image, wrong settings; nothing sent', async (t) => {
  const { canvas, project, run, writes } = await setup(t);
  const cases = [
    [FM() + 'Tekst [CONTROLEREN] nog.\n', 'blocked-markers'],
    [FM() + '### Test jezelf 1\n\n```text\nType: meerkeuze\nVraag: x?\nOpties:\nA. a\nB. b\nJuist: A\n```\n', 'blocked-assignment'],
    [FM() + '![weg](images/weg.png)\n', 'blocked-images'],
    [FM({ points: 'veel' }) + 'Tekst.\n', 'blocked-assignment'],
  ];
  for (const [text, code] of cases) {
    project.write('assignments/opdracht-1.md', text);
    const r = await run();
    assert.strictEqual(r.status, 1, text);
    assert.strictEqual(errorOf(r).code, code, text);
  }
  assert.deepStrictEqual(writes(), []);
  assert.strictEqual(canvas.assignments.length, 0);
});

test('--dry-run: payload and description in out/assignments, image URLs at --asset-base-url, no Canvas', async (t) => {
  const { canvas, project, run } = await setup(t, { 'assignment-publish.json': JSON.stringify({ dueAt: '2027-01-20T22:00:00Z' }) });
  project.write('assignments/opdracht-1.md', FM() + BODY + '\nNog [CONTROLEREN].\n');
  const r = await run(['--dry-run', '--asset-base-url', 'https://studio.example/preview/abc?sig=1']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const events = parseEvents(r.stdout);
  assert.ok(events.some((e) => e.code === 'marker-blocking' && e.line === 17), 'a marker is reported with its line');
  assert.deepStrictEqual(project.list('out/assignments'), ['opdracht-1.html', 'opdracht-1.json']);
  const html = project.read('out/assignments/opdracht-1.html');
  assert.ok(html.includes('src="https://studio.example/preview/abc/assignments/images/net.png?sig=1"'), html);
  const { assignment } = JSON.parse(project.read('out/assignments/opdracht-1.json'));
  assert.strictEqual(assignment.description, html);
  assert.strictEqual(assignment.due_at, '2027-01-20T22:00:00Z');
  assert.ok(!('published' in assignment));
  assert.deepStrictEqual(canvas.requests, []);
});

test('usage: --assignment works alone, on files in assignments/', async (t) => {
  const { project } = await setup(t);
  for (const [args, message] of [
    [['--assignment'], /needs a file name/],
    [['--assignment', 'assignments/opdracht-1.md', '--exam', 'exams/x.md'], /doesn't work with --exam/],
    [['--assignment', 'assignments/opdracht-1.md', '--with-pdf'], /doesn't work with --with-pdf/],
    [['--assignment', 'assignments/opdracht-1.md', '--only', 'x.md'], /doesn't work with --only/],
    [['--assignment', '../content/x.md'], /is a \.md file in assignments\//],
    [['--assignment', 'assignments/nope.md'], /no such assignment/],
  ]) {
    const r = await project.runAsync([...args, '--json']);
    assert.strictEqual(r.status, 1, args.join(' '));
    const e = errorOf(r);
    assert.strictEqual(e.code, 'usage');
    assert.match(e.message, message);
  }
});

test('a normal publish never reads assignments/', async (t) => {
  const { canvas, project } = await setup(t, { 'content/module-1.md': '# Module 1\n\nTekst.\n', 'assignments/opdracht-1.md': FM() + '[CONTROLEREN] ![weg](images/weg.png)\n' });
  const r = await project.runAsync(['--json']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.strictEqual(canvas.assignments.length, 0);
  assert.ok(!r.stdout.includes('assignments/'));
});
