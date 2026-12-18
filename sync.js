#!/usr/bin/env node
'use strict';
// Markdown -> Canvas pages, with a generated course overview on every page.
//
//   node sync.js --dry-run          build into ./out, no Canvas calls
//   node sync.js                    build + publish changed pages
//   node sync.js --force            republish every page, ignore hashes
//   node sync.js --only module-1.md limit publishing to one file (TOC still uses all)
//   node sync.js --with-pdf         also build the PDF of the published pages, upload it and link it at the bottom of the TOC
//   node sync.js --with-glossary    also publish the terms in glossary.json as a page and link it at the bottom of the TOC
//   node sync.js --without-glossary remove that link again (the page stays in Canvas)
//   node sync.js --json             one JSON event per line on stdout instead of the human log (README "Machine-readable output")
//   node sync.js --dry-run --only module-1.md       render and write only that page (fast preview)
//   node sync.js --dry-run --asset-base-url <url>   images, downloads and logos point at <url>/<project path>
//   node sync.js --dry-run --public-markers --quiz-data <dir> --page-data <file>
//                                   public export: data-ti-* markers, quiz and page data (README "Public export flags")
//   node sync.js --dry-run --inventory <file>       which pages, quizzes and files the Markdown uses (README "Inventory")
//   node sync.js --exam exams/<name>.md            send one exam to Canvas as a graded quiz (README "Exams"); only that
//   node sync.js --exam exams/<name>.md --dry-run  check it and write its payload to out/exams
//   node sync.js --assignment assignments/<name>.md            send one assignment to Canvas (README "Assignments"); only that
//   node sync.js --assignment assignments/<name>.md --dry-run  check it and write its payload and description to out/assignments
//
// Local images (![alt](images/x.png)) and linked files ([text](files/module-1/x.zip)) are uploaded to the course's Files first.
// "Test jezelf" blocks become Canvas New Quizzes; the page links to them.
// A page with `home: true` (and `published: true`) becomes the course's front page.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const juiceModule = require('juice');
const juice = juiceModule.default || juiceModule; // juice >= 12 ships an ESM-style default export
const { createRenderer, slugify, esc } = require('./lib/render');
const { renderToc } = require('./lib/toc');
const { Canvas } = require('./lib/canvas');
const { createImages } = require('./lib/images');
const { parseQuiz, buildPayload, publicQuiz } = require('./lib/quiz');
const { syncQuizzes, quizOptions } = require('./lib/quizsync');
const { examPath, readExam, buildExamPayload, readPublishFile } = require('./lib/exam');
const { syncExam } = require('./lib/examsync');
const { ASSIGNMENTS_DIR, PUBLISH_FILE, assignmentPath, readAssignment, buildAssignmentPayload, readDates } = require('./lib/assignment');
const { prepareAssignment, syncAssignment, reportOrphanAssignments } = require('./lib/assignmentsync');
const { loadConfig } = require('./lib/config');
const { RENAMES_FILE, readRenames, applyRenames } = require('./lib/renames');
const { classPrefix, topId, fillPrefix } = require('./lib/prefix');
const { pageColours } = require('./lib/palette');
const { loadGlossary, hasGlossary, renderGlossary, GLOSSARY_FILE } = require('./lib/glossary');
const log = require('./lib/log');

const ROOT = __dirname;
const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const FORCE = args.includes('--force');
const WITH_PDF = args.includes('--with-pdf');
const WITH_GLOSSARY = args.includes('--with-glossary');
const WITHOUT_GLOSSARY = args.includes('--without-glossary');
const JSON_OUT = args.includes('--json');
const optValue = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const ONLY_ARG = optValue('--only');
// --only accepts module-1.md as well as content/module-1.md.
const ONLY = ONLY_ARG && !ONLY_ARG.startsWith('--') ? path.basename(ONLY_ARG) : ONLY_ARG;
const ASSET_BASE_URL = optValue('--asset-base-url');
const PUBLIC_MARKERS = args.includes('--public-markers');
const QUIZ_DATA = optValue('--quiz-data');
const PAGE_DATA = optValue('--page-data');
const INVENTORY = optValue('--inventory');
const EXAM_ARG = optValue('--exam');
const ASSIGNMENT_ARG = optValue('--assignment');

log.configure({ json: JSON_OUT });
loadDotEnv(path.join(ROOT, '.env'));
const MAP_FILE = path.join(ROOT, 'canvas-map.json');
let config; // course.config.json + defaults (quiz icon)
let map;
let coursePath;

main().catch((err) => { log.error(err); process.exit(1); });

