'use strict';
// "Test jezelf" blocks -> Canvas New Quizzes items.
//
// Input: the text of ```text blocks in the Schrijfwijzer quiz format (one or more questions per
// block, each starting with "Sectie:" or "Type:"). Output: New Quizzes API item payloads.
// IDs are derived from the quiz key, so the same Markdown always gives the same payload (and hash).

const crypto = require('crypto');
const MarkdownIt = require('markdown-it');

const mdInline = new MarkdownIt({ html: false, linkify: false, typographer: false });
const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Markdown inline (`code`, **vet**) -> HTML, and -> plain text (for fields Canvas shows as text).
// Apostrophes inside code are written as &#39; (same text on screen). Some firewalls in front of Canvas
// answer "403 Forbidden" to request bodies that contain SQL-injection text such as ' OR '1'='1.
const encCode = (s) => String(s).replace(/'/g, '&#39;');
const encInlineCode = (html) => html.replace(/<code>([\s\S]*?)<\/code>/g, (m, c) => `<code>${encCode(c)}</code>`);
const inlineHtml = (s) => encInlineCode(mdInline.renderInline(String(s || '').trim()));
const inlineKeepSpaces = (s) => encInlineCode(mdInline.renderInline(String(s || ''))); // text around fill-in blanks
const plain = (s) => String(s || '').trim().replace(/`([^`]*)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1');

// Deterministic UUID (v4 layout) from a seed.
function uuid(seed) {
  const h = crypto.createHash('sha256').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${'89ab'[parseInt(h[16], 16) % 4]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// ---------------------------------------------------------------------------------------------
// Parsing

const TYPE_ALIASES = {
  'meerkeuze': 'meerkeuze',
  'meerdere antwoorden': 'meerdere antwoorden',
  'juist/fout': 'juist/fout', 'waar/onwaar': 'juist/fout',
  'koppelen': 'koppelen',
  'ordenen': 'ordenen',
  'categoriseren': 'categoriseren',
  'dropdown': 'dropdown',
  'woordenbank': 'woordenbank',
  'numeriek': 'numeriek',
  'invullen': 'invullen',
};
// Only in an exam (lib/exam.js): they can't be graded by themselves, or the public site can't show them.
const EXAM_TYPES = {
  'open vraag': 'open vraag',
  'bestand': 'bestand',
  'hotspot': 'hotspot',
  'formule': 'formule',
};
const EXPERIMENTAL = new Set(['dropdown', 'woordenbank', 'invullen', 'formule']);

// Keys at the start of a line (column 0). Everything else continues the previous key.
const KEY_RE = /^(Sectie|Type|Vraag|Code|Opties|Juist|Paren|Volgorde|Indeling|Afleiders|Feedback bij juist antwoord|Feedback bij fout antwoord|Feedback(?:\s+[A-Z])?)\s*:\s?(.*)$/;
// An exam knows a few more. Only there, so a Test jezelf reads exactly as before, whatever its text says.
const EXAM_KEY_RE = /^(Sectie|Type|Vraag|Code|Opties|Juist|Paren|Volgorde|Indeling|Afleiders|Punten|Woorden|Beoordeling|Bestandstypes|Bestanden|Afbeelding|Zone|Formule|Variabelen|Marge|Oplossingen|Feedback bij juist antwoord|Feedback bij fout antwoord|Feedback(?:\s+[A-Z])?)\s*:\s?(.*)$/;

function splitQuestions(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const starter = lines.some((l) => /^Sectie\s*:/.test(l)) ? /^Sectie\s*:/ : /^Type\s*:/;
  const chunks = [];
  let cur = null;
  for (const line of lines) {
    if (starter.test(line)) { cur = []; chunks.push(cur); }
    if (cur) cur.push(line);
  }
  return chunks.map((c) => c.join('\n'));
}

function parseQuestion(text, { exam = false } = {}) {
  const fields = {};
  const order = [];
  let key = null;
  for (const raw of text.split('\n')) {
    const m = raw.match(exam ? EXAM_KEY_RE : KEY_RE);
    if (m) {
      key = m[1].replace(/\s+/g, ' ');
      if (!(key in fields)) order.push(key);
      fields[key] = { value: m[2], lines: [] };
    } else if (key) {
      fields[key].lines.push(raw);
    }
  }
  const val = (k) => (fields[k] ? fields[k].value.trim() : '');
  const block = (k) => (fields[k] ? fields[k].lines : []);
  const listOf = (k) => {
    const items = block(k).map((l) => l.trim()).filter(Boolean);
    const inline = val(k);
    if (inline) items.unshift(...inline.split('|').map((s) => s.trim()).filter(Boolean));
    return items;
  };
  // Multi-line text field: first line + continuation lines.
  const text_ = (k) => [val(k), ...block(k).map((l) => l.trim())].filter(Boolean).join(' ');

  const rawType = val('Type');
  const typeName = rawType.replace(/\(.*\)/, '').trim().toLowerCase();
  const q = {
    section: val('Sectie'),
    rawType,
    type: TYPE_ALIASES[typeName] || (exam && EXAM_TYPES[typeName]) || null,
    question: text_('Vraag'),
    code: dedent(block('Code')),
    correct: text_('Juist'),
    feedback: text_('Feedback'),
    feedbackCorrect: text_('Feedback bij juist antwoord'),
    feedbackIncorrect: text_('Feedback bij fout antwoord'),
    optionFeedback: {},
    options: [],
    pairs: [],
    order: listOf('Volgorde').map((s) => s.replace(/^(\d+[.)]|[-*])\s+/, '')),
    categorized: [],
    distractors: listOf('Afleiders'),
  };
  for (const k of order) {
    const m = k.match(/^Feedback ([A-Z])$/);
    if (m) q.optionFeedback[m[1]] = text_(k);
  }
  for (const line of block('Opties').map((l) => l.trim()).filter(Boolean)) {
    const m = line.match(/^([A-Z])[.)]\s+(.*)$/);
    if (m) q.options.push({ letter: m[1], text: m[2] });
    else if (q.options.length) q.options[q.options.length - 1].text += ' ' + line;
  }
  const arrow = (line) => {
    const m = line.match(/^(.*?)\s*(?:→|->)\s*(.*)$/);
    return m ? [m[1].trim(), m[2].trim()] : null;
  };
  q.pairs = block('Paren').map((l) => l.trim()).filter(Boolean).map(arrow).filter(Boolean);
  q.categorized = block('Indeling').map((l) => l.trim()).filter(Boolean).map(arrow).filter(Boolean);
  if (exam) {
    q.exam = {
      points: val('Punten'),
      words: val('Woorden'),
      grading: text_('Beoordeling'),
      files: val('Bestanden'),
      fileTypes: val('Bestandstypes'),
      image: val('Afbeelding'),
      zone: text_('Zone'),
      formula: val('Formule'),
      variables: listOf('Variabelen'),
      margin: val('Marge'),
      solutions: val('Oplossingen'),
    };
  } else if (EXAM_TYPES[typeName]) {
    q.examOnly = typeName;
  }
  return q;
}

