'use strict';
// Assignments (assignments/<name>.md): the front matter, the payload and the fixed fields.
// No Canvas here; test/assignmentsync.test.js sends assignments to the fake Canvas.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readAssignment, buildAssignmentPayload, assignmentPath, fixedHash, readDates } = require('../lib/assignment');

const read = (fm) => readAssignment('assignments/x.md', `---\n${fm}\n---\n\nTekst.\n`);

test('settings: every key, and the payload Canvas takes', () => {
  const a = read('title: Opdracht 1\ngroup: Opdrachten\npoints: 20\ngrading: pass-fail\nsubmission: [upload, text, url]\nfileTypes: pdf, .DOCX\nattempts: 2');
  assert.deepStrictEqual(a.problems, []);
  assert.deepStrictEqual(a.settings, {
    title: 'Opdracht 1', group: 'Opdrachten', points: 20, grading: 'pass-fail', submission: ['upload', 'text', 'url'], fileTypes: ['pdf', 'docx'], attempts: 2,
  });
  assert.deepStrictEqual(buildAssignmentPayload(a, { description: '<p>x</p>', groupId: 7, publish: { dueAt: '2027-01-20T10:00:00Z', lockAt: null } }), {
    name: 'Opdracht 1',
    description: '<p>x</p>',
    points_possible: 20,
    grading_type: 'pass_fail',
    submission_types: ['online_upload', 'online_text_entry', 'online_url'],
    allowed_extensions: ['pdf', 'docx'],
    allowed_attempts: 2,
    assignment_group_id: 7,
    due_at: '2027-01-20T10:00:00Z',
    lock_at: null,
  });
});

test('defaults: unlimited attempts, any file type, no group; every type has its Canvas name', () => {
  const a = read('title: T\npoints: 5\nsubmission: media');
  assert.deepStrictEqual(a.problems, []);
  const p = buildAssignmentPayload(a);
  assert.strictEqual(p.allowed_attempts, -1);
  assert.deepStrictEqual(p.allowed_extensions, []);
  assert.strictEqual(p.grading_type, 'points');
  assert.ok(!('assignment_group_id' in p));
  assert.ok(!('due_at' in p), 'a date only goes along when the publish gives it');
  for (const [type, canvas] of [['on-paper', 'on_paper'], ['none', 'none'], ['text', 'online_text_entry']]) {
    assert.deepStrictEqual(buildAssignmentPayload(read(`title: T\npoints: 1\nsubmission: ${type}`)).submission_types, [canvas]);
  }
  assert.strictEqual(buildAssignmentPayload(read('title: T\npoints: 1\nsubmission: upload\nattempts: onbeperkt')).allowed_attempts, -1);
  // not graded: points may be left out
  const ng = read('title: T\ngrading: not-graded\nsubmission: none');
  assert.deepStrictEqual(ng.problems, []);
  assert.strictEqual(buildAssignmentPayload(ng).points_possible, 0);
  assert.strictEqual(buildAssignmentPayload(ng).grading_type, 'not_graded');
});

