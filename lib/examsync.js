'use strict';
// Creates or updates the graded New Quiz of one exam (exams/<name>.md).
// canvas-map.json "_exams": { "exams/<name>.md": { id, url, hash, items: [item ids] } }
//
// - A new exam is created unpublished and assigned to nobody (only_visible_to_overrides, without
//   overrides). After that the tool never changes its published state, assignees or a group's weight.
// - Settings, dates and the access code are sent on every publish.
// - Questions are replaced only when they changed, and only while the exam is unpublished in Canvas:
//   a published exam may have attempts. Only the items the tool made (their ids are in the map) are
//   deleted, so questions or a bank added in Canvas stay.
// - The hash covers the questions only, never the dates or the access code.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { buildExamPayload, EXAMS_DIR } = require('./exam');
const log = require('./log');

const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };

async function syncExam({ canvas, config, map, saveMap, exam, root, publish, accessCode, coursePath, force }) {
  const store = map._exams || (map._exams = {});
  const images = hotspotImages(exam, root);
  // The questions as they would be sent, with the image paths in place of their Canvas addresses.
  const { items: plain } = buildExamPayload(exam, {});
  const hash = sha({ items: plain, images: Object.fromEntries(images.map((i) => [i.rel, i.sha])) });

  let entry = store[exam.rel] || null;
  let recreated = false;
  if (entry && !(await canvas.getQuiz(config.courseId, entry.id))) {
    log.warning({ file: exam.rel, code: 'exam-recreated', message: `exam "${exam.settings.title}" (${entry.id}) was deleted in Canvas; creating it again` },
      `  ! exam "${exam.settings.title}" (${entry.id}) was deleted in Canvas; creating it again`);
    entry = null;
    recreated = true;
  }

  const questionsChanged = !entry || force || entry.hash !== hash;
  // Refuse before anything is written: a published exam may already have attempts.
  if (entry && questionsChanged) {
    const assignment = await canvas.getAssignment(config.courseId, entry.id);
    if (assignment && assignment.published === true) {
      throw log.toolError(
        `exam "${exam.settings.title}" is published in Canvas, so its questions can't be replaced. Nothing was changed.`,
        'exam-published',
        'Unpublish the exam in Canvas (only possible before any student has started it), or change only the dates and settings.',
      );
    }
  }

  const groupId = exam.settings.group ? (await canvas.findOrCreateAssignmentGroup(config.courseId, exam.settings.group)).id : null;
  const imageUrls = {};
  const { quiz } = buildExamPayload(exam, { publish, accessCode });
  if (groupId) quiz.assignment_group_id = groupId;

  let id;
  let action;
  if (entry) {
    id = entry.id;
    await canvas.updateQuiz(config.courseId, id, quiz);
    action = questionsChanged ? 'updated' : 'settings';
  } else {
    id = String((await canvas.createQuiz(config.courseId, quiz)).id);
    // Remember it at once (hash null = questions not complete), so a failure below never leads to a second exam.
    entry = store[exam.rel] = { id, url: `${coursePath}/assignments/${id}`, hash: null, items: [] };
    saveMap();
    // Graded: unpublished and assigned to nobody. Set only here, never again.
    await canvas.updateAssignment(config.courseId, id, { published: false, only_visible_to_overrides: true });
    action = recreated ? 'recreated' : 'created';
  }

  if (questionsChanged) {
    for (const itemId of entry.items || []) {
      try {
        await canvas.deleteQuizItem(config.courseId, id, itemId);
      } catch (err) {
        if (err.status !== 404) throw err; // already removed in Canvas
      }
    }
    entry.items = [];
    entry.hash = null;
    saveMap();

    for (const img of images) {
      const uploadUrl = await canvas.quizMediaUploadUrl(config.courseId, id);
      imageUrls[img.rel] = await canvas.uploadQuizMedia(uploadUrl, img.buffer, img.contentType);
    }
    const { items } = buildExamPayload(exam, { imageUrl: (rel) => imageUrls[rel] });
    for (const [n, item] of items.entries()) {
      let created;
      try {
        created = await canvas.createQuizItem(config.courseId, id, item);
      } catch (err) {
        throw new Error(`exam "${exam.settings.title}", question ${n + 1}: ${err.message}\n`
          + 'The exam is remembered: the next publish replaces its questions again.');
      }
      if (created && created.id !== undefined) entry.items.push(String(created.id));
      saveMap();
    }
    entry.hash = hash;
    saveMap();
  }

  log.exam({ file: exam.rel, action, url: entry.url, questionsReplaced: questionsChanged },
    `  ${action}  exam "${exam.settings.title}" (${exam.quiz.questions.length} questions${questionsChanged ? ', questions replaced' : ', questions unchanged'}) -> ${entry.url}`);
  return { action, id, url: entry.url, questionsReplaced: questionsChanged, questions: exam.quiz.questions.length };
}

function hotspotImages(exam, root) {
  const seen = new Map();
  for (const q of exam.quiz.questions) {
    if (q.type !== 'hotspot' || seen.has(q.exam.image)) continue;
    const buffer = fs.readFileSync(path.join(root, EXAMS_DIR, q.exam.image));
    const ext = path.extname(q.exam.image).slice(1).toLowerCase();
    seen.set(q.exam.image, { rel: q.exam.image, buffer, contentType: IMAGE_TYPES[ext], sha: crypto.createHash('sha256').update(buffer).digest('hex') });
  }
  return [...seen.values()];
}

const sha = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');

module.exports = { syncExam };