function dedent(lines) {
  const ls = [...lines];
  while (ls.length && !ls[ls.length - 1].trim()) ls.pop();
  while (ls.length && !ls[0].trim()) ls.shift();
  const indent = Math.min(...ls.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length), Infinity);
  return ls.map((l) => l.slice(Number.isFinite(indent) ? indent : 0)).join('\n');
}

// ---------------------------------------------------------------------------------------------
// Validation: returns a list of problems (strings) for one question.

function validate(q) {
  const p = [];
  if (q.examOnly) return [`type "${q.examOnly}" only works in an exam (exams/), not in a Test jezelf`];
  if (!q.type) return [`unknown type "${q.rawType}" (use: ${Object.keys({ ...TYPE_ALIASES, ...(q.exam ? EXAM_TYPES : {}) }).join(', ')})`];
  if (!q.question) p.push('Vraag is missing');
  const letters = q.options.map((o) => o.letter);
  const correctLetters = q.correct.split(',').map((s) => s.trim()).filter(Boolean);
  switch (q.type) {
    case 'meerkeuze':
    case 'meerdere antwoorden':
      if (q.options.length < 2) p.push('needs at least 2 Opties (A. ..., B. ...)');
      if (!correctLetters.length) p.push('Juist is missing');
      for (const c of correctLetters) if (!letters.includes(c)) p.push(`Juist "${c}" is not one of the options`);
      if (q.type === 'meerkeuze' && correctLetters.length !== 1) p.push('meerkeuze needs exactly one correct letter');
      if (!q.exam) for (const l of letters) if (!q.optionFeedback[l] && !q.feedback) p.push(`Feedback ${l} is missing`);
      break;
    case 'juist/fout':
      if (parseBool(q.correct) === null) p.push('Juist must be "juist" or "fout"');
      break;
    case 'koppelen':
      if (q.pairs.length < 2) p.push('needs at least 2 Paren (left → right)');
      break;
    case 'ordenen':
      if (q.order.length < 2) p.push('needs at least 2 lines under Volgorde, in the correct order');
      break;
    case 'categoriseren':
      if (q.categorized.length < 2) p.push('needs at least 2 lines under Indeling (item → category)');
      break;
    case 'numeriek':
      if (!parseNumeric(q.correct)) p.push(`Juist "${q.correct}" is not a number, "x ± y", "x ± y %" or "x tot y"`);
      break;
    case 'dropdown':
      if (!blanksIn(q.question).length) p.push('Vraag needs at least one [[*correct|wrong|wrong]] blank');
      for (const b of blanksIn(q.question)) if (b.options.filter((o) => o.correct).length !== 1) p.push(`blank [[${b.raw}]] needs exactly one * (the correct option)`);
      break;
    case 'woordenbank':
      if (!blanksIn(q.question).length) p.push('Vraag needs at least one [[word]] blank');
      break;
    case 'invullen':
      if (!q.correct && !blanksIn(q.question).length) p.push('Juist is missing (variants separated by |)');
      break;
    default:
  }
  if (q.exam) {
    p.push(...validateExam(q));
    return p; // an exam needs no feedback: what students see afterwards is an exam setting
  }
  if (q.type !== 'meerkeuze' && !q.feedback && !q.feedbackCorrect && !q.feedbackIncorrect && !Object.keys(q.optionFeedback).length) {
    p.push('Feedback is missing');
  }
  return p;
}

