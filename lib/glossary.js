'use strict';
// The course's glossary: one generated page in Canvas (sync.js --with-glossary) and the last chapter
// of the PDF. The terms come from glossary.json next to course.config.json, not from the Markdown:
//
//   { "title": "Termenlijst", "terms": [
//     { "term": "loop", "article": "de", "plural": "loops", "dutch": "lus", "description": null, "note": null } ] }
//
// Only "term" is required. Everything is shown as text: no Markdown or HTML in the values.

const fs = require('fs');
const path = require('path');
const log = require('./log');
const { esc } = require('./render');

const GLOSSARY_FILE = 'glossary.json';
const text = (v) => (v === undefined || v === null ? '' : String(v).trim());

// Returns { title, terms }, terms in alphabetical order; throws when there is nothing to show.
function loadGlossary(root) {
  const file = path.join(root, GLOSSARY_FILE);
  if (!fs.existsSync(file)) throw log.toolError(`--with-glossary: ${GLOSSARY_FILE} is missing`, 'glossary');
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) {
    throw log.toolError(`${GLOSSARY_FILE}: ${err.message}`, 'glossary');
  }
  const terms = (Array.isArray(data && data.terms) ? data.terms : []).filter((t) => t && text(t.term));
  if (!terms.length) throw log.toolError(`--with-glossary: ${GLOSSARY_FILE} has no terms`, 'glossary');
  const { compare } = new Intl.Collator('nl', { sensitivity: 'base', numeric: true });
  return { title: text(data.title) || 'Termenlijst', terms: [...terms].sort((a, b) => compare(text(a.term), text(b.term))) };
}

const hasGlossary = (root) => fs.existsSync(path.join(root, GLOSSARY_FILE));

// The same table as a Markdown table gives. A column without any value is left out.
function renderGlossary({ terms }, px) {
  const cls = (c) => `class="${esc(px(c))}"`;
  const meaning = (t) => [[text(t.dutch), text(t.description)].filter(Boolean).join(': '), text(t.note)].filter(Boolean).join('; ');
  const columns = [
    ['Term', (t) => `<strong>${esc(text(t.term))}</strong>${text(t.article) ? ` (${esc(text(t.article))})` : ''}`],
    ['Meervoud', (t) => esc(text(t.plural))],
    ['Betekenis', (t) => esc(meaning(t))],
  ].filter(([, cell]) => terms.some((t) => cell(t)));
  const row = (cells) => `<tr>\n${cells.map((c) => `<td>${c}</td>\n`).join('')}</tr>\n`;
  return `<div ${cls('section intro')}>\n<div ${cls('table_wrap')}>\n<table ${cls('table')}>\n`
    + row(columns.map(([name]) => name))
    + terms.map((t) => row(columns.map(([, cell]) => cell(t)))).join('')
    + '</table>\n</div>\n</div>\n';
}

module.exports = { loadGlossary, hasGlossary, renderGlossary, GLOSSARY_FILE };
