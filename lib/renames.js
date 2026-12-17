'use strict';
// Renamed pages: canvas-renames.json says which content file got which new name since the last
// publish, so the page keeps its Canvas page and its quizzes instead of becoming an orphan and a
// duplicate. The keys in canvas-map.json move before anything is read from it:
//
//   { "renames": [{ "from": "module-3.md", "to": "module-5.md" }, ...] }
//
// Names are files in the content folder. A rename whose old name isn't in the map is skipped (it
// was never sent, or was moved already: applying the file twice changes nothing). A rename whose
// new name is in the map already is left alone, with a warning, so no entry is ever overwritten.

const fs = require('fs');
const path = require('path');

const RENAMES_FILE = 'canvas-renames.json';
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;

/** The renames in the file, validated; [] without the file. Throws on a file that can't be read. */
function readRenames(root) {
  const file = path.join(root, RENAMES_FILE);
  if (!fs.existsSync(file)) return [];
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!data || !Array.isArray(data.renames)) throw new Error(`${RENAMES_FILE}: "renames" must be a list`);
  return data.renames.map((r, i) => {
    if (!r || !NAME.test(r.from) || !NAME.test(r.to) || r.from === r.to) {
      throw new Error(`${RENAMES_FILE}: rename ${i + 1} must be { "from": "x.md", "to": "y.md" } with two different .md files`);
    }
    return { from: r.from, to: r.to };
  });
}

/**
 * Move the map entries of each rename, in order. Returns what moved and what was left alone.
 * Moves: the page's entry, its quizzes ("<file>#<id>" in _quizzes) and the front page's file.
 */
function applyRenames(map, renames) {
  const moved = [];
  const conflicts = [];
  for (const { from, to } of renames) {
    if (!map[from]) continue;
    const quizzes = map._quizzes || {};
    const quizKeys = Object.keys(quizzes).filter((k) => k.startsWith(`${from}#`));
    const taken = map[to] || quizKeys.some((k) => quizzes[`${to}${k.slice(from.length)}`]);
    if (taken) {
      conflicts.push({ from, to });
      continue;
    }
    map[to] = map[from];
    delete map[from];
    for (const key of quizKeys) {
      quizzes[`${to}${key.slice(from.length)}`] = quizzes[key];
      delete quizzes[key];
    }
    if (map._frontPage && map._frontPage.file === from) map._frontPage.file = to;
    moved.push({ from, to, quizzes: quizKeys.length });
  }
  return { moved, conflicts };
}

module.exports = { RENAMES_FILE, readRenames, applyRenames };
