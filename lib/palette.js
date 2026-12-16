'use strict';
// Colours. css/style.css is written in the teal template colours; a programme with its own colours
// gets shades of those instead. They are filled in while a page is built: the styles end up inline
// in the HTML, where CSS variables don't work.

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (rgb) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const mix = (rgb, to, t) => rgb.map((v) => v + (to - v) * t);
const shade = (base, to, t) => toHex(mix(hex(base.toLowerCase()), to, t));

const replaceColours = (css, map) => css.replace(/#[0-9a-fA-F]{6}(?![0-9a-fA-F])/g, (m) => map[m.toLowerCase()] || m);

// ---- Canvas pages: "colors" in course.config.json ------------------------------------------------
// main:   bars and buttons (white text on it), and darker for titles and links. At least 4.5:1 with
//         white, so every text stays readable (test/palette.test.js).
// accent: lines only, never behind or as text. Default: main.
// Colours with a meaning (callouts, exercise levels, code) are the same for everyone.
const PAGE = {
  '#25b4b1': ['accent'], '#167572': ['main'],
  '#0f6e6b': ['black', 0.12], '#0d5c5a': ['black', 0.21], '#0d2b2a': ['black', 0.63],
  '#c8e6e5': ['white', 0.78], '#d7ecec': ['white', 0.85], '#e3f1f1': ['white', 0.89],
  '#eaf7f7': ['white', 0.92], '#f3fafa': ['white', 0.96],
};
const SHADOW = /rgba\(13, 92, 90,/g; // #0d5c5a, see-through
const RULE = /[^{}]+\{[^{}]*\}/g;
const FIXED = /_extra\s*\{/; // the level "extra" has the template's teal, also next to other colours

function pageColours(css, colors) {
  if (!colors || !Object.keys(colors).length) return css;
  const main = colors.main;
  const accent = colors.accent ?? main;
  for (const [key, value] of Object.entries({ main, accent })) {
    if (!/^#[0-9a-f]{6}$/i.test(String(value))) throw new Error(`course.config.json: colors.${key} must be a colour like "#167572"`);
  }
  const map = {};
  for (const [from, [kind, arg]] of Object.entries(PAGE)) {
    map[from] = kind === 'main' ? main.toLowerCase()
      : kind === 'accent' ? accent.toLowerCase()
      : shade(main, kind === 'black' ? 0 : 255, arg);
  }
  const shadow = `rgba(${hex(map['#0d5c5a']).join(', ')},`;
  return css.replace(RULE, (rule) => (FIXED.test(rule) ? rule : replaceColours(rule, map).replace(SHADOW, shadow)));
}

// ---- PDF: "accent" in pdf.config.json ------------------------------------------------------------
// Every teal becomes a shade of cfg.accent (default: the red of the logo). Single colours can be
// overridden: "palette": { "#e8820c": "#ff0000" }.
const PDF = {
  '#25b4b1': ['accent'], '#167572': ['accent'],
  '#0f6e6b': ['black', 0.18], '#0d5c5a': ['black', 0.38], '#073332': ['black', 0.65], '#0d2b2a': ['black', 0.8],
  '#36d6d2': ['white', 0.45], '#7fb3b1': ['white', 0.55], '#c8e6e5': ['white', 0.75], '#d4f0ef': ['white', 0.82],
  '#d7ecec': ['white', 0.85], '#e3f1f1': ['white', 0.88], '#eaf7f7': ['white', 0.91], '#f3fafa': ['white', 0.95],
  // other template colours: info callout (blue), warning callout and "let op" banner (amber)
  '#3b7dd8': ['black', 0.5], '#eef4fc': ['white', 0.93],
  '#c9831a': ['fixed', '#d4560b'], '#fdf4e6': ['fixed', '#fff0e6'], '#b25d0e': ['fixed', '#b8460b'],
};

function pdfColours(css, cfg) {
  const accent = String(cfg.accent).toLowerCase();
  const map = {};
  for (const [from, [kind, arg]] of Object.entries(PDF)) {
    map[from] = kind === 'accent' ? toHex(hex(accent))
      : kind === 'black' ? shade(accent, 0, arg)
      : kind === 'white' ? shade(accent, 255, arg)
      : arg;
  }
  Object.assign(map, Object.fromEntries(Object.entries(cfg.palette || {}).map(([k, v]) => [k.toLowerCase(), v])));
  return replaceColours(css, map);
}

module.exports = { pageColours, pdfColours };