test('wrong values are problems, unknown keys warnings', () => {
  const problems = (fm) => read(fm).problems.map((p) => p.replace('assignments/x.md: ', ''));
  assert.deepStrictEqual(problems('points: 1\nsubmission: upload'), ['title is missing']);
  assert.deepStrictEqual(problems('title: T\nsubmission: upload'), ['points is missing']);
  assert.deepStrictEqual(problems('title: T\npoints: -1\nsubmission: upload'), ['points must be a number from 0']);
  assert.deepStrictEqual(problems('title: T\npoints: 1'), ['submission is missing (one or more of upload, text, url, media, on-paper, none)']);
  assert.deepStrictEqual(problems('title: T\npoints: 1\nsubmission: [upload, fax]'), ['submission must be one or more of upload, text, url, media, on-paper, none']);
  assert.deepStrictEqual(problems('title: T\npoints: 1\nsubmission: [none, upload]'), ['submission "none" can\'t be combined with other types']);
  assert.deepStrictEqual(problems('title: T\npoints: 1\nsubmission: text\nfileTypes: pdf'), ['fileTypes only works with submission "upload"']);
  assert.deepStrictEqual(problems('title: T\npoints: 1\nsubmission: upload\nfileTypes: "p d f"'), ['fileTypes must be extensions such as pdf, docx']);
  assert.deepStrictEqual(problems('title: T\npoints: 1\nsubmission: upload\nattempts: 0'), ['attempts must be a whole number from 1, or "onbeperkt"']);
  assert.deepStrictEqual(problems('title: T\npoints: 1\nsubmission: upload\ngrading: letter'), ['grading must be one of points, pass-fail, percent, not-graded']);
  assert.deepStrictEqual(problems('title: T\npoints: 1\nsubmission: upload\ngroup: 3'), ['group must be a name']);
  assert.deepStrictEqual(read('title: T\npoints: 1\nsubmission: upload\nrubric: yes').warnings, ['assignments/x.md: unknown setting "rubric" is ignored']);
});

test('published: only the title, the description and the dates; never what the tool does not manage', () => {
  const a = read('title: T\ngroup: G\npoints: 3\nsubmission: upload');
  assert.deepStrictEqual(buildAssignmentPayload(a, { description: 'd', groupId: 9, textOnly: true, publish: { unlockAt: null } }),
    { name: 'T', description: 'd', unlock_at: null });
  const keys = Object.keys(buildAssignmentPayload(a, { description: 'd', groupId: 9, publish: { unlockAt: null, dueAt: null, lockAt: null } }));
  for (const never of ['published', 'only_visible_to_overrides', 'rubric', 'peer_reviews', 'group_category_id', 'moderated_grading', 'anonymous_grading', 'omit_from_final_grade', 'turnitin_enabled', 'assignment_overrides']) {
    assert.ok(!keys.includes(never), never);
  }
});

test('fixed fields: points, grading, submission types, file types, attempts and group; not the title or text', () => {
  const base = 'points: 3\nsubmission: upload\ngroup: G';
  const h = fixedHash(read(`title: T\n${base}`).settings);
  assert.strictEqual(fixedHash(read(`title: Andere titel\n${base}`).settings), h);
  for (const change of ['points: 4\nsubmission: upload\ngroup: G', 'points: 3\nsubmission: text\ngroup: G', 'points: 3\nsubmission: upload\ngroup: H',
    `${base}\ngrading: percent`, `${base}\nattempts: 1`, `${base}\nfileTypes: pdf`]) {
    assert.notStrictEqual(fixedHash(read(`title: T\n${change}`).settings), h, change);
  }
});

test('assignmentPath: only .md files directly in assignments/', () => {
  assert.deepStrictEqual(assignmentPath('/p', 'assignments/x.md'), { rel: 'assignments/x.md', abs: path.join('/p', 'assignments', 'x.md'), name: 'x.md' });
  assert.strictEqual(assignmentPath('/p', 'x.md').rel, 'assignments/x.md');
  for (const bad of ['assignments/../content/x.md', 'assignments/sub/x.md', 'assignments/x.txt', '', 'assignments/.x.md']) {
    assert.strictEqual(assignmentPath('/p', bad), null, bad);
  }
});

test('assignment-publish.json: dates or null, anything else refused', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'assignment-test-'));
  try {
    assert.deepStrictEqual(readDates(root, 'assignment-publish.json'), {});
    fs.writeFileSync(path.join(root, 'assignment-publish.json'), JSON.stringify({ dueAt: '2027-01-20T10:00:00Z', lockAt: null, other: 1 }));
    assert.deepStrictEqual(readDates(root, 'assignment-publish.json'), { dueAt: '2027-01-20T10:00:00Z', lockAt: null });
    fs.writeFileSync(path.join(root, 'assignment-publish.json'), JSON.stringify({ dueAt: 'morgen' }));
    assert.throws(() => readDates(root, 'assignment-publish.json'), /assignment-publish.json: dueAt must be a date/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