async function main() {
  if (args.includes('--only') && (!ONLY || ONLY.startsWith('--'))) throw log.toolError('--only needs a file name, e.g. --only module-1.md', 'usage');
  if (args.includes('--asset-base-url') && (!ASSET_BASE_URL || ASSET_BASE_URL.startsWith('--'))) {
    throw log.toolError('--asset-base-url needs a URL', 'usage');
  }
  if (ASSET_BASE_URL && !DRY) throw log.toolError('--asset-base-url only works with --dry-run', 'usage');
  for (const [flag, value] of [['--quiz-data', QUIZ_DATA], ['--page-data', PAGE_DATA], ['--inventory', INVENTORY]]) {
    if (args.includes(flag) && (!value || value.startsWith('--'))) throw log.toolError(`${flag} needs a path`, 'usage');
  }
  for (const flag of ['--public-markers', '--quiz-data', '--page-data', '--inventory']) {
    if (args.includes(flag) && !DRY) throw log.toolError(`${flag} only works with --dry-run`, 'usage');
  }

  if (args.includes('--exam')) {
    if (!EXAM_ARG || EXAM_ARG.startsWith('--')) throw log.toolError('--exam needs a file name, e.g. --exam exams/januari.md', 'usage');
    const clash = ['--only', '--with-pdf', '--with-glossary', '--without-glossary', '--public-markers', '--quiz-data', '--page-data', '--inventory', '--asset-base-url']
      .filter((flag) => args.includes(flag));
    if (clash.length) throw log.toolError(`--exam sends one exam only; it doesn't work with ${clash.join(', ')}`, 'usage');
  }
  if (args.includes('--assignment')) {
    if (!ASSIGNMENT_ARG || ASSIGNMENT_ARG.startsWith('--')) throw log.toolError('--assignment needs a file name, e.g. --assignment assignments/opdracht-1.md', 'usage');
    const clash = ['--only', '--exam', '--with-pdf', '--with-glossary', '--without-glossary', '--public-markers', '--quiz-data', '--page-data', '--inventory']
      .filter((flag) => args.includes(flag));
    if (clash.length) throw log.toolError(`--assignment sends one assignment only; it doesn't work with ${clash.join(', ')}`, 'usage');
  }

  if (WITH_GLOSSARY && WITHOUT_GLOSSARY) throw log.toolError('--with-glossary and --without-glossary exclude each other', 'usage');
  // The link is in the overview of every page, so one page can't decide about it.
  if ((WITH_GLOSSARY || WITHOUT_GLOSSARY) && ONLY) throw log.toolError('--with-glossary and --without-glossary work on the whole course, not with --only', 'usage');

  try {
    config = loadConfig(ROOT);
  } catch (err) {
    throw log.toolError(`course.config.json: ${err.message}`, 'config');
  }
  log.configure({ contentDir: config.contentDir || 'content' });
  map = fs.existsSync(MAP_FILE) ? JSON.parse(fs.readFileSync(MAP_FILE, 'utf8')) : {};
  coursePath = `${config.baseUrl.replace(/\/$/, '')}/courses/${config.courseId}`;
  if (args.includes('--exam')) return runExam();
  if (args.includes('--assignment')) return runAssignment();
  moveRenamedPages();

  const renderer = createRenderer(config, { publicMarkers: PUBLIC_MARKERS });
  const glossary = WITH_GLOSSARY ? loadGlossary(ROOT) : null; // first: without terms nothing is sent to Canvas
  const contentDir = path.join(ROOT, config.contentDir || 'content');

  // 1. Parse every page (needed up front: every page's TOC lists all pages).
  log.progress('parse', 'Reading the Markdown pages');
  const pages = fs.readdirSync(contentDir).filter((f) => f.endsWith('.md') && !f.startsWith('_')).sort().map((file) => {
    const raw = fs.readFileSync(path.join(contentDir, file), 'utf8');
    const a = renderer.analyze(raw, file);
    return { file, raw, ...a };
  });
  if (ONLY && !pages.some((p) => p.file === ONLY)) {
    throw log.toolError(`--only ${ONLY_ARG}: no such page in ${config.contentDir || 'content'}/ (files starting with _ are skipped)`, 'usage');
  }
  // Fast preview: a dry run of one page renders (and highlights) only that page.
  const renderOnly = DRY && ONLY;

  // Author markers ([CONTROLEREN], [NIET GETEST]) must be resolved before a page goes live.
  const markerRe = new RegExp((config.blockingMarkers || ['[CONTROLEREN]', '[NIET GETEST]'])
    .map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'));
  const markerProblems = [];
  for (const p of pages) {
    p.raw.split('\n').forEach((line, i) => {
      if (!markerRe.test(line)) return;
      const msg = `${p.file}:${i + 1}: ${line.trim().slice(0, 80)}`;
      const blocking = p.fm.published === true;
      if (blocking) markerProblems.push(msg);
      log.warning({
        file: log.contentPath(p.file), line: i + 1, code: blocking ? 'marker-blocking' : 'marker-allowed',
        message: `marker: ${line.trim().slice(0, 80)}${blocking ? ' (published page: blocks publishing)' : ' (page unpublished, allowed)'}`,
      }, `  ! marker ${msg}${blocking ? '' : ' (page unpublished, allowed)'}`);
    });
  }
  log.progress('highlight', 'Highlighting code');
  await renderer.highlight(renderOnly ? pages.filter((p) => p.file === ONLY) : pages);
  pages.sort((a, b) =>
    num(a.fm.module) - num(b.fm.module) || num(a.fm.order) - num(b.fm.order) || a.file.localeCompare(b.file));

  // 2. Images: every local image referenced from Markdown or used as a block logo.
  log.progress('validate', 'Checking images, files and quizzes');
  const outDir = path.join(ROOT, 'out');
  const images = createImages({ root: ROOT, contentDir, outDir, map, config, coursePath, assetBaseUrl: ASSET_BASE_URL });
  for (const p of pages) for (const r of p.imageRefs) images.collect(r.src, 'content', p.file, 'image', r.line);
  for (const p of pages) for (const r of p.fileRefs) images.collect(r.href, 'content', p.file, 'file', r.line); // [text](files/module-1/x.zip)
  for (const [name, b] of Object.entries(config.blocks || {})) if (b.logo) images.collect(b.logo, 'config', `blocks.${name}.logo`);

  // 3. Test jezelf blocks: parse and validate every question before anything is sent to Canvas.
  const quizzes = pages.flatMap((p) => p.quizzes.map((q) => parseQuiz({ ...q, file: p.file })));
  // --inventory: what the course consists of, with the keys of canvas-map.json.
  if (INVENTORY) {
    const file = path.resolve(ROOT, INVENTORY);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      pages: pages.map((p) => p.file), quizzes: quizzes.map((q) => q.key), files: images.referenced(),
    }, null, 2) + '\n');
  }
  const quizProblems = quizzes.flatMap((q) => q.problems);
  for (const q of quizzes) {
    for (const msg of q.problems) {
      log.warning({ file: log.contentPath(q.file), line: q.line ?? null, code: 'quiz-invalid', message: msg }, `  ! ${msg}`);
    }
  }

  // The page with `home: true` becomes the course's front page (at most one, and it must be published).
  const home = frontPageCandidate(pages);

  // 4. Make sure every page exists in Canvas with the right title (so we know the real URL slugs),
  //    and that every image is uploaded (so we know its file id).
  if (!DRY && images.problems.length && !args.includes('--allow-missing-images') && !args.includes('--allow-missing-files')) {
    throw log.toolError(`Not publishing: ${images.problems.length} image/file problem(s), see the warnings above. `
      + 'Fix them, or run with --allow-missing-images (or --allow-missing-files).', 'blocked-images');
  }
  if (!DRY && markerProblems.length) {
    throw log.toolError(`Not publishing: ${markerProblems.length} unresolved marker(s) on published pages, see the warnings above. `
      + 'Resolve them, or set published: false on that page.', 'blocked-markers');
  }
  if (!DRY && quizProblems.length) {
    throw log.toolError(`Not publishing: ${quizProblems.length} problem(s) in Test jezelf questions, see the warnings above.`, 'blocked-quizzes');
  }
  // --with-pdf: build the PDF first, so a failure (e.g. Chromium missing) happens before anything is sent to Canvas.
  let pdf = null;
  if (WITH_PDF) {
    if (!pages.some((p) => p.fm.published === true)) {
      log.warning({ code: 'pdf-no-published-pages', message: '--with-pdf: no page has `published: true`, no PDF made' },
        '  ! --with-pdf: no page has `published: true`, no PDF made');
    } else {
      log.progress('pdf', 'Building the PDF of the published pages');
      pdf = await require('./convert-pdf').generatePdf({
        publishedOnly: true,
        // Also when this run leaves the glossary as it is, e.g. with --only.
        glossary: WITH_GLOSSARY || (!WITHOUT_GLOSSARY && !!map._glossary?.linked && hasGlossary(ROOT)),
      });
    }
  }

  const canvas = DRY ? null : new Canvas(config.baseUrl, process.env.CANVAS_TOKEN);
  let uploaded = 0;
  let pdfState = null;
  let glossaryState = null;
  if (!DRY) {
    log.progress('pages', 'Matching pages in Canvas');
    const remote = await ensurePages(canvas, pages);
    if (glossary) glossaryState = await ensureGlossary(canvas, glossary, remote);
    log.progress('files', 'Uploading images and files');
    uploaded = await images.upload(canvas, saveMap);
    if (pdf) pdfState = await uploadPdf(canvas, pdf);
  }
  // The TOC link stays once a PDF was uploaded, also on runs without --with-pdf (otherwise every plain run
  // would strip it and the next --with-pdf run would add it again). Remove it by deleting "_pdf" from canvas-map.json.
  const pdfTitle = config.pdfLinkTitle || 'Download deze cursus (PDF)';
  const pdfLink = pdf && DRY ? { href: `pdf/${pdf.name}`, title: pdfTitle }
    : map._pdf && map._pdf.id ? { href: `${coursePath}/files/${map._pdf.id}/download?download_frd=1`, title: pdfTitle }
    : null;
  if (!WITH_PDF && pdfLink) log.note('  note: the PDF link in the TOC points at the last uploaded PDF; run with --with-pdf to refresh it');

  // The glossary's link works the same way, but each run can take it away (--without-glossary).
  const glossaryLink = glossary ? { href: `${coursePath}/pages/${DRY ? slugify(glossary.title) : map._glossary.url}`, title: glossary.title }
    : !WITHOUT_GLOSSARY && map._glossary?.linked ? { href: `${coursePath}/pages/${map._glossary.url}`, title: map._glossary.title }
    : null;
  const links = [glossaryLink, pdfLink].filter(Boolean);

  for (const p of pages) {
    const slug = map[p.file]?.url || slugify(p.title); // dry run: predicted slug
    p.href = `${coursePath}/pages/${slug}`;
  }
  const byFile = new Map(pages.map((p) => [p.file, p]));

  // "zie 1.1" in quiz feedback links to the page and section where 1.1 lives.
  const sectionHrefs = new Map();
  for (const p of pages) for (const s of p.sections) {
    const m = s.title.match(/^(\d+(?:\.\d+)+)/);
    if (m && !sectionHrefs.has(m[1])) sectionHrefs.set(m[1], `${p.href}#${s.id}`);
  }
  const sectionHref = (num) => sectionHrefs.get(num);

  // --quiz-data / --page-data: the parsed quizzes and pages for the public export.
  if (QUIZ_DATA) {
    const sectionRefs = new Map();
    for (const p of pages) for (const s of p.sections) {
      const m = s.title.match(/^(\d+(?:\.\d+)+)/);
      if (m && !sectionRefs.has(m[1])) sectionRefs.set(m[1], `${p.file}#${s.id}`);
    }
    const dir = path.resolve(ROOT, QUIZ_DATA);
    fs.mkdirSync(dir, { recursive: true });
    for (const q of quizzes) {
      if (q.problems.length) continue;
      const data = { id: slugify(q.key), ...publicQuiz(q, { opts: quizOptions(config), sectionRef: (num) => sectionRefs.get(num) }) };
      fs.writeFileSync(path.join(dir, `${data.id}.json`), JSON.stringify(data, null, 2) + '\n');
    }
  }
  if (PAGE_DATA) {
    const file = path.resolve(ROOT, PAGE_DATA);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const fm = (p, key) => (p.fm[key] === undefined ? null : p.fm[key]);
    fs.writeFileSync(file, JSON.stringify(pages.map((p) => ({
      file: p.file,
      title: p.title,
      published: p.fm.published === true,
      home: p.fm.home === true,
      module: fm(p, 'module'),
      order: fm(p, 'order'),
      moduleTitle: fm(p, 'moduleTitle'),
      toc: fm(p, 'toc'),
      tocMode: fm(p, 'tocMode'),
      tocLabel: fm(p, 'tocLabel'),
      sections: p.sections.map((s) => ({ id: s.id, title: s.title, variant: s.variant })),
      quizzes: p.quizzes.map((q) => q.key),
    })), null, 2) + '\n');
  }

  // 5. Quizzes: create or update in Canvas (dry run: write the payloads to out/quizzes for inspection).
  const outQuizDir = path.join(outDir, 'quizzes');
  let quizStats = null;
  if (DRY && !renderOnly) {
    fs.mkdirSync(outQuizDir, { recursive: true });
    for (const q of quizzes) {
      if (q.problems.length) continue;
      const payload = buildPayload(q, { opts: quizOptions(config), sectionHref });
      fs.writeFileSync(path.join(outQuizDir, slugify(q.key) + '.json'), JSON.stringify(payload, null, 2));
    }
  } else if (!DRY && quizzes.length) {
    log.progress('quizzes', 'Creating and updating Test jezelf quizzes');
    quizStats = await syncQuizzes({
      canvas, config, map, saveMap, quizzes, sectionHref, coursePath,
      pageOf: (file) => byFile.get(file), only: ONLY, force: FORCE,
    });
  }
  const resolveQuiz = (key) => (map._quizzes || {})[key] || null;

  // 6. Render every page with its own TOC.
  log.progress('render', renderOnly ? `Rendering ${ONLY}` : 'Rendering the pages');
  const source = (file) => fillPrefix(fs.readFileSync(path.join(ROOT, file), 'utf8'), classPrefix(config));
  const template = source(config.template || 'template.html').replace('{{topId}}', () => esc(topId(config)));
  const css = config.inlineCss && config.cssFile ? pageColours(source(config.cssFile), config.colors) : null;
  fs.mkdirSync(outDir, { recursive: true });

  const layout = (current, title, body, overviewLinks) => {
    const html = template
      .replace('{{toc}}', () => renderToc(pages, current, config, renderer.px, overviewLinks, { publicMarkers: PUBLIC_MARKERS }))
      .replace('{{content}}', () => body)
      .replace('{{title}}', () => title);
    return css ? juice(html, { extraCss: css, removeStyleTags: true, preserveMediaQueries: false, applyWidthAttributes: false, applyHeightAttributes: false }) : html;
  };

  let changed = 0;
  const written = [];
  // The glossary first, so no page links to an empty one. Its own link goes to the top of the page.
  if (glossary) {
    const html = layout(null, glossary.title, renderGlossary(glossary, renderer.px),
      links.map((l) => (l === glossaryLink ? { ...l, href: `#${topId(config)}` } : l)));
    const outName = '_glossary.html'; // content files that start with _ are skipped, so this name is free
    fs.writeFileSync(path.join(outDir, outName), html);
    written.push(`out/${outName}`);
    if (!DRY) glossaryState = await publishGlossary(canvas, html, glossaryState);
  }
  for (const p of pages) {
    if (renderOnly && p.file !== ONLY) continue;
    const env = {
      file: p.file,
      resolvePage: (f) => byFile.get(path.basename(f))?.href,
      resolveGraded,
      resolveImage: (src, kind) => images.resolve(src, kind, DRY),
      resolveFile: (href) => images.resolve(href, 'content', DRY, 'file'),
      resolveQuiz,
      fileKey: (href) => images.keyOf(href),
    };
    const body = renderer.renderBody(p, env);
    const html = layout(p, p.title, body, links);

    const outName = p.file.replace(/\.md$/, '.html');
    fs.writeFileSync(path.join(outDir, outName), html);
    written.push(`out/${outName}`);

    const hash = crypto.createHash('sha256').update(html).digest('hex');
    if (DRY || (ONLY && p.file !== ONLY)) continue;
    const pageUrl = `${coursePath}/pages/${map[p.file].url}`;
    if (!FORCE && map[p.file]?.hash === hash) {
      log.page({ file: log.contentPath(p.file), action: 'skipped', url: pageUrl });
      continue;
    }

    const wikiPage = { body: html };
    if (typeof p.fm.published === 'boolean') wikiPage.published = p.fm.published;
    await canvas.updatePage(config.courseId, map[p.file].url, wikiPage);
    map[p.file].hash = hash;
    saveMap();
    changed++;
    log.page({ file: log.contentPath(p.file), action: 'updated', url: `${coursePath}/pages/${map[p.file].url}` },
      `  updated  ${p.file} -> ${map[p.file].url}`);
  }

  // 7. Course front page, and pages that are still in Canvas but no longer in the Markdown.
  let frontPage = null;
  if (!DRY) {
    if (home && (!ONLY || ONLY === home.file)) frontPage = await setFrontPage(canvas, home);
    if (!ONLY) reportOrphanPages(pages);
    // Only now: after a failure halfway some pages still link to it.
    if (WITHOUT_GLOSSARY && map._glossary?.linked) {
      map._glossary.linked = false;
      saveMap();
      glossaryState = 'unlinked';
    }
  }

  const nQuestions = quizzes.reduce((n, q) => n + q.questions.length, 0);
  const human = DRY && renderOnly
    ? `Dry run: ${written[0]} written (only ${ONLY}; the overview lists all ${pages.length} pages).`
    : DRY
      ? `Dry run: ${pages.length} pages written to ./out (links use predicted slugs, images local paths; `
        + `${images.count()} image/file(s) found; ${quizzes.length} quiz(zes) with ${nQuestions} questions, payloads in out/quizzes).`
      : `Done: ${changed} page(s) updated, ${pages.length - changed} unchanged; ${uploaded} image(s) uploaded`
        + (quizStats ? `; quizzes: ${quizStats.created} created, ${quizStats.adopted ? `${quizStats.adopted} adopted, ` : ''}${quizStats.updated} updated, ${quizStats.unchanged} unchanged` : '')
        + (glossaryState ? `; glossary ${glossaryState}` : '') + (pdfState ? `; PDF ${pdfState}` : '') + '.';
  log.result(DRY
    ? {
      dryRun: true, only: ONLY ? log.contentPath(ONLY) : null, pages: pages.length, written,
      files: images.count(), quizzes: quizzes.length, questions: nQuestions,
      frontPage: home ? log.contentPath(home.file) : null,
    }
    : {
      dryRun: false, only: ONLY ? log.contentPath(ONLY) : null, pages: pages.length,
      pagesUpdated: changed, pagesUnchanged: pages.length - changed, filesUploaded: uploaded,
      quizzes: quizStats || { created: 0, adopted: 0, updated: 0, unchanged: 0 }, glossary: glossaryState, pdf: pdfState, frontPage,
    }, human);
}

