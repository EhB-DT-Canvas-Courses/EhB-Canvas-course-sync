'use strict';
// Test helpers: run the tool on a throw-away copy of this project.
//
// sync.js and convert-pdf.js use their own folder as the project root, so a copy of the tool files
// plus content in a temp dir behaves exactly like a course project (and like the platform's worker).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const TOOL = path.resolve(__dirname, '..');
// The example course the tests and golden snapshots expect: its content, review and config.
// A course project replaces content/, review/ and the config with its own course, so the tests
// never read those from the project itself, only from here.
const FIXTURES = path.join(__dirname, 'fixtures');
const FROM_FIXTURES = new Set(['content', 'review', 'course.config.json', 'pdf.config.json']);

// What a course project contains (see README "Updating a course project"), minus secrets and state.
const PROJECT_ENTRIES = [
  'sync.js', 'convert-pdf.js', 'template.html', 'package.json',
  'course.config.json', 'pdf.config.json', 'lib', 'css', 'assets', 'content', 'review',
];

/**
 * Copy the tool into a fresh temp dir, with the example course from test/fixtures.
 * o.files: { 'content/x.md': 'text' | null } added, replaced or (null) removed after copying.
 * o.config: function (config) -> config, applied to course.config.json.
 * o.withContent: false starts from an empty content/ (default true: the example content in test/fixtures).
 * o.env: extra environment for every run.
 */
function makeProject(o = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-sync-test-'));
  for (const entry of PROJECT_ENTRIES) {
    if (o.withContent === false && (entry === 'content' || entry === 'review')) continue;
    const from = FROM_FIXTURES.has(entry) ? FIXTURES : TOOL;
    fs.cpSync(path.join(from, entry), path.join(dir, entry), { recursive: true });
  }
  fs.mkdirSync(path.join(dir, 'content'), { recursive: true });
  fs.symlinkSync(path.join(TOOL, 'node_modules'), path.join(dir, 'node_modules'), 'dir');

  for (const [rel, text] of Object.entries(o.files || {})) {
    const abs = path.join(dir, rel);
    if (text === null) { fs.rmSync(abs, { recursive: true, force: true }); continue; }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  }
  if (o.config) {
    const file = path.join(dir, 'course.config.json');
    const config = o.config(JSON.parse(fs.readFileSync(file, 'utf8')));
    fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
  }

  // Never let a developer's environment (CANVAS_TOKEN) or .env leak into a test run.
  const baseEnv = { ...process.env, CANVAS_TOKEN: '', ...(o.env || {}) };
  if (!baseEnv.CANVAS_TOKEN) delete baseEnv.CANVAS_TOKEN;

  return {
    dir,
    /** Run a script of the project: { status, stdout, stderr }. */
    run(args = [], script = 'sync.js', env = {}) {
      const r = spawnSync(process.execPath, [script, ...args], {
        cwd: dir, encoding: 'utf8', env: { ...baseEnv, ...env }, timeout: 120000,
      });
      if (r.error) throw r.error;
      return { status: r.status, stdout: r.stdout, stderr: r.stderr };
    },
    /** Same as run, without blocking the event loop (needed when a fake server runs in this process). */
    runAsync(args = [], script = 'sync.js', env = {}) {
      return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [script, ...args], { cwd: dir, env: { ...baseEnv, ...env } });
        let stdout = '';
        let stderr = '';
        child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
        child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
        child.on('error', reject);
        child.on('close', (status) => resolve({ status, stdout, stderr }));
      });
    },
    read(rel) { return fs.readFileSync(path.join(dir, rel), 'utf8'); },
    exists(rel) { return fs.existsSync(path.join(dir, rel)); },
    write(rel, text) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); },
    /** Files under rel, relative to it, sorted, forward slashes. */
    list(rel) { return listFiles(path.join(dir, rel)); },
    cleanup() { fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

function listFiles(root) {
  if (!fs.existsSync(root)) return [];
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) walk(abs);
      else out.push(path.relative(root, abs).split(path.sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

/** Parse --json stdout into events; throws on a line that is not JSON. */
function parseEvents(stdout) {
  return stdout.split('\n').filter((l) => l.trim()).map((l) => {
    try { return JSON.parse(l); } catch { throw new Error(`not a JSON line: ${l}`); }
  });
}

module.exports = { TOOL, makeProject, listFiles, parseEvents };