// The fields only an exam has. Returns problems; the parsed values are kept on q.exam.
function validateExam(q) {
  const p = [];
  const e = q.exam;
  e.pointsValue = null;
  if (e.points) {
    const n = Number(e.points.replace(',', '.'));
    if (!(n > 0)) p.push(`Punten "${e.points}" must be a number above 0`);
    else e.pointsValue = n;
  }
  switch (q.type) {
    case 'open vraag': {
      e.wordLimit = null;
      if (e.words) {
        const m = e.words.match(/^(\d+)?\s*(?:tot|-|\.\.)\s*(\d+)?$/) || e.words.match(/^(\d+)$/);
        if (!m) p.push(`Woorden "${e.words}" must be like "50 tot 300", "tot 300" or "50 tot"`);
        else if (m.length === 2) e.wordLimit = { min: null, max: Number(m[1]) };
        else e.wordLimit = { min: m[1] ? Number(m[1]) : null, max: m[2] ? Number(m[2]) : null };
        if (e.wordLimit && e.wordLimit.min !== null && e.wordLimit.max !== null && e.wordLimit.min > e.wordLimit.max) p.push('Woorden: the minimum is above the maximum');
      }
      break;
    }
    case 'bestand':
      e.fileCount = null;
      if (e.files) {
        if (!/^\d+$/.test(e.files) || Number(e.files) < 1) p.push(`Bestanden "${e.files}" must be a whole number from 1`);
        else e.fileCount = Number(e.files);
      }
      e.fileTypeList = e.fileTypes.split(',').map((t) => t.trim().replace(/^\./, '').toLowerCase()).filter(Boolean);
      for (const t of e.fileTypeList) if (!/^[a-z0-9]+$/.test(t)) p.push(`Bestandstypes: "${t}" is not a file extension`);
      break;
    case 'hotspot':
      if (!e.image) p.push('Afbeelding is missing (e.g. images/netwerk.png)');
      else if (!/^images\/[^\s]+\.(png|jpe?g|gif|webp|svg)$/i.test(e.image) || e.image.includes('..')) p.push(`Afbeelding "${e.image}" must be an image in exams/images/`);
      e.region = parseZone(e.zone);
      if (!e.region) p.push(`Zone "${e.zone}" must be "rechthoek x1 y1 x2 y2", "ovaal x1 y1 x2 y2" or "veelhoek x,y x,y x,y …", in % of the image`);
      break;
    case 'formule': {
      e.vars = [];
      for (const item of e.variables) {
        const line = item.replace(/^[-*]\s+/, '');
        const m = line.match(/^([a-zA-Z]\w*)\s*:\s*(-?[\d.,]+)\s*(?:tot|\.\.)\s*(-?[\d.,]+)\s*(?:,\s*(\d+)\s*decimal(?:en|e)?)?$/);
        if (!m) { p.push(`Variabelen: "${line}" must be like "x: 1 tot 10, 0 decimalen"`); continue; }
        const v = { name: m[1], min: Number(m[2].replace(',', '.')), max: Number(m[3].replace(',', '.')), precision: m[4] ? Number(m[4]) : 0 };
        if (!(v.min <= v.max)) p.push(`Variabelen: ${v.name} goes from ${v.min} to ${v.max}`);
        if (v.precision > 6) p.push(`Variabelen: ${v.name} has more than 6 decimals`);
        e.vars.push(v);
      }
      if (!e.formula) p.push('Formule is missing (e.g. 2 * x + y)');
      else {
        try {
          const f = compileFormula(e.formula);
          const unknown = f.names.filter((n) => !e.vars.some((v) => v.name === n));
          if (unknown.length) p.push(`Formule uses ${unknown.join(', ')}, which is not under Variabelen`);
          e.compiled = f;
        } catch (err) {
          p.push(`Formule "${e.formula}": ${err.message}`);
        }
      }
      for (const v of e.vars) if (!q.question.includes(`[${v.name}]`)) p.push(`Vraag doesn't show [${v.name}]: students wouldn't see its value`);
      e.marginValue = { margin: '0', margin_type: 'absolute' };
      if (e.margin) {
        const m = e.margin.match(/^([\d.,]+)\s*(%?)$/);
        if (!m) p.push(`Marge "${e.margin}" must be a number, or a number with %`);
        else e.marginValue = { margin: m[1].replace(',', '.'), margin_type: m[2] ? 'percent' : 'absolute' };
      }
      e.solutionCount = 10;
      if (e.solutions) {
        if (!/^\d+$/.test(e.solutions) || Number(e.solutions) < 1 || Number(e.solutions) > 200) p.push(`Oplossingen "${e.solutions}" must be a whole number from 1 to 200`);
        else e.solutionCount = Number(e.solutions);
      }
      break;
    }
    default:
  }
  return p;
}

// "rechthoek 10 20 30 40" (two corners), "ovaal 10 20 30 40" (its box), "veelhoek 10,20 30,20 20,40": in %.
function parseZone(text) {
  const m = String(text || '').trim().match(/^(rechthoek|ovaal|veelhoek)\s+(.+)$/i);
  if (!m) return null;
  const kind = m[1].toLowerCase();
  const nums = m[2].replace(/,/g, ' ').trim().split(/\s+/).map(Number);
  if (nums.some((n) => !Number.isFinite(n) || n < 0 || n > 100)) return null;
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i] / 100, y: nums[i + 1] / 100 });
  if (nums.length % 2) return null;
  if (kind === 'veelhoek') return pts.length >= 3 ? { type: 'polygon', coordinates: pts } : null;
  if (pts.length !== 2 || pts[0].x === pts[1].x || pts[0].y === pts[1].y) return null;
  const box = [
    { x: Math.min(pts[0].x, pts[1].x), y: Math.min(pts[0].y, pts[1].y) },
    { x: Math.max(pts[0].x, pts[1].x), y: Math.max(pts[0].y, pts[1].y) },
  ];
  return { type: kind === 'ovaal' ? 'oval' : 'square', coordinates: box };
}

