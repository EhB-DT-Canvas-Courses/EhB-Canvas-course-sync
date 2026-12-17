'use strict';
// Creates or updates the Canvas assignment of one assignments/<name>.md.
// canvas-map.json "_assignments": { "assignments/<name>.md": { id, url, fixed } }
//
// - A new assignment is created unpublished and assigned to nobody (only_visible_to_overrides, without
//   overrides). After that the tool never changes its published state, assignees or a group's weight.
// - While it is unpublished in Canvas, everything the front matter holds is sent.
// - Once it is published, only the title, the description and the dates are sent. The fields that decide
//   how students hand in and are graded ("fixed": points, grading, submission types with file types and
//   attempts, the group) are compared with what the tool sent last time, not with Canvas: changed in the
//   Markdown -> the run refuses before writing; unchanged -> not sent, so a change made in Canvas stays.
// - Of the assignment in Canvas the tool reads only `published`.

const fs = require('fs');
const path = require('path');
const { ASSIGNMENTS_DIR, buildAssignmentPayload, fixedHash } = require('./assignment');
const log = require('./log');

/**
 * Before anything is written (images included): the entry to update, or null to create one, and
 * whether only the text may change. Throws `assignment-published` when the fixed fields changed on a
 * published assignment.
 */
async function prepareAssignment({ canvas, config, map, assignment }) {
  const store = map._assignments || {};
  let entry = store[assignment.rel] || null;
  let recreated = false;
  let published = false;
  if (entry) {
    const remote = await canvas.getAssignment(config.courseId, entry.id);
    if (!remote) {
      const message = `assignment "${assignment.settings.title}" (${entry.id}) was deleted in Canvas; creating it again`;
      log.warning({ file: assignment.rel, code: 'assignment-recreated', message }, `  ! ${message}`);
      entry = null;
      recreated = true;
    } else {
      published = remote.published === true;
    }
  }
  if (entry && published && entry.fixed !== fixedHash(assignment.settings)) {
    throw log.toolError(
      `assignment "${assignment.settings.title}" is published in Canvas, so its points, grading, submission types and group can't change. Nothing was changed.`,
      'assignment-published',
      'Put those settings back as they were, or unpublish the assignment in Canvas (only possible before any student has handed in).',
    );
  }
  return { entry, recreated, textOnly: !!entry && published };
}

async function syncAssignment({ canvas, config, map, saveMap, assignment, prepared, description, publish, coursePath }) {
  const store = map._assignments || (map._assignments = {});
  const { entry, recreated, textOnly } = prepared;
  const s = assignment.settings;

  let id;
  let action;
  if (entry) {
    id = entry.id;
    const groupId = !textOnly && s.group ? (await canvas.findOrCreateAssignmentGroup(config.courseId, s.group)).id : null;
    await canvas.updateAssignment(config.courseId, id, buildAssignmentPayload(assignment, { description, publish, groupId, textOnly }));
    action = textOnly ? 'text' : 'updated';
  } else {
    const groupId = s.group ? (await canvas.findOrCreateAssignmentGroup(config.courseId, s.group)).id : null;
    // Graded: unpublished and assigned to nobody. Set only here, never again.
    const created = await canvas.createAssignment(config.courseId, {
      ...buildAssignmentPayload(assignment, { description, publish, groupId }),
      published: false,
      only_visible_to_overrides: true,
    });
    id = String(created.id);
    action = recreated ? 'recreated' : 'created';
  }
  if (!textOnly) {
    store[assignment.rel] = { id, url: `${coursePath}/assignments/${id}`, fixed: fixedHash(s) };
    saveMap();
  }

  const url = store[assignment.rel].url;
  log.assignment({ file: assignment.rel, action, url },
    `  ${action}  assignment "${s.title}"${textOnly ? ' (published in Canvas: only title, description and dates sent)' : ''} -> ${url}`);
  return { action, id, url };
}

/** Assignments in canvas-map.json whose file is gone: reported, never deleted. */
function reportOrphanAssignments(root, map) {
  const orphans = [];
  for (const [file, entry] of Object.entries(map._assignments || {})) {
    if (!file.startsWith(`${ASSIGNMENTS_DIR}/`) || fs.existsSync(path.join(root, file))) continue;
    orphans.push(file);
    log.orphan({ kind: 'assignment', file, url: entry.url },
      `  orphan   assignment ${file} -> ${entry.url} (no longer in ${ASSIGNMENTS_DIR}/; delete it in Canvas if it isn't needed)`);
  }
  return orphans;
}

module.exports = { prepareAssignment, syncAssignment, reportOrphanAssignments };
