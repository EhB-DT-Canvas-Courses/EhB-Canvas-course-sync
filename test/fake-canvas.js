'use strict';
// A tiny in-memory Canvas for tests: the page endpoints sync.js uses (list, create, update incl.
// front_page) and New Quizzes with their assignment groups. Every request is recorded.

const http = require('http');

function slug(title) {
  return String(title).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

async function startFakeCanvas({ courseId = 1, pages: initial = [], quizzes: initialQuizzes = [], groups = [] } = {}) {
  let nextId = 100;
  const pages = initial.map((p) => ({ page_id: nextId++, url: slug(p.title), published: false, front_page: false, ...p }));
  const quizzes = initialQuizzes.map((q) => ({ items: [], published: true, ...q }));
  const requests = [];
  const fake = { failUpdateOf: null }; // the address of a page that can't be updated
  const base = `/api/v1/courses/${courseId}/pages`;

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://fake');
      const body = raw ? JSON.parse(raw) : null;
      requests.push({ method: req.method, path: url.pathname, body, auth: req.headers.authorization });
      const send = (status, data) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(data));
      };

      if (req.method === 'GET' && url.pathname === base) return send(200, pages);
      if (req.method === 'POST' && url.pathname === base) {
        const w = body.wiki_page;
        // Like Canvas: a second page with a title gets its own address.
        let url = slug(w.title);
        for (let n = 2; pages.some((p) => p.url === url); n++) url = `${slug(w.title)}-${n}`;
        const page = { page_id: nextId++, url, title: w.title, body: w.body, published: !!w.published, front_page: false };
        pages.push(page);
        return send(200, page);
      }
      if (req.method === 'PUT' && url.pathname.startsWith(`${base}/`)) {
        const page = pages.find((p) => p.url === decodeURIComponent(url.pathname.slice(base.length + 1)));
        if (!page) return send(404, { errors: [{ message: 'page not found' }] });
        if (page.url === fake.failUpdateOf) return send(500, { errors: [{ message: 'failed on purpose' }] });
        const w = body.wiki_page;
        if (w.title !== undefined && w.title !== page.title) { page.title = w.title; page.url = slug(w.title); }
        if (w.body !== undefined) page.body = w.body;
        if (w.published !== undefined) page.published = w.published;
        if (w.front_page) {
          if (!page.published) return send(400, { errors: [{ message: 'The front page cannot be unpublished' }] });
          for (const p of pages) p.front_page = false;
          page.front_page = true;
        }
        return send(200, page);
      }
      const course = `/api/v1/courses/${courseId}`;
      if (url.pathname === `${course}/assignment_groups`) {
        if (req.method === 'GET') return send(200, groups);
        const group = { id: nextId++, name: body.name };
        groups.push(group);
        return send(200, group);
      }
      if (req.method === 'PUT' && url.pathname.startsWith(`${course}/assignments/`)) {
        quizzes.find((q) => String(q.id) === url.pathname.split('/').pop()).published = body.assignment.published;
        return send(200, {});
      }
      const quizBase = `/api/quiz/v1/courses/${courseId}/quizzes`;
      if (url.pathname === quizBase) {
        if (req.method === 'GET') { // two per page, so the tool has to follow the Link header
          const page = Number(url.searchParams.get('page') || 1);
          if (page * 2 < quizzes.length) res.setHeader('link', `<http://${req.headers.host}${quizBase}?page=${page + 1}>; rel="next"`);
          return send(200, quizzes.slice((page - 1) * 2, page * 2).map(({ items, ...q }) => q));
        }
        const quiz = { id: String(nextId++), items: [], published: false, ...body.quiz };
        quizzes.push(quiz);
        return send(200, quiz);
      }
      const [, quizId, items, itemId] = url.pathname.match(new RegExp(`^${quizBase}/(\\d+)(/items(?:/(\\d+))?)?$`)) || [];
      const quiz = quizzes.find((q) => String(q.id) === quizId);
      if (quiz) {
        if (!items && req.method === 'PATCH') Object.assign(quiz, body.quiz);
        if (!items) return send(200, quiz);
        if (req.method === 'POST') quiz.items.push({ id: nextId++, ...body.item });
        if (req.method === 'DELETE') quiz.items = quiz.items.filter((i) => String(i.id) !== itemId);
        return send(200, quiz.items);
      }
      send(404, { errors: [{ message: `not implemented in fake: ${req.method} ${url.pathname}` }] });
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  Object.assign(fake, {
    baseUrl: `http://127.0.0.1:${port}`,
    courseId,
    pages,
    quizzes,
    groups,
    requests,
    frontPageRequests: () => requests.filter((r) => r.method === 'PUT' && r.body && r.body.wiki_page && r.body.wiki_page.front_page),
    reset() { requests.length = 0; },
    close: () => new Promise((resolve) => server.close(resolve)),
  });
  return fake;
}

module.exports = { startFakeCanvas };