// A small calculator for Formule: numbers, variables, + - * / ^, brackets and a few functions.
// Never eval(): the formula comes from a course text.
const FUNCTIONS = {
  abs: Math.abs, sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan,
  ln: Math.log, log: Math.log10, exp: Math.exp, round: Math.round, floor: Math.floor, ceil: Math.ceil,
};
const CONSTANTS = { pi: Math.PI, e: Math.E };

function compileFormula(source) {
  const tokens = [];
  const re = /\s*(?:(\d+(?:[.,]\d+)?)|([a-zA-Z]\w*)|(\*\*|[-+*/^(),]))/y;
  let pos = 0;
  const text = String(source);
  while (pos < text.length) {
    if (!text.slice(pos).trim()) break;
    re.lastIndex = pos;
    const m = re.exec(text);
    if (!m) throw new Error(`can't read "${text.slice(pos).trim().slice(0, 10)}"`);
    pos = re.lastIndex;
    if (m[1]) tokens.push({ t: 'num', v: Number(m[1].replace(',', '.')) });
    else if (m[2]) tokens.push({ t: 'name', v: m[2] });
    else tokens.push({ t: 'op', v: m[3] === '**' ? '^' : m[3] });
  }
  let i = 0;
  const peek = () => tokens[i];
  const take = (v) => (peek() && peek().t === 'op' && peek().v === v ? (i++, true) : false);
  const names = new Set();
  // expr := term (('+'|'-') term)* ; term := unary (('*'|'/') unary)* ; unary := '-' unary | power ; power := atom ('^' unary)?
  function expr() {
    let node = term();
    for (;;) {
      if (take('+')) { const a = node; const b = term(); node = (s) => a(s) + b(s); } else if (take('-')) { const a = node; const b = term(); node = (s) => a(s) - b(s); } else return node;
    }
  }
  function term() {
    let node = unary();
    for (;;) {
      if (take('*')) { const a = node; const b = unary(); node = (s) => a(s) * b(s); } else if (take('/')) { const a = node; const b = unary(); node = (s) => a(s) / b(s); } else return node;
    }
  }
  function unary() {
    if (take('-')) { const a = unary(); return (s) => -a(s); }
    if (take('+')) return unary();
    return power();
  }
  function power() {
    const base = atom();
    if (take('^')) { const ex = unary(); return (s) => base(s) ** ex(s); }
    return base;
  }
  function atom() {
    const tok = tokens[i++];
    if (!tok) throw new Error('ends too early');
    if (tok.t === 'num') return () => tok.v;
    if (tok.t === 'op' && tok.v === '(') {
      const inner = expr();
      if (!take(')')) throw new Error('a bracket is not closed');
      return inner;
    }
    if (tok.t === 'name') {
      if (FUNCTIONS[tok.v] && take('(')) {
        const arg = expr();
        if (!take(')')) throw new Error(`${tok.v}( is not closed`);
        return (s) => FUNCTIONS[tok.v](arg(s));
      }
      if (FUNCTIONS[tok.v]) throw new Error(`${tok.v} needs brackets, e.g. ${tok.v}(x)`);
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, tok.v)) return () => CONSTANTS[tok.v];
      names.add(tok.v);
      return (s) => s[tok.v];
    }
    throw new Error(`unexpected "${tok.v}"`);
  }
  const fn = expr();
  if (i < tokens.length) throw new Error(`unexpected "${tokens[i].v}"`);
  return { evaluate: (scope) => fn(scope), names: [...names] };
}

// Deterministic: the same question gives the same solutions, so an unchanged exam stays unchanged.
function formulaSolutions(e, seed) {
  let state = parseInt(crypto.createHash('sha256').update(seed).digest('hex').slice(0, 8), 16) || 1;
  const random = () => {
    state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0;
    return state / 4294967296;
  };
  const out = [];
  for (let n = 0; n < e.solutionCount; n++) {
    const scope = {};
    const inputs = e.vars.map((v) => {
      const value = Number((v.min + random() * (v.max - v.min)).toFixed(v.precision));
      scope[v.name] = value;
      return { name: v.name, value: String(value) };
    });
    const result = e.compiled.evaluate(scope);
    if (!Number.isFinite(result)) throw new Error(`Formule gives no number for ${inputs.map((x) => `${x.name} = ${x.value}`).join(', ')}`);
    out.push({ inputs, output: String(Number(result.toPrecision(12))) });
  }
  return out;
}

function parseBool(s) {
  const v = String(s).trim().toLowerCase();
  if (['juist', 'waar', 'true'].includes(v)) return true;
  if (['fout', 'onwaar', 'false'].includes(v)) return false;
  return null;
}

