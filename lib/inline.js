'use strict';
// Inlines a stylesheet into the style="" attributes of a page, for places that drop <style> and
// class rules (the Canvas mobile app, course copies, print).
//
// Supported: flat rules with literal values. At-rules (@media, @font-face …) and nested rules are
// left out, as are rules that cannot live in a style attribute (:hover, ::before …) and
// declarations that set or use a CSS variable. A <style> in the page is applied and removed.

const { parseDocument } = require('htmlparser2');
const { selectAll } = require('css-select');
const { parse: parseSelector } = require('css-what');
const { render } = require('dom-serializer');
const { removeElement, textContent } = require('domutils');
const postcss = require('postcss');
const safeParse = require('postcss-safe-parser');

const DYNAMIC = new Set(['hover', 'active', 'focus', 'visited', 'link']);
const NOT_VISUAL = new Set(['head', 'title', 'base', 'link', 'style', 'meta', 'script', 'noscript']);

// Tables also get their old HTML attributes, for places that ignore the style.
const TABLE = new Set(['table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td']);
const TABLE_ATTRIBUTES = { 'background-color': 'bgcolor', 'background-image': 'background', 'text-align': 'align', 'vertical-align': 'valign' };

// Entities stay as the renderer wrote them.
const HTML = { decodeEntities: false };

// A style="" attribute wins over every selector, !important over both.
const STYLE_ATTRIBUTE = [1, 0, 0, 0];
const IMPORTANT = 2;

function inlineCss(html, css) {
  const doc = parseDocument(html, HTML);
  const pageStyles = selectAll('style', doc);
  const sheet = [...pageStyles.map((el) => textContent(el)), css].join('\n');
  pageStyles.forEach(removeElement);

  const styles = new Map(); // element -> { props: Map(name -> declarations), raw }
  for (const rule of parseRules(sheet)) {
    for (const el of selectAll(rule.selector, doc)) {
      if (NOT_VISUAL.has(el.name)) continue;
      if (!styles.has(el)) styles.set(el, ownStyle(el));
      apply(styles.get(el).props, rule);
    }
  }
  for (const [el, style] of styles) {
    const text = styleText(style);
    if (text) el.attribs.style = text;
    if (TABLE.has(el.name)) Object.assign(el.attribs, tableAttributes(style.props));
  }
  return render(doc, HTML);
}

// One entry per selector: [{ selector, specificity, declarations }], in source order.
function parseRules(css) {
  const rules = [];
  for (const node of safeParse(css).nodes) {
    if (node.type !== 'rule') continue;
    const declarations = declarationsOf(node).filter((d) => !/\bvar\(/i.test(d.value));
    if (!declarations.length) continue;
    for (const text of node.selectors) {
      let selector;
      try {
        selector = parseSelector(text);
      } catch {
        continue; // not a valid selector: browsers skip the rule too
      }
      if (selector[0].some((part) => part.type === 'pseudo-element' || (part.type === 'pseudo' && DYNAMIC.has(part.name)))) continue;
      rules.push({ selector, specificity: specificity(selector[0]), declarations });
    }
  }
  return rules;
}

function declarationsOf(rule) {
  return rule.nodes
    .filter((node) => node.type === 'decl' && node.value.trim())
    .map((node) => ({ name: node.prop, value: node.value, important: Boolean(node.important), at: [node.source.start.line, node.source.start.column] }));
}

// [style attribute, ids, classes and attributes, tags and pseudo-classes]. Pseudo-classes count as
// tags, not as classes as in a browser: the course stylesheets were written against that order.
function specificity(parts) {
  const spec = [0, 0, 0, 0];
  for (const part of parts) {
    if (part.type === 'attribute') spec[part.name === 'id' && part.action === 'equals' ? 1 : 2]++;
    else if (part.type === 'tag') spec[3]++;
    else if (part.type === 'pseudo' && ['is', 'not', 'has'].includes(part.name) && Array.isArray(part.data)) {
      const strongest = part.data.map(specificity).sort(compare).pop() || [];
      strongest.forEach((n, i) => { spec[i] += n; });
    } else if (part.type === 'pseudo' && part.name !== 'where') spec[3]++;
  }
  return spec;
}

function compare(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

// What the element's own style="" sets. Text that is not valid CSS is kept as written, at the end.
function ownStyle(el) {
  const props = new Map();
  const own = el.attribs.style;
  if (!own) return { props, raw: '' };
  try {
    const declarations = declarationsOf(postcss.parse(`* { ${own} }`).first);
    if (!declarations.length) return { props, raw: own.trim() };
    apply(props, { specificity: STYLE_ATTRIBUTE, declarations });
    return { props, raw: '' };
  } catch {
    return { props, raw: own.trim() };
  }
}

// The strongest rule wins per property. A property set twice in one rule (a fallback) keeps both.
function apply(props, rule) {
  for (const { name, value, important, at } of rule.declarations) {
    if (name.startsWith('--')) continue;
    const [first, ...rest] = rule.specificity;
    const entry = { name, value, rule, order: [first + (important ? IMPORTANT : 0), ...rest, ...at] };
    const existing = props.get(name);
    if (existing && compare(existing[0].order, entry.order) > 0) continue;
    if (existing && existing[0].rule === rule) {
      existing.unshift(entry);
    } else {
      props.delete(name);
      props.set(name, [entry]);
    }
  }
}

// Weakest first, so that "padding" and a stronger "padding-left" work out as in the stylesheet.
function styleText({ props, raw }) {
  const text = [...props.values()].flat()
    .sort((a, b) => compare(a.order, b.order))
    .map(({ name, value }) => `${name}: ${value.replace(/"/g, "'")};`)
    .join(' ');
  return [text, raw].filter(Boolean).join(' ');
}

function tableAttributes(props) {
  const attributes = {};
  for (const [name, [{ value }]] of props) {
    if (!(name in TABLE_ATTRIBUTES) || /(linear|radial)-gradient\(/i.test(value)) continue;
    attributes[TABLE_ATTRIBUTES[name]] = value.replace(/^url\((["'])?([^"']+)\1\)$/, '$2');
  }
  return attributes;
}

module.exports = { inlineCss };