// --exam: one exam, nothing else. Pages, quizzes, the PDF and the glossary are left alone.
async function runExam() {
  const target = examPath(ROOT, EXAM_ARG);
  if (!target) throw log.toolError(`--exam ${EXAM_ARG}: an exam is a .md file in exams/, e.g. exams/januari.md`, 'usage');
  if (!fs.existsSync(target.abs)) throw log.toolError(`--exam ${EXAM_ARG}: no such exam in exams/`, 'usage');

  log.progress('validate', 'Checking the exam');
  const exam = readExam(ROOT, target.rel);
  for (const message of exam.warnings) log.warning({ file: target.rel, code: 'exam-setting', message }, `  ! ${message}`);
  for (const message of exam.problems) log.warning({ file: target.rel, code: 'exam-invalid', message }, `  ! ${message}`);
  if (exam.problems.length) {
    throw log.toolError(`Not publishing: ${exam.problems.length} problem(s) in ${target.rel}, see the warnings above.`, 'blocked-exam');
  }
  let publish;
  try {
    publish = readPublishFile(ROOT);
  } catch (err) {
    throw log.toolError(err.message, 'config');
  }
  // From the environment only: the access code is never in a file of the project.
  const accessCode = process.env.EXAM_ACCESS_CODE || null;
  const summary = { exam: target.rel, title: exam.settings.title, questions: exam.quiz.questions.length };

  if (DRY) {
    const payload = buildExamPayload(exam, { publish, accessCode });
    if (accessCode) payload.quiz.quiz_settings.student_access_code = '(set)';
    const out = path.join(ROOT, 'out', 'exams');
    fs.mkdirSync(out, { recursive: true });
    const file = path.join(out, path.basename(target.rel, '.md') + '.json');
    fs.writeFileSync(file, JSON.stringify(payload, null, 2) + '\n');
    return log.result({ dryRun: true, ...summary, points: payload.quiz.points_possible },
      `Dry run: exam "${exam.settings.title}" is valid (${summary.questions} questions, ${payload.quiz.points_possible} points); payload in out/exams.`);
  }

  log.progress('exam', 'Sending the exam to Canvas');
  const canvas = new Canvas(config.baseUrl, process.env.CANVAS_TOKEN);
  const r = await syncExam({ canvas, config, map, saveMap, exam, root: ROOT, publish, accessCode, coursePath, force: FORCE });
  log.result({ dryRun: false, ...summary, action: r.action, url: r.url, questionsReplaced: r.questionsReplaced },
    `Done: exam "${exam.settings.title}" ${r.action} (${r.questionsReplaced ? 'questions replaced' : 'questions unchanged'}) -> ${r.url}`);
}