// "1" | "3,5" | "1,5 ± 0,1" | "10 ± 5 %" | "190 tot 210" | "190..210"; several separated by "|".
function parseNumeric(s) {
  const num = (x) => x.trim().replace(/\s/g, '').replace(',', '.');
  const isNum = (x) => /^-?\d+(\.\d+)?$/.test(x);
  const out = [];
  for (const part of String(s).split('|').map((x) => x.trim()).filter(Boolean)) {
    let m;
    if ((m = part.match(/^(-?[\d.,\s]+?)\s*(?:±|\+\/-)\s*([\d.,]+)\s*(%?)$/)) && isNum(num(m[1])) && isNum(num(m[2]))) {
      out.push({ type: 'marginOfError', value: num(m[1]), margin: num(m[2]), margin_type: m[3] ? 'percent' : 'absolute' });
    } else if ((m = part.match(/^(-?[\d.,]+)\s*(?:\.\.|tot)\s*(-?[\d.,]+)$/)) && isNum(num(m[1])) && isNum(num(m[2]))) {
      out.push({ type: 'withinARange', start: num(m[1]), end: num(m[2]) });
    } else if (isNum(num(part))) {
      out.push({ type: 'exactResponse', value: num(part) });
    } else {
      return null;
    }
  }
  return out.length ? out : null;
}

