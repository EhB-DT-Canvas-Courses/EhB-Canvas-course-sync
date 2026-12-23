'use strict';
// lib/inline.js: the stylesheet in the style="" attributes. The golden snapshots cover the real one.

const test = require('node:test');
const assert = require('node:assert');
const { inlineCss } = require('../lib/inline');

const same = (html, css, want) => assert.strictEqual(inlineCss(html, css), want);

test('the more specific rule wins, then the later one, then the element\'s own style', () => {
  same('<p class="a">x</p>', '.a{color:red} p{color:blue}', '<p class="a" style="color: red;">x</p>');
  same('<p>x</p>', 'p{color:red} p{color:blue}', '<p style="color: blue;">x</p>');
  same('<p style="color:green">x</p>', 'p{color:red;margin:0}', '<p style="margin: 0; color: green;">x</p>');
  same('<p style="color:green">x</p>', 'p{color:red !important}', '<p style="color: red;">x</p>');
});

test('weaker rules come first, and a fallback in one rule stays', () => {
  same('<p class="a">x</p>', '.a{padding-left:9px} p{padding:1px}', '<p class="a" style="padding: 1px; padding-left: 9px;">x</p>');
  same('<p>x</p>', 'p{display:-webkit-box;display:flex}', '<p style="display: -webkit-box; display: flex;">x</p>');
});

test('what a style attribute cannot hold is left out', () => {
  same('<p>x</p>', '@media print{p{color:red}} p:hover{color:red} p::before{content:"x"} p{--a:red;color:var(--a)} p>>{a:b}', '<p>x</p>');
});

test('table elements also get their HTML attributes', () => {
  same('<table><tr><td>x</td></tr></table>', 'td{text-align:left;vertical-align:top} tr{background-color:#fff}',
    '<table><tr style="background-color: #fff;" bgcolor="#fff"><td style="text-align: left; vertical-align: top;" align="left" valign="top">x</td></tr></table>');
});

test('text, entities, double quotes and invalid own styles survive', () => {
  same('<p title="a &amp; b">&lt;b&gt; &nbsp;é</p>', 'p{font-family:"Fira Code"}', '<p title="a &amp; b" style="font-family: \'Fira Code\';">&lt;b&gt; &nbsp;é</p>');
  same('<p style="broken">x</p>', 'p{color:red}', '<p style="color: red; broken">x</p>');
});

test('a <style> in the page is applied and removed', () => {
  same('<style>p{color:red}</style><p>x</p>', 'b{color:blue}', '<p style="color: red;">x</p>');
});
