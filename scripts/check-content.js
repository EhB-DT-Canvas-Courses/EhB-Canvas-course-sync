#!/usr/bin/env node
'use strict';
// Checks the course content of this project with a dry run (`node sync.js --dry-run --json`).
// Fails on every warning that needs a fix before publishing: an invalid quiz, a missing image or
// download, an image without alt text, a link to an unknown page, a blocking marker. Allowed:
// markers and a front page on unpublished pages (drafts), and experimental quiz types (a reminder
// to check those questions in Canvas).
//
//   node scripts/check-content.js        exit code 0: OK, 1: problems (listed with file and line)

const path = require('path');
const { spawnSync } = require('child_process');

const ALLOWED = new Set(['marker-allowed', 'home-unpublished', 'quiz-experimental']);
const root = path.resolve(__dirname, '..');

const r = spawnSync(process.execPath, ['sync.js', '--dry-run', '--json'], { cwd: root, encoding: 'utf8' });
if (r.error) throw r.error;

const events = r.stdout.split('\n').filter((l) => l.trim()).map((l) => {
  try { return JSON.parse(l); } catch { return { type: 'error', code: 'not-json', message: l }; }
});
const problems = events.filter((e) => e.type === 'error' || (e.type === 'warning' && !ALLOWED.has(e.code)));
const result = events.find((e) => e.type === 'result');

for (const e of problems) {
  const where = e.file ? `${e.file}${e.line ? `:${e.line}` : ''}: ` : '';
  console.error(`✗ ${where}${e.message} (${e.code || e.type})`);
}
if (r.status !== 0 || !result) {
  console.error(`✗ dry run failed (exit code ${r.status})${r.stderr ? `\n${r.stderr}` : ''}`);
  process.exit(1);
}
if (problems.length) {
  console.error(`✗ ${problems.length} problem(s) in the course content`);
  process.exit(1);
}
const allowed = events.filter((e) => e.type === 'warning').length;
console.log(`✓ course content OK${allowed ? ` (${allowed} allowed warning(s): drafts and experimental quiz types)` : ''}`);