// [[*a|b|c]] (dropdown), [[word]] (word bank / fill in)
function blanksIn(text) {
  const out = [];
  const re = /\[\[([^\]]+)\]\]/g;
  let m;
  while ((m = re.exec(text))) {
    const options = m[1].split('|').map((s) => s.trim()).map((s) => ({ text: s.replace(/^\*/, '').trim(), correct: s.startsWith('*') }));
    out.push({ raw: m[1], options, index: m.index, length: m[0].length });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Building New Quizzes items

// Q7: students must see whether one or several answers are correct. The "(één antwoord is juist)"
// after Type is only visible to authors, so the hint is added to the question when it is missing.
function questionWithHint(q, opts) {
  let question = q.question;
  if (opts.addAnswerHint !== false) {
    if (q.type === 'meerkeuze' && !/kies\s+één|één\s+(juist\s+)?antwoord/i.test(question)) question += ' Kies één antwoord.';
    if (q.type === 'meerdere antwoorden' && !/meerdere|alle\s+juiste/i.test(question)) question += ' Kies alle juiste antwoorden.';
  }
  return question;
}

function buildItem(q, { seed, position, opts, linkSections }) {
  const id = (role) => uuid(`${seed}|${position}|${role}`);
  const fb = (s) => (s ? linkSections(inlineHtml(s)) : '');
  const p = (html) => (html ? `<p>${html}</p>` : '');

  let stem = p(inlineHtml(questionWithHint(q, opts)));
  if (q.code) stem += `<pre><code>${encCode(escHtml(q.code))}</code></pre>`;

  const entry = {
    interaction_type_slug: null,
    title: `Vraag ${position}`,
    item_body: stem,
    calculator_type: 'none',
    feedback: { neutral: p(fb(q.feedback)), correct: p(fb(q.feedbackCorrect)), incorrect: p(fb(q.feedbackIncorrect)) },
  };

  switch (q.type) {
    case 'meerkeuze': {
      const choices = q.options.map((o, i) => ({ id: id(`choice-${o.letter}`), position: i + 1, item_body: p(inlineHtml(o.text)) }));
      const correct = choices[q.options.findIndex((o) => o.letter === q.correct.trim())];
      Object.assign(entry, {
        interaction_type_slug: 'choice',
        interaction_data: { choices },
        properties: { shuffle_rules: { choices: { to_lock: [], shuffled: opts.shuffleChoices } }, vary_points_by_answer: false },
        scoring_data: { value: correct.id },
        scoring_algorithm: 'Equivalence',
        answer_feedback: Object.fromEntries(q.options.map((o, i) => [choices[i].id, p(fb(q.optionFeedback[o.letter]))])),
      });
      break;
    }
    case 'meerdere antwoorden': {
      const choices = q.options.map((o, i) => ({ id: id(`choice-${o.letter}`), position: i + 1, item_body: p(inlineHtml(o.text)) }));
      const correct = q.correct.split(',').map((s) => s.trim());
      Object.assign(entry, {
        interaction_type_slug: 'multi-answer',
        interaction_data: { choices },
        properties: { shuffle_rules: { choices: { to_lock: [], shuffled: opts.shuffleChoices } } },
        scoring_data: { value: q.options.map((o, i) => (correct.includes(o.letter) ? choices[i].id : null)).filter(Boolean) },
        scoring_algorithm: opts.multiAnswerScoring,
      });
      // Per-answer feedback is not supported for this type: show it all after the attempt.
      entry.feedback.neutral += optionFeedbackList(q, fb);
      break;
    }
    case 'juist/fout':
      Object.assign(entry, {
        interaction_type_slug: 'true-false',
        interaction_data: { true_choice: 'Juist', false_choice: 'Fout' },
        properties: {},
        scoring_data: { value: parseBool(q.correct) },
        scoring_algorithm: 'Equivalence',
      });
      entry.feedback.neutral += optionFeedbackList(q, fb);
      break;
    case 'koppelen': {
      const questions = q.pairs.map(([left], i) => ({ id: id(`match-${i}`), item_body: plain(left) }));
      const answers = [...new Set([...q.pairs.map(([, right]) => plain(right)), ...q.distractors.map(plain)])];
      Object.assign(entry, {
        interaction_type_slug: 'matching',
        interaction_data: { answers, questions },
        properties: { shuffle_rules: { questions: { shuffled: opts.shuffleChoices } } },
        scoring_data: {
          value: Object.fromEntries(q.pairs.map(([, right], i) => [questions[i].id, plain(right)])),
          edit_data: {
            matches: q.pairs.map(([left, right], i) => ({ answer_body: plain(right), question_id: questions[i].id, question_body: plain(left) })),
            distractors: q.distractors.map(plain),
          },
        },
        scoring_algorithm: opts.matchingScoring,
      });
      break;
    }
    case 'ordenen': {
      const choices = q.order.map((text, i) => ({ id: id(`order-${i}`), item_body: p(inlineHtml(text)) }));
      Object.assign(entry, {
        interaction_type_slug: 'ordering',
        interaction_data: { choices: Object.fromEntries(choices.map((c) => [c.id, c])) },
        properties: { top_label: 'Eerst', bottom_label: 'Laatst', shuffle_rules: null, include_labels: true, display_answers_paragraph: false },
        scoring_data: { value: choices.map((c) => c.id) },
        scoring_algorithm: 'DeepEquals',
      });
      break;
    }
    case 'categoriseren': {
      const catNames = [...new Set(q.categorized.map(([, cat]) => cat))];
      const cats = catNames.map((name, i) => ({ id: id(`cat-${i}`), item_body: plain(name) }));
      const items = [...q.categorized.map(([item]) => item), ...q.distractors].map((text, i) => ({ id: id(`catitem-${i}`), item_body: plain(text) }));
      Object.assign(entry, {
        interaction_type_slug: 'categorization',
        interaction_data: {
          categories: Object.fromEntries(cats.map((c) => [c.id, c])),
          distractors: Object.fromEntries(items.map((c) => [c.id, c])),
          category_order: cats.map((c) => c.id),
        },
        properties: { shuffle_rules: { questions: { shuffled: opts.shuffleChoices } } },
        scoring_data: {
          value: cats.map((c, ci) => ({
            id: c.id,
            scoring_data: { value: q.categorized.map(([, cat], ii) => (cat === catNames[ci] ? items[ii].id : null)).filter(Boolean) },
            scoring_algorithm: 'AllOrNothing',
          })),
          score_method: 'all_or_nothing',
        },
        scoring_algorithm: 'Categorization',
      });
      break;
    }
    case 'numeriek':
      Object.assign(entry, {
        interaction_type_slug: 'numeric',
        interaction_data: {},
        properties: {},
        scoring_data: { value: parseNumeric(q.correct).map((v, i) => ({ id: id(`num-${i}`), ...v })) },
        scoring_algorithm: 'Numeric',
      });
      break;
    case 'dropdown':
    case 'woordenbank':
    case 'invullen':
      Object.assign(entry, fillBlank(q, id, opts));
      if (q.code) entry.item_body += `<pre><code>${encCode(escHtml(q.code))}</code></pre>`;
      break;
    case 'open vraag': {
      const limit = q.exam.wordLimit;
      Object.assign(entry, {
        interaction_type_slug: 'essay',
        interaction_data: {
          rce: true, essay: null, word_count: true, file_upload: false, spell_check: true,
          word_limit_enabled: !!limit,
          word_limit_min: limit && limit.min !== null ? String(limit.min) : null,
          word_limit_max: limit && limit.max !== null ? String(limit.max) : null,
        },
        properties: {},
        scoring_data: { value: q.exam.grading ? inlineHtml(q.exam.grading) : '' },
        scoring_algorithm: 'None',
      });
      break;
    }
    case 'bestand':
      Object.assign(entry, {
        interaction_type_slug: 'file-upload',
        interaction_data: { files_count: String(q.exam.fileCount || 1), restrict_count: q.exam.fileCount !== null },
        properties: { allowed_types: q.exam.fileTypeList.map((t) => `.${t}`).join(','), restrict_types: q.exam.fileTypeList.length > 0 },
        scoring_data: { value: '' },
        scoring_algorithm: 'None',
      });
      break;
    case 'hotspot':
      Object.assign(entry, {
        interaction_type_slug: 'hot-spot',
        interaction_data: { image_url: opts.imageUrl ? opts.imageUrl(q.exam.image) : q.exam.image },
        properties: {},
        scoring_data: { value: q.exam.region },
        scoring_algorithm: 'HotSpot',
      });
      break;
    case 'formule':
      Object.assign(entry, {
        interaction_type_slug: 'formula',
        interaction_data: {},
        properties: {},
        scoring_data: {
          value: {
            formula: q.exam.formula,
            numeric: { type: 'marginOfError', ...q.exam.marginValue },
            variables: q.exam.vars.map((v) => ({ name: v.name, min: String(v.min), max: String(v.max), precision: v.precision })),
            answer_count: String(q.exam.solutionCount),
            generated_solutions: formulaSolutions(q.exam, `${seed}|${position}|formula`),
          },
        },
        scoring_algorithm: 'Numeric',
      });
      break;
    default:
      throw new Error(`unsupported type ${q.type}`);
  }

  const points = q.exam && q.exam.pointsValue !== null ? q.exam.pointsValue : opts.pointsPerQuestion;
  return { item: { entry_type: 'Item', position, points_possible: points, entry } };
}

function optionFeedbackList(q, fb) {
  const letters = Object.keys(q.optionFeedback);
  if (!letters.length) return '';
  return letters.map((l) => {
    const opt = q.options.find((o) => o.letter === l);
    return `<p><strong>${opt ? `${l}. ${inlineHtml(opt.text)}` : l}</strong>: ${fb(q.optionFeedback[l])}</p>`;
  }).join('');
}

// rich-fill-blank. Blanks are written as [[...]] in Vraag; "invullen" without [[ ]] gets one blank
// at the end. Experimental: the item_body placeholder format is not documented by Instructure.
function fillBlank(q, id, opts) {
  let blanks = blanksIn(q.question);
  let question = q.question;
  if (q.type === 'invullen' && !blanks.length) {
    question = `${question}\u00a0[[${q.correct}]]`;
    blanks = blanksIn(question);
  }
  const wordBank = q.type === 'woordenbank'
    ? [...new Set([...blanks.map((b) => b.options[0].text), ...q.distractors])].map((w, i) => ({ id: id(`word-${i}`), item_body: plain(w) }))
    : [];

  const bl = blanks.map((b, i) => {
    const bid = id(`blank-${i}`);
    if (q.type === 'dropdown') {
      const choices = b.options.map((o, j) => ({ id: id(`blank-${i}-opt-${j}`), position: j + 1, item_body: plain(o.text) }));
      const right = choices[b.options.findIndex((o) => o.correct)];
      return {
        def: { id: bid, answer_type: 'dropdown', choices },
        score: { id: bid, scoring_data: { value: right.id, blank_text: right.item_body }, scoring_algorithm: 'Equivalence' },
        text: right.item_body,
      };
    }
    if (q.type === 'woordenbank') {
      const word = plain(b.options[0].text);
      const choice = wordBank.find((w) => w.item_body === word);
      return {
        def: { id: bid, answer_type: 'wordbank', choices: null },
        score: { id: bid, scoring_data: { value: word, choice_id: choice.id, blank_text: word }, scoring_algorithm: 'TextEquivalence' },
        text: word,
      };
    }
    const variants = b.options.map((o) => plain(o.text));
    return {
      def: { id: bid, answer_type: 'openEntry' },
      score: { id: bid, scoring_data: { value: variants, blank_text: variants[0] }, scoring_algorithm: 'TextInChoices' },
      text: variants[0],
    };
  });

  // Replace each [[...]] by a placeholder span (item_body) and a backticked answer (working_item_body).
  let body = '';
  let working = '';
  let last = 0;
  blanks.forEach((b, i) => {
    const before = question.slice(last, b.index);
    body += inlineKeepSpaces(before) + `<span id="blank_${bl[i].def.id}"></span>`;
    working += inlineKeepSpaces(before) + '`' + bl[i].text + '`';
    last = b.index + b.length;
  });
  body += inlineKeepSpaces(question.slice(last));
  working += inlineKeepSpaces(question.slice(last));

  const shuffleChildren = Object.fromEntries(bl.map((b, i) => [String(i), { children: b.def.answer_type === 'dropdown' ? { choices: { shuffled: opts.shuffleChoices } } : null }]));
  return {
    interaction_type_slug: 'rich-fill-blank',
    item_body: `<p>${body}</p>`,
    interaction_data: { blanks: bl.map((b) => b.def), word_bank_choices: wordBank, reuse_word_bank_choices: false },
    properties: { shuffle_rules: { blanks: { children: shuffleChildren } } },
    scoring_data: { value: bl.map((b) => b.score), working_item_body: `<p>${working}</p>` },
    scoring_algorithm: 'MultipleMethods',
  };
}

// ---------------------------------------------------------------------------------------------
// One "Test jezelf" block -> { title, questions, problems, payload(builder) }

function parseQuiz(quiz) {
  // Each question keeps its source block (not enumerable: never part of a payload), for the stable
  // question id of --quiz-data.
  const questions = quiz.texts.flatMap(splitQuestions).map((text) => {
    const q = parseQuestion(text, { exam: quiz.exam === true });
    Object.defineProperty(q, 'source', { value: text, enumerable: false });
    return q;
  });
  const problems = [];
  questions.forEach((q, i) => {
    for (const msg of validate(q)) problems.push(`${quiz.where}, question ${i + 1}: ${msg}`);
  });
  if (!questions.length) problems.push(`${quiz.where}: no questions found (each starts with "Sectie:" or "Type:")`);
  const experimental = [...new Set(questions.map((q) => q.type).filter((t) => EXPERIMENTAL.has(t)))];
  return { ...quiz, questions, problems, experimental };
}

// Rewrites "zie 1.1" / "(zie 2.4)" in feedback HTML to links to that section's page.
// link(href, num) builds the anchor; the default is the Canvas one.
function sectionLinker(sectionHref, link = (href, num) => `<a href="${escHtml(href)}" target="_blank">${num}</a>`) {
  return (html) => html.replace(/\b(zie\s+(?:de\s+\w+\s+in\s+)?)(\d+(?:\.\d+)+)\b/gi, (m, zie, num) => {
    const href = sectionHref(num);
    return href ? `${zie}${link(href, num)}` : m;
  });
}

function buildPayload(parsed, { opts, sectionHref }) {
  const linkSections = sectionLinker(sectionHref);
  const items = parsed.questions.map((q, i) => buildItem(q, { seed: parsed.key, position: i + 1, opts, linkSections }));
  const quiz = {
    title: parsed.title,
    instructions: opts.instructions || '',
    points_possible: Math.max(1, items.length * opts.pointsPerQuestion),
    grading_type: 'points',
    quiz_settings: {
      calculator_type: 'none',
      one_at_a_time_type: 'none',
      shuffle_answers: false, // per item via shuffle_rules
      shuffle_questions: false,
      has_time_limit: false,
      require_student_access_code: false,
      multiple_attempts: {
        multiple_attempts_enabled: true,
        attempt_limit: false,
        max_attempts: null,
        score_to_keep: 'latest',
        cooling_period: false,
      },
      result_view_settings: { result_view_restricted: false },
    },
  };
  return { quiz, items };
}

// ---------------------------------------------------------------------------------------------
// --quiz-data: the same parsed quiz as the Canvas payload, in a plain shape for the public site.
// Nothing is parsed again: every field comes from parseQuiz(); HTML uses the payload's helpers.
// sectionRef(num) -> "module-1.md#1_1": "zie 1.1" becomes a link the export rewrites.

const questionId = (q) => crypto.createHash('sha256').update(q.source ?? '').digest('hex').slice(0, 16);

function publicQuiz(parsed, { opts = {}, sectionRef = () => null } = {}) {
  const linkSections = sectionLinker(sectionRef,
    (ref, num) => `<a href="${escHtml(ref)}" data-ti-page-link="${escHtml(ref)}">${num}</a>`);
  const fb = (s) => (s ? linkSections(inlineHtml(s)) : '');
  return {
    key: parsed.key,
    title: parsed.title,
    file: parsed.file,
    experimental: parsed.experimental,
    questions: parsed.questions.map((q, i) => ({
      id: questionId(q),
      position: i + 1,
      section: q.section || null,
      type: q.type,
      ...publicBody(q, opts),
      code: q.code || null,
      feedback: {
        general: fb(q.feedback),
        correct: fb(q.feedbackCorrect),
        incorrect: fb(q.feedbackIncorrect),
        options: Object.fromEntries(Object.entries(q.optionFeedback).map(([letter, text]) => [letter, fb(text)])),
      },
    })),
  };
}

// prompt (HTML) and the type-specific answer fields.
function publicBody(q, opts) {
  const options = q.options.map((o) => ({ id: o.letter, html: inlineHtml(o.text) }));
  switch (q.type) {
    case 'meerkeuze':
      return { prompt: inlineHtml(questionWithHint(q, opts)), options, correct: q.correct.trim() };
    case 'meerdere antwoorden':
      return { prompt: inlineHtml(questionWithHint(q, opts)), options, correct: q.correct.split(',').map((s) => s.trim()).filter(Boolean) };
    case 'juist/fout':
      return { prompt: inlineHtml(q.question), correct: parseBool(q.correct) };
    case 'koppelen':
      return {
        prompt: inlineHtml(q.question),
        correct: q.pairs.map(([left, right]) => ({ left: plain(left), right: plain(right) })),
        distractors: q.distractors.map(plain),
      };
    case 'ordenen':
      return { prompt: inlineHtml(q.question), correct: q.order.map((text) => inlineHtml(text)) };
    case 'categoriseren':
      return {
        prompt: inlineHtml(q.question),
        correct: q.categorized.map(([item, category]) => ({ item: plain(item), category: plain(category) })),
        distractors: q.distractors.map(plain),
      };
    case 'numeriek':
      return { prompt: inlineHtml(q.question), correct: parseNumeric(q.correct) };
    case 'dropdown':
    case 'woordenbank':
    case 'invullen': {
      // As fillBlank(): "invullen" without [[ ]] gets one blank at the end.
      let question = q.question;
      let blanks = blanksIn(question);
      if (q.type === 'invullen' && !blanks.length) {
        question = `${question}\u00a0[[${q.correct}]]`;
        blanks = blanksIn(question);
      }
      let prompt = '';
      let last = 0;
      blanks.forEach((b, i) => {
        prompt += inlineKeepSpaces(question.slice(last, b.index)) + `<span data-blank="${i}"></span>`;
        last = b.index + b.length;
      });
      prompt += inlineKeepSpaces(question.slice(last));
      const correct = blanks.map((b) => (q.type === 'dropdown'
        ? { options: b.options.map((o) => plain(o.text)), answer: plain(b.options.find((o) => o.correct)?.text ?? '') }
        : q.type === 'woordenbank'
          ? { answer: plain(b.options[0].text) }
          : { answers: b.options.map((o) => plain(o.text)) }));
      return {
        prompt,
        correct,
        ...(q.type === 'woordenbank'
          ? { wordBank: [...new Set([...blanks.map((b) => plain(b.options[0].text)), ...q.distractors.map(plain)])] }
          : {}),
      };
    }
    default:
      throw new Error(`unsupported type ${q.type}`);
  }
}

module.exports = {
  parseQuiz, buildPayload, buildItem, sectionLinker, inlineHtml, publicQuiz, splitQuestions, parseQuestion, parseNumeric, uuid,
  compileFormula, parseZone, EXAM_TYPES,
};
