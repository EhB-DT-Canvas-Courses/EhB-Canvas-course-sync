'use strict';
// One assignment: assignments/<name>.md -> a Canvas assignment.
//
// The front matter holds the settings; the text is the description, written and rendered like a page
// (sync.js renders it with the page renderer). Dates are never in the file: they come with the publish
// (assignment-publish.json), so they don't end up in a repository.
//
// What the tool doesn't manage (rubrics, peer review, group assignments, moderated or anonymous grading,
// plagiarism checks, "don't count towards the final grade") is never sent, so a setting made in Canvas stays.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const matter = require('gray-matter');

const ASSIGNMENTS_DIR = 'assignments';
const PUBLISH_FILE = 'assignment-publish.json';
const KNOWN = new Set(['title', 'group', 'points', 'grading', 'submission', 'fileTypes', 'attempts']);
const GRADING = { points: 'points', 'pass-fail': 'pass_fail', percent: 'percent', 'not-graded': 'not_graded' };
const SUBMISSION = {
  upload: 'online_upload', text: 'online_text_entry', url: 'online_url', media: 'media_recording', 'on-paper': 'on_paper', none: 'none',
};
// Canvas allows these only on their own.
const ALONE = ['on-paper', 'none'];

/** assignments/x.md, x.md or a path into assignments/ -> { rel: "assignments/x.md", abs, name: "x.md" }; null otherwise. */
function assignmentPath(root, arg) {
  const rel = String(arg || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const name = rel.startsWith(`${ASSIGNMENTS_DIR}/`) ? rel.slice(ASSIGNMENTS_DIR.length + 1) : rel;
  if (!/^[a-z0-9][a-z0-9._-]*\.md$/i.test(name)) return null;
  return { rel: `${ASSIGNMENTS_DIR}/${name}`, abs: path.join(root, ASSIGNMENTS_DIR, name), name };
}

/** Read and validate the settings of one assignment. Problems stop a publish; warnings don't. */
function readAssignment(rel, raw) {
  const problems = [];
  const warnings = [];
  let fm = {};
  try {
    fm = matter(raw).data || {};
  } catch (err) {
    problems.push(`${rel}: the front matter can't be read (${err.message})`);
  }
  for (const key of Object.keys(fm)) if (!KNOWN.has(key)) warnings.push(`${rel}: unknown setting "${key}" is ignored`);
  return { rel, settings: readSettings(fm, rel, problems), problems, warnings };
}

function readSettings(fm, rel, problems) {
  const bad = (key, what) => problems.push(`${rel}: ${key} ${what}`);

  const title = typeof fm.title === 'string' ? fm.title.trim() : '';
  if (!title) bad('title', 'is missing');
  if (fm.group !== undefined && fm.group !== null && (typeof fm.group !== 'string' || !fm.group.trim())) bad('group', 'must be a name');

  let grading = 'points';
  if (fm.grading !== undefined) {
    if (Object.hasOwn(GRADING, fm.grading)) grading = fm.grading;
    else bad('grading', `must be one of ${Object.keys(GRADING).join(', ')}`);
  }

  let points = null;
  if (fm.points !== undefined && fm.points !== null) {
    if (typeof fm.points === 'number' && Number.isFinite(fm.points) && fm.points >= 0) points = fm.points;
    else bad('points', 'must be a number from 0');
  } else if (grading === 'not-graded') {
    points = 0;
  } else {
    bad('points', 'is missing');
  }

  let submission = [];
  const list = typeof fm.submission === 'string' ? fm.submission.split(',').map((s) => s.trim()).filter(Boolean) : fm.submission;
  if (list === undefined || list === null || (Array.isArray(list) && !list.length)) {
    bad('submission', `is missing (one or more of ${Object.keys(SUBMISSION).join(', ')})`);
  } else if (!Array.isArray(list) || list.some((s) => !Object.hasOwn(SUBMISSION, s))) {
    bad('submission', `must be one or more of ${Object.keys(SUBMISSION).join(', ')}`);
  } else {
    submission = [...new Set(list)];
    const alone = submission.find((s) => ALONE.includes(s));
    if (alone && submission.length > 1) bad('submission', `"${alone}" can't be combined with other types`);
  }

  let fileTypes = [];
  if (fm.fileTypes !== undefined && fm.fileTypes !== null && fm.fileTypes !== '') {
    const types = (Array.isArray(fm.fileTypes) ? fm.fileTypes : String(fm.fileTypes).split(','))
      .map((t) => String(t).trim().replace(/^\./, '').toLowerCase()).filter(Boolean);
    if (types.some((t) => !/^[a-z0-9]+$/.test(t))) bad('fileTypes', 'must be extensions such as pdf, docx');
    else if (!submission.includes('upload')) bad('fileTypes', 'only works with submission "upload"');
    else fileTypes = [...new Set(types)];
  }

  let attempts = null; // unlimited
  if (fm.attempts !== undefined && fm.attempts !== null && fm.attempts !== 'onbeperkt') {
    if (Number.isInteger(fm.attempts) && fm.attempts >= 1) attempts = fm.attempts;
    else bad('attempts', 'must be a whole number from 1, or "onbeperkt"');
  }

  return {
    title,
    group: typeof fm.group === 'string' && fm.group.trim() ? fm.group.trim() : null,
    points,
    grading,
    submission,
    fileTypes,
    attempts,
  };
}

/**
 * What only changes while the assignment is unpublished in Canvas: points, grading, submission types
 * (with file types and attempts) and the group. Their hash is kept in canvas-map.json.
 */
function fixedFields(settings) {
  return {
    points_possible: settings.points,
    grading_type: GRADING[settings.grading],
    submission_types: settings.submission.map((s) => SUBMISSION[s]),
    allowed_extensions: settings.submission.includes('upload') ? settings.fileTypes : [],
    allowed_attempts: settings.attempts === null ? -1 : settings.attempts,
    group: settings.group,
  };
}

const fixedHash = (settings) => crypto.createHash('sha256').update(JSON.stringify(fixedFields(settings))).digest('hex');

/**
 * The assignment as Canvas takes it. o.description: the rendered HTML; o.publish: { unlockAt, dueAt,
 * lockAt } (null clears, a missing key leaves the date alone); o.groupId; o.textOnly: only the title,
 * the description and the dates (a published assignment).
 */
function buildAssignmentPayload(assignment, o = {}) {
  const s = assignment.settings;
  const payload = { name: s.title, description: o.description ?? '' };
  if (!o.textOnly) {
    const { group, ...fixed } = fixedFields(s);
    Object.assign(payload, fixed);
    if (o.groupId) payload.assignment_group_id = o.groupId;
  }
  if (o.publish) {
    for (const [key, field] of [['unlockAt', 'unlock_at'], ['dueAt', 'due_at'], ['lockAt', 'lock_at']]) {
      if (key in o.publish) payload[field] = o.publish[key] || null;
    }
  }
  return payload;
}

/** exam-publish.json or assignment-publish.json: { unlockAt, dueAt, lockAt } as ISO 8601 or null. */
function readDates(root, name) {
  const file = path.join(root, name);
  if (!fs.existsSync(file)) return {};
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = {};
  for (const key of ['unlockAt', 'dueAt', 'lockAt']) {
    if (!(key in data)) continue;
    const v = data[key];
    if (v !== null && (typeof v !== 'string' || Number.isNaN(Date.parse(v)))) throw new Error(`${name}: ${key} must be a date (ISO 8601) or null`);
    out[key] = v;
  }
  return out;
}

module.exports = {
  ASSIGNMENTS_DIR, PUBLISH_FILE, GRADING, SUBMISSION, assignmentPath, readAssignment, fixedFields, fixedHash, buildAssignmentPayload, readDates,
};