// The page with `home: true`, if exactly one and published; warns (and returns null) otherwise.
// --assignment: one assignment, nothing else. Pages, quizzes, exams, the PDF and the glossary are left alone.
// The description is rendered like a page body, in the page's wrapper without the overview.
async function runAssignment() {
  const target = assignmentPath(ROOT, ASSIGNMENT_ARG);
  if (!target) throw log.toolError(`--assignment ${ASSIGNMENT_ARG}: an assignment is a .md file in ${ASSIGNMENTS_DIR}/, e.g. ${ASSIGNMENTS_DIR}/opdracht-1.md`, 'usage');
  if (!fs.existsSync(target.abs)) throw log.toolError(`--assignment ${ASSIGNMENT_ARG}: no such assignment in ${ASSIGNMENTS_DIR}/`, 'usage');
  log.configure({ contentDir: ASSIGNMENTS_DIR }); // warnings about the description name assignments/<name>.md

  log.progress('validate', 'Checking the assignment');
  const raw = fs.readFileSync(target.abs, 'utf8');
  const assignment = readAssignment(target.rel, raw);
  for (const message of assignment.warnings) log.warning({ file: target.rel, code: 'assignment-setting', message }, `  ! ${message}`);
  const renderer = createRenderer(config, {});
  const analyzed = assignment.settings.title ? renderer.analyze(raw, target.name) : null;
  if (analyzed) {
    for (const q of analyzed.quizzes) assignment.problems.push(`${target.rel}: "${q.title}": a Test jezelf can't be in an assignment`);
  }
  for (const message of assignment.problems) log.warning({ file: target.rel, code: 'assignment-invalid', message }, `  ! ${message}`);

  // Author markers ([CONTROLEREN], [NIET GETEST]) always stop an assignment from being sent.
  const markerRe = new RegExp((config.blockingMarkers || ['[CONTROLEREN]', '[NIET GETEST]'])
    .map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'));
  const markers = [];
  raw.split('\n').forEach((line, i) => {
    if (!markerRe.test(line)) return;
    markers.push(i + 1);
    log.warning({ file: target.rel, line: i + 1, code: 'marker-blocking', message: `marker: ${line.trim().slice(0, 80)} (blocks sending)` },
      `  ! marker ${target.rel}:${i + 1}: ${line.trim().slice(0, 80)}`);
  });

  // Images and files of the description, relative to assignments/, and the block logos.
  const outDir = path.join(ROOT, 'out', ASSIGNMENTS_DIR);
  const images = createImages({
    root: ROOT, contentDir: path.join(ROOT, ASSIGNMENTS_DIR), outDir, map, config, coursePath, assetBaseUrl: ASSET_BASE_URL,
  });
  if (analyzed) {
    for (const r of analyzed.imageRefs) images.collect(r.src, 'content', target.name, 'image', r.line);
    for (const r of analyzed.fileRefs) images.collect(r.href, 'content', target.name, 'file', r.line);
  }
  for (const [name, b] of Object.entries(config.blocks || {})) if (b.logo) images.collect(b.logo, 'config', `blocks.${name}.logo`);

  if (assignment.problems.length) {
    throw log.toolError(`Not publishing: ${assignment.problems.length} problem(s) in ${target.rel}, see the warnings above.`, 'blocked-assignment');
  }
  if (!DRY && images.problems.length) {
    throw log.toolError(`Not publishing: ${images.problems.length} image/file problem(s) in ${target.rel}, see the warnings above.`, 'blocked-images');
  }
  if (!DRY && markers.length) {
    throw log.toolError(`Not publishing: ${markers.length} unresolved marker(s) in ${target.rel}, see the warnings above.`, 'blocked-markers');
  }
  let publish;
  try {
    publish = readDates(ROOT, PUBLISH_FILE);
  } catch (err) {
    throw log.toolError(err.message, 'config');
  }

  // Refuse before anything is written, images included.
  const canvas = DRY ? null : new Canvas(config.baseUrl, process.env.CANVAS_TOKEN);
  let prepared = null;
  let uploaded = 0;
  if (!DRY) {
    log.progress('assignment', 'Looking up the assignment in Canvas');
    prepared = await prepareAssignment({ canvas, config, map, assignment });
    log.progress('files', 'Uploading images and files');
    uploaded = await images.upload(canvas, saveMap);
  }

  log.progress('render', 'Rendering the description');
  await renderer.highlight([analyzed]);
  // Links to pages go to the page in Canvas (canvas-map.json); a page that was never sent gets a warning.
  const pageHref = (file) => {
    const entry = map[path.basename(file)];
    return entry && entry.url ? `${coursePath}/pages/${entry.url}` : undefined;
  };
  const body = renderer.renderBody(analyzed, {
    file: target.name,
    resolvePage: pageHref,
    resolveGraded,
    resolveImage: (src, kind) => images.resolve(src, kind, DRY),
    resolveFile: (href) => images.resolve(href, 'content', DRY, 'file'),
    resolveQuiz: () => null,
    fileKey: (href) => images.keyOf(href),
  });
  const description = assignmentLayout(body);
  const summary = { assignment: target.rel, title: assignment.settings.title, points: assignment.settings.points };

  if (DRY) {
    fs.mkdirSync(outDir, { recursive: true });
    const base = path.join(outDir, path.basename(target.rel, '.md'));
    fs.writeFileSync(`${base}.html`, description);
    fs.writeFileSync(`${base}.json`, JSON.stringify({ assignment: buildAssignmentPayload(assignment, { description, publish }) }, null, 2) + '\n');
    const orphans = reportOrphanAssignments(ROOT, map);
    return log.result({ dryRun: true, ...summary, files: images.count(), orphans: orphans.length },
      `Dry run: assignment "${assignment.settings.title}" is valid; description and payload in out/${ASSIGNMENTS_DIR}.`);
  }

  log.progress('assignment', 'Sending the assignment to Canvas');
  const r = await syncAssignment({ canvas, config, map, saveMap, assignment, prepared, description, publish, coursePath });
  const orphans = reportOrphanAssignments(ROOT, map);
  log.result({ dryRun: false, ...summary, action: r.action, url: r.url, filesUploaded: uploaded, orphans: orphans.length },
    `Done: assignment "${assignment.settings.title}" ${r.action} -> ${r.url}`);
}

// The description's wrapper: the page's, without the overview and its column (.px_content leaves room
// for the overview), so it gets the page's look in the assignment's own width.
function assignmentLayout(body) {
  const prefix = classPrefix(config);
  const html = `<a id="${esc(topId(config))}"></a>\n${fillPrefix('<div class="px_page">\n<div class="px_assignment">\n', prefix)}`
    + `${body}</div>\n</div>\n`;
  const css = config.inlineCss && config.cssFile
    ? pageColours(fillPrefix(fs.readFileSync(path.join(ROOT, config.cssFile), 'utf8'), prefix), config.colors) : null;
  return css ? juice(html, { extraCss: css, removeStyleTags: true, preserveMediaQueries: false, applyWidthAttributes: false, applyHeightAttributes: false }) : html;
}

function frontPageCandidate(pages) {
  const homes = pages.filter((p) => p.fm.home === true);
  if (homes.length > 1) {
    const list = homes.map((p) => p.file).sort().join(', ');
    log.warning({ code: 'home-multiple', message: `home: true on more than one page (${list}); the front page is not changed` },
      `  ! home: true on more than one page (${list}); the front page is not changed`);
    return null;
  }
  if (homes.length === 1 && homes[0].fm.published !== true) {
    const p = homes[0];
    log.warning({ file: log.contentPath(p.file), code: 'home-unpublished', message: 'home: true on a page without published: true; the front page is not changed' },
      `  ! ${p.file}: home: true on a page without published: true; the front page is not changed`);
    return null;
  }
  return homes[0] || null;
}

// Set the course front page (only when it changed, or with --force). Never touches the course's home view.
async function setFrontPage(canvas, home) {
  const entry = map[home.file];
  const url = `${coursePath}/pages/${entry.url}`;
  const file = log.contentPath(home.file);
  if (!FORCE && map._frontPage && String(map._frontPage.page_id) === String(entry.page_id)) {
    return { file, url, action: 'unchanged' };
  }
  await canvas.setFrontPage(config.courseId, entry.url);
  map._frontPage = { file: home.file, page_id: entry.page_id, url: entry.url };
  saveMap();
  log.note(`  front page ${home.file} -> ${entry.url}`, { step: 'frontpage', message: `front page set to ${file} (${url})` });
  return { file, url, action: 'set' };
}

// Pages the tool published earlier whose .md file is gone: left alone in Canvas, but reported.
function reportOrphanPages(pages) {
  const present = new Set(pages.map((p) => p.file));
  for (const [file, e] of Object.entries(map)) {
    if (file.startsWith('_') || present.has(file) || !e || !e.url) continue;
    const url = `${coursePath}/pages/${e.url}`;
    log.orphan({ kind: 'page', file: log.contentPath(file), url },
      `  ! page ${file} is no longer in the Markdown; it still exists in Canvas (${url}). Delete it there if it is not needed.`);
  }
}

// Make sure the glossary has a page of its own. An existing page with the same title is never taken over:
// the tool didn't write it. Returns what happened so far: "created" or null.
async function ensureGlossary(canvas, glossary, remote) {
  const { title } = glossary;
  const known = map._glossary && remote.find((r) => String(r.page_id) === String(map._glossary.page_id));
  let page = known;
  if (!page) {
    // Hidden until it has its text (publishGlossary).
    page = await canvas.createPage(config.courseId, { title, body: '<p>Wordt gegenereerd…</p>', published: false });
  } else if (page.title !== title) {
    page = await canvas.updatePage(config.courseId, page.url, { title });
  }
  map._glossary = { page_id: page.page_id, url: page.url, title, hash: known ? map._glossary.hash : null, linked: !!(known && map._glossary.linked) };
  saveMap();
  return known ? null : 'created';
}

async function publishGlossary(canvas, html, state) {
  const entry = map._glossary;
  const url = `${coursePath}/pages/${entry.url}`;
  const hash = crypto.createHash('sha256').update(html).digest('hex');
  const same = !FORCE && entry.hash === hash;
  if (!same) await canvas.updatePage(config.courseId, entry.url, { body: html, published: true });
  Object.assign(entry, { hash, linked: true });
  saveMap();
  const action = state || (same ? 'skipped' : 'updated');
  log.page({ file: GLOSSARY_FILE, action, url }, same ? undefined : `  ${action.padEnd(7)}  ${GLOSSARY_FILE} -> ${entry.url}`);
  return action === 'skipped' ? 'unchanged' : action;
}

// Upload the PDF (same name -> on_duplicate overwrite keeps the file id, so the TOC link stays valid).
async function uploadPdf(canvas, pdf) {
  const prev = map._pdf;
  const pdfPath = `pdf/${pdf.name}`;
  if (prev && prev.hash === pdf.hash && prev.name === pdf.name && !FORCE) {
    log.file({ path: pdfPath, action: 'unchanged', url: `${coursePath}/files/${prev.id}/download?download_frd=1` }, `  PDF unchanged (${pdf.name})`);
    return 'unchanged';
  }
  const opts = config.files || {};
  const file = await canvas.uploadFile(config.courseId, {
    name: pdf.name, buffer: fs.readFileSync(pdf.pdfFile), contentType: 'application/pdf',
    folder: [opts.folder || 'course-sync', 'pdf'].join('/'),
  });
  if (opts.usageRights) await canvas.setUsageRights(config.courseId, [file.id], opts.usageRights);
  if (opts.hidden) await canvas.updateFile(file.id, { hidden: true });
  map._pdf = { hash: pdf.hash, id: file.id, name: pdf.name };
  saveMap();
  log.file({ path: pdfPath, action: 'uploaded', url: `${coursePath}/files/${file.id}/download?download_frd=1` },
    `  uploaded PDF ${pdf.name} (${pdf.pageCount} pages) -> file ${file.id}`);
  return 'uploaded';
}

async function ensurePages(canvas, pages) {
  const remote = await canvas.listPages(config.courseId);
  const byId = new Map(remote.map((r) => [String(r.page_id), r]));
  // The glossary's page is never a content page, also when one gets the same title.
  const byTitle = new Map(remote.filter((r) => String(r.page_id) !== String(map._glossary?.page_id)).map((r) => [r.title, r]));

  for (const p of pages) {
    const entry = map[p.file];
    const file = log.contentPath(p.file);
    // Known page (by id), else adopt an existing page with the same title (first migration), else create.
    let r = entry && byId.get(String(entry.page_id));
    if (!r && byTitle.has(p.title)) {
      r = byTitle.get(p.title);
      log.page({ file, action: 'adopted', url: `${coursePath}/pages/${r.url}` }, `  adopted  ${p.file} -> existing page "${p.title}"`);
    }
    if (!r) {
      r = await canvas.createPage(config.courseId, {
        title: p.title,
        body: '<p>Wordt gegenereerd…</p>',
        published: p.fm.published === true,
      });
      log.page({ file, action: 'created', url: `${coursePath}/pages/${r.url}` }, `  created  ${p.file} -> ${r.url}`);
    } else if (r.title !== p.title) {
      r = await canvas.updatePage(config.courseId, r.url, { title: p.title }); // slug may change
      log.page({ file, action: 'renamed', url: `${coursePath}/pages/${r.url}` }, `  renamed  ${p.file} -> ${r.url}`);
    }
    map[p.file] = { ...(map[p.file] || {}), page_id: r.page_id, url: r.url };
  }
  saveMap();
  return remote;
}

/** A link to assignments/x.md or exams/x.md: the item in Canvas, as far as canvas-map.json knows it. */
function resolveGraded(kind, rel) {
  const entry = (map[kind === 'exams' ? '_exams' : '_assignments'] || {})[rel];
  return entry && entry.url ? entry.url : undefined;
}

/**
 * canvas-renames.json: pages renamed since the last publish keep their Canvas page and quizzes. The
 * keys move in memory first; a real publish saves the map with the pages, a dry run never does.
 */
function moveRenamedPages() {
  let renames;
  try {
    renames = readRenames(ROOT);
  } catch (err) {
    throw log.toolError(err.message, 'config');
  }
  if (!renames.length) return;
  const { moved, conflicts } = applyRenames(map, renames);
  for (const m of moved) log.note(`  note: ${m.from} is now ${m.to}: it keeps its Canvas page${m.quizzes ? ` and ${m.quizzes} quiz(zes)` : ''}`, { step: 'rename' });
  for (const c of conflicts) {
    const message = `${c.from} was renamed to ${c.to}, but canvas-map.json already has ${c.to}: the old entry is kept (${RENAMES_FILE})`;
    log.warning({ file: log.contentPath(c.to), code: 'rename-conflict', message }, `  ! ${message}`);
  }
}

function saveMap() { fs.writeFileSync(MAP_FILE, JSON.stringify(map, null, 2) + '\n'); }
function num(v) { return v === undefined || v === null || v === '' ? Infinity : Number(v); }

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
