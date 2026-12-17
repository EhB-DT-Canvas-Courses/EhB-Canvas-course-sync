# canvas-course-sync

Markdown → Canvas pages, with a generated course overview (Cursusoverzicht) on every page, syntax-highlighted code and a `cs_`-prefixed template that doesn't touch colleagues' courses.

```
content/*.md ──► render (markdown-it) ──► highlight (Shiki) ──► + overview ──► template ──► juice (inline css/style.css) ──► Canvas API
```

## Setup

```bash
npm install
cp .env.example .env          # paste a Canvas access token
# edit course.config.json: courseId, block logos, extraTocGroups
node sync.js --dry-run        # writes ./out/*.html, no Canvas calls
node sync.js                  # publish changed pages
```

Run `npm run theme`, then upload `theme-upload/canvas-upload.css` (CSS file) and `theme-upload/canvas-mobile.css` (Mobile app CSS file) in the sub-account Theme Editor. `canvas-upload.css` is `theme/canvas-theme.css` with the class prefix filled in. Rules your sub-account already has go in `theme/existing.css` (optional); they are put in front, unchanged. Edit those two, never the generated file.

**Uploading replaces the sub-account's whole CSS file.** Does your programme use TI Cursusstudio? Then download both files there (Canvas-thema): they also hold the programme's own rules and, for Toegepaste Informatica, the rules for pages that still have the old prefix `ti_`.

Commit `canvas-map.json` (page ids, slugs and content hashes; no secrets). Never commit `.env`.

## Updating a course project

Every course is its own copy of this tool; only `content/` and `review/` (and the course's own config) differ. `npm run update` (`node update.js`) brings the tool files of a course project up to date from this repository, `courseSync.updateSource` in `package.json`:

```bash
npm run update -- --dry-run   # list what would change, write nothing
npm run update                # update, then "npm ci" if the dependencies changed
```

| What | Treatment |
|---|---|
| `sync.js`, `convert-pdf.js`, `build-theme.js`, `update.js`, `template.html`, `package.json`, `package-lock.json`, `README.md`, `.gitignore`, `lib/`, `css/`, `theme/`, `assets/`, `scripts/`, `.github/workflows/test.yml` | Replaced by the upstream version |
| `test/` | Becomes an exact copy of upstream: files that are no longer upstream are removed, so the tests and golden snapshots always match the tool version |
| `course.config.json`, `pdf.config.json` | Only **missing** keys are added (new options); every value you set stays as it is |
| `content/`, `review/`, `exams/`, `exam-publish.json`, `assignments/`, `assignment-publish.json`, `glossary.json`, `.env`, `canvas-map.json`, `out/`, `theme-upload/` | Never written |
| Files only in the project (an extra logo in `assets/`, another workflow in `.github/workflows/`) | Kept, never deleted (except in `test/`) |

- **Safe to undo.** In a git project the update stops when a tool file has uncommitted changes (`--force` overrides). Afterwards `git diff` shows exactly what changed; the script prints the `git restore` command that undoes it without touching course text.
- **Options:** `--from <git url | folder>` for another source (a local checkout works too), `--ref <branch | tag>` for a specific version, `--no-install` to skip `npm ci`.
- **After an update** the script says what to do next: `node sync.js --dry-run` (a CSS or renderer change republishes every page on the next sync), `npm run theme` and a new upload when `theme/` changed.
- **Your values win.** New defaults for keys you already have are not applied: a project keeps its own block logos (for example `assets/oefening.png`). Defaults that features need are filled in when the config is loaded (`lib/config.js`), not written to the file: the callouts tip/info/warning/story are always registered (a `callouts` list in the config is extended, never shortened), and missing `calloutIcons` and `variantLabels` entries get their defaults. A course with an older config therefore still gets `::: story` and the Case label. The quiz bar is the exception by design: a quiz `logo` of `null` (or none) means "use the default icon", see Images.
- `.course-sync-version` records the upstream commit of the last update.
- **First time:** a project made before `update.js` existed does not have it yet. Copy `update.js` from this repository into the project once and run `node update.js`; from then on it updates itself.
- In this repository itself the script refuses to run (its git remote is the source): use `git pull`.

## Files per module

The [Schrijfwijzer](https://claude.ai/artifact/XCzfwcBv8Jm3rTg5NMYgv5) (chapter 17) splits each module over three files:

| File | Content | Published |
|---|---|---|
| `content/module-N.md` | Course text, with a Test jezelf after each section | Page + one quiz per Test jezelf |
| `content/module-N-oefeningen.md` | Exercises (core + extra) | Page |
| `review/module-N.md` | Notes for the reviewer: new terms, open questions, markers, content changes | Never |
| `content/images/module-N/` | Images | Course files |
| `content/files/module-N/` | Files students download (zip, pdf, xlsx, ...) | Course files |

Only `.md` files directly in `content/` are read; files whose name starts with `_` are skipped. Keep reviewer notes in `review/`.

**Markers.** `[CONTROLEREN]` and `[NIET GETEST]` stay in the course text where they apply. A page that still contains one is not published while its front matter says `published: true`; on an unpublished page the marker only gives a warning. Set other blocking markers with `blockingMarkers` in the config.

## Commands

| Command | Effect |
|---|---|
| `node sync.js --dry-run` | Build into `./out` only. Links use predicted slugs. |
| `node sync.js` | Create/adopt/rename pages as needed, then push pages whose HTML changed. |
| `node sync.js --force` | Push every page regardless of hash, e.g. after a change to `style.css`. |
| `node sync.js --only module-3.md` | Push one page (the overview still includes all pages). `content/module-3.md` works too; an unknown file stops with an error. |
| `node sync.js --dry-run --only module-3.md` | Fast preview of one page: only that page is rendered and only `out/module-3.html` is written (no quiz payloads). Its overview still lists every page. |
| `node sync.js --dry-run --asset-base-url <url>` | Dry run whose images, download links and block logos point at `<url>/<path in the project>` (e.g. `<url>/content/images/router.png`) instead of the local file, so the HTML can be served from another place. A `?query` on the URL is kept after the path. Only with `--dry-run`. |
| `node sync.js --json` | Same run, but stdout gets one JSON event per line instead of the human log (see "Machine-readable output"). Works with every other option, and with `convert-pdf.js`. |
| `node sync.js --allow-missing-images` | Publish even if an image is missing or unsupported (it shows as broken). |
| `node sync.js --with-pdf` | Also build the PDF of the **published** pages, upload it and link it at the bottom of every TOC (see "PDF in the course"). |
| `node sync.js --with-glossary` | Also publish the terms in `glossary.json` as a page and link it at the bottom of every TOC (see "Glossary in the course"). |
| `node sync.js --without-glossary` | Remove that link again. The page stays in Canvas. |
| `node sync.js --exam exams/januari.md` | Send one exam to Canvas as a graded quiz, and nothing else (see "Exams"). |
| `node sync.js --exam exams/januari.md --dry-run` | Check the exam and write its payload to `out/exams/januari.json`. |
| `node sync.js --assignment assignments/opdracht-1.md` | Send one assignment to Canvas, and nothing else (see "Assignments"). |
| `node sync.js --assignment assignments/opdracht-1.md --dry-run` | Check the assignment and write its payload and description to `out/assignments/opdracht-1.json` and `.html` (with `--asset-base-url` for a preview). |
| `npm run pdf` | Whole course as one PDF in `out/pdf/` (see "PDF of the whole course"). Never touches Canvas. |
| `npm run update` | Update the tool files from the upstream repository; `content/` and `review/` are never touched (see "Updating a course project"). |

## Front matter

```yaml
---
module: 1                       # overview group; pages with the same number are grouped
order: 1                        # order within the group
moduleTitle: "Module 1: Variabelen"   # group label (default: title of the first page in the group)
title: "..."                    # optional; default is the "# " heading
published: true                 # true/false sets Canvas publish state; false also hides it from the overview
toc: false                      # leave out of the overview entirely
tocMode: page                   # "sections" (default if the page has ## headings) or "page" (one link)
tocLabel: Oefeningen            # link text when tocMode is page
pdf: false                      # leave out of the PDF (convert-pdf.js)
home: true                      # make this page the course's front page (see below)
---
```

**Front page (`home: true`).** On publish, the one page with `home: true` becomes the course's front page (`PUT /api/v1/courses/:id/pages/:url` with `wiki_page[front_page]=true`), but only if it also has `published: true`: Canvas cannot use an unpublished page. The page is remembered as `_frontPage` in `canvas-map.json`, and the call is only made again when another page gets `home: true`, or with `--force`. With `--only` for another page, the front page is left alone. More than one page with `home: true` gives a warning (`home-multiple`) and changes nothing; so does `home: true` on an unpublished page (`home-unpublished`). Both warnings also appear in a dry run. The tool only sets the page flag: it never changes the course's home view (Course Settings → "Set home page" → Pages front page). Do that once in Canvas if the course should open on this page. Removing `home: true` leaves the current front page as it is.

## Markdown conventions

| Markdown | HTML |
|---|---|
| `# Title` | Not rendered; used as the Canvas page title |
| `## 1.1 Wat is een variabele?` | `<div class="cs_section"><a id="1_1"></a><h3>… <a class="cs_top" aria-label="Terug naar boven">↑</a></h3>`: a light header (accent stripe, teal title) with a round back-to-top arrow on the right (`backToTopText`, `backToTopLabel`) |
| `## Titel {#eigen-id}` | Same, with your own anchor id |
| `## Oefening 3 {.hard}` | Variant header: `.easy`, `.medium`, `.hard`, `.home`, `.extra`, `.case`, `.letop` (prefixed automatically). Tinted header, thick stripe in its own colour and a text label (`variantLabels`: Easy, Medium, Hard, @Home, Extra, Case, Let op; shown in capitals except @Home), so the level is not shown by colour alone. A label missing from the config gets its default (`lib/config.js`); `""` hides it |
| `### Subtitel` | `<h5>` (see `headingMap`) |
| `---` | Dropped (sections are boxes) |
| ` ```php ` (any language Shiki knows) | Highlighted code block with a language label |
| ` ```output ` / ` ```console ` / ` ```text ` | Black-and-lime output block, no highlighting |
| `` `ping` `` | `<span class="cs_mono">` |
| `` `foreach`{.keyword} `` | `<span class="cs_keyword">` |
| Paragraph starting with `Dit betekent voor jou:` | Takeaway box with bold label (`takeawayPrefix`) |
| `::: tip` / `info` / `warning` / `story` | Callout box with an icon in the left margin (`calloutIcons`: 💡 ℹ️ ⚠️ 📖, hidden from screen readers). Start the text with your own label, e.g. `**Let op:**`; it gets the callout's colour. `story` is the narrative of a case, slate grey like the `{.case}` header. These four always work: `callouts` in the config can add more, not remove them, and a missing icon gets its default |
| `::: oefening` / `github` / `jsfiddle` … `:::` | Link block with logo and heading (`blocks` in the config) |
| Markdown table | `cs_table`, dark header row, zebra rows |
| `![Alt-tekst](images/router.png)` | Image, uploaded to the course's Files on publish |
| `![Alt-tekst](images/router.png "Bijschrift")` | Same, centred with a caption under it, numbered per page: **Figuur 1.** Bijschrift (`figureLabel`, `""` turns numbering off) |
| `![Alt-tekst](images/router.png){width=480}` | Same, displayed at most 480px wide |
| `### Test jezelf 1.1 – Titel` + ` ```text ` blocks in the quiz format | A Canvas New Quiz, and a "Start de quiz" block in its place (see Test jezelf) |
| `[tekst](./module-2.md#2_1)` | Rewritten to the real Canvas URL of that page |
| `[tekst](../assignments/opdracht-1.md)`, `[tekst](../exams/januari.md)` | Rewritten to that assignment or exam in Canvas (`_assignments`, `_exams` in `canvas-map.json`). Not sent yet: `link-unknown-assignment` or `link-unknown-exam`, and the link stays as written. With `--public-markers` the link is plain text: assignments and exams aren't on the public site |
| Raw HTML | Passed through as-is (you write its classes yourself) |

Classes you write as `{.name}` get the `cs_` prefix automatically. Section ids come from the leading number (`1.1` → `1_1`), otherwise a slug. Keep numbering stable: student bookmarks and cross-links depend on it.

## Images

Put images next to the Markdown (for example `content/images/`) and reference them with a relative path. Block logos in `course.config.json` (`blocks.*.logo`) can be local paths too, relative to the project root (for example `assets/icons/oefening.svg`). `assets/icons/` holds simple SVG icons for the exercise, GitHub (`code.svg`), JSFiddle and quiz blocks: white strokes for the dark blocks, teal for the quiz bar. They are uploaded like images, so they also work in the mobile app and the PDF. The quiz bar uses `assets/icons/quiz.svg` when `blocks.quiz.logo` is missing or `null` (`lib/config.js`); set `"logo": false` for a quiz bar without icon, or a path for your own icon. (SVG as a `data:` URL inside inline CSS is not used: Canvas' sanitizer may strip it, and the theme CSS does not reach the app.) Then the logo lives in the course itself, instead of in a course students may not be enrolled in.

On `node sync.js`:

1. **Check.** Every referenced image must exist and be a png, jpg, gif, svg or webp. Any problem stops the publish, so no page goes out with a broken image. Override with `--allow-missing-images`.
2. **Upload.** New or changed images go to the course's Files, under `course-sync/` plus the image's path in the repo (`course-sync/content/images/router.png`). Canvas's own 3-step upload is used, with `on_duplicate: overwrite`, so a changed image replaces the old file instead of creating `router-1.png`.
3. **Track.** `canvas-map.json` (`_files`) stores each image's content hash and Canvas file id. Unchanged images are not uploaded again.
4. **Link.** Pages point at `<course>/files/<id>/preview`, the same URL the Canvas editor uses. When an image changes, only the pages that show it are republished.

In a dry run, images point at the local file, so `out/*.html` previews correctly in a browser. With `--asset-base-url <url>` they point at `<url>/<path in the project>` instead, for a preview served elsewhere.

Options in `course.config.json`:

| Option | Default | Effect |
|---|---|---|
| `files.folder` | `course-sync` | Top folder in the course's Files |
| `files.usageRights` | `null` | Set to `own_copyright` (or `public_domain`, `used_by_permission`, `fair_use`, `creative_commons`) if the course requires copyright info before files are visible to students. Without it, uploaded images stay invisible to students in such courses |
| `files.hidden` | `false` | `true` hides the files from the Files list; students still see them in pages. Only works if "only available with link" is enabled for files in your Canvas |

Images without alt text get a warning. Write alt text for every image that carries information; screen readers and the mobile app depend on it.

## Files to download

Put downloads in `content/files/module-N/` (any folder under `content/` works) and link to them from the Markdown with a path relative to `content/`:

```markdown
Download het [startproject](files/module-1/start.zip) en pak het uit.
```

On `node sync.js` the file goes through the same steps as an image: it is checked (a missing file stops the publish, override with `--allow-missing-files`), uploaded to the course's Files under `course-sync/content/files/module-1/` with `on_duplicate: overwrite`, tracked by content hash in `canvas-map.json` (`_files`) and not uploaded again while unchanged. The link on the page becomes `<course>/files/<id>/download?download_frd=1`, so clicking it downloads the file. A changed file replaces the old one under the same id: the link stays valid and no page needs to be republished.

- **Links only.** Any link to a local file that is not a `.md` page, an anchor or a web address is treated as a file. Images keep using `![alt](images/x.png)`.
- **`files.linkStyle`** in `course.config.json`: `"download"` (default) or `"preview"` (opens Canvas's file preview, `?wrap=1`, useful for PDFs).
- **`files.hidden`, `files.usageRights`, `files.folder`** apply to images and downloads alike.
- **Dry run:** the link points at the local file, so `out/*.html` can be tested (or at `--asset-base-url`).
- **PDF:** a download link cannot work on paper. `convert-pdf.js` keeps the link text and adds "(bestand in Canvas: start.zip)", set with `fileNote` in `pdf.config.json` (`""` hides it).
- Spaces in file names do not work in Markdown links: use `-` or `_`.

## Test jezelf (Canvas New Quizzes)

A heading that starts with `Test jezelf`, followed directly by one or more ` ```text ` blocks in the Schrijfwijzer quiz format, becomes one New Quiz. On the page, the heading and the blocks are replaced by a compact quiz bar inside the section: the quiz icon, the title with "3 vragen · telt niet mee · onbeperkt pogingen" under it, and a **Start de quiz** button on the right. On phones the button moves below the title (`theme/canvas-theme.css`, `theme/canvas-mobile.css`).

````markdown
### Test jezelf 1.1 – Algorithm

```text
Sectie: 1.1
Type: meerkeuze (één antwoord is juist)
Vraag: Welke instructie is ondubbelzinnig?
...
```
````

A block may hold one question or several, separated by a blank line. Each question starts with `Sectie:` (or `Type:` when there is no `Sectie:`). Text in parentheses after the type is for authors only.

### Fields per type

| Type | Fields (besides `Sectie`, `Type`, `Vraag`, optional `Code`) | Canvas type |
|---|---|---|
| `meerkeuze` | `Opties` (A. … D.), `Juist: A`, `Feedback A` … `Feedback D` | Multiple choice, feedback per answer |
| `meerdere antwoorden` | `Opties`, `Juist: A, C`, `Feedback A` … | Multiple answer, partial credit; the per-answer feedback is shown together after the attempt (Canvas has no per-answer feedback here) |
| `juist/fout` | `Juist: juist` or `fout` | True/False, shown as *Juist* / *Fout* |
| `koppelen` | `Paren:` lines `links → rechts`, optional `Afleiders:` (extra wrong answers) | Matching, partial credit |
| `ordenen` | `Volgorde:` the lines in the **correct** order | Ordering |
| `categoriseren` | `Indeling:` lines `item → categorie`, optional `Afleiders:` (items in no category) | Categorization |
| `numeriek` | `Juist: 1` · `3,5` · `1,5 ± 0,1` · `10 ± 5 %` · `190 tot 210`, several separated by `\|` | Numeric (exact, margin, range) |
| `dropdown` | Blanks in `Vraag`: `[[*juist\|fout\|fout]]`, the `*` marks the right option | Fill in the blank, dropdown |
| `woordenbank` | Blanks in `Vraag`: `[[woord]]`, optional `Afleiders:` | Fill in the blank, word bank |
| `invullen` | `Juist: variant \| variant` (one blank after the question), or `[[a\|b]]` blanks in `Vraag` | Fill in the blank, open entry; any listed variant counts |

Every type also takes `Feedback:` (always shown after the attempt), and optionally `Feedback bij juist antwoord:` and `Feedback bij fout antwoord:`. `Code:` takes indented lines and becomes a code block under the question. Backticks and `**vet**` work in questions, options and feedback.

### What the tool does

- **Validates first.** Every question is checked before anything is sent: a known type, `Juist` matching an option, feedback for every option, a parseable number. Any problem stops the publish and names the file, the quiz and the question number. A dry run shows the same warnings.
- **Applies the Schrijfwijzer (Q7).** If a `meerkeuze` question doesn't say *Kies één antwoord*, that sentence is appended; `meerdere antwoorden` gets *Kies alle juiste antwoorden.* Turn this off with `quizzes.addAnswerHint: false`.
- **Links section references.** *zie 1.1* in feedback becomes a link to section 1.1 on its page (opens in a new tab). In the question itself it stays plain text, so students don't leave the attempt.
- **Uses Test jezelf settings.** Unlimited attempts, latest attempt kept, results with feedback and correct answers shown after each attempt, not counted towards the final grade, in an assignment group *Test jezelf* (weight 0, created if missing). Published when the page is `published: true`.
- **Keeps quizzes stable.** One quiz per heading, tracked in `canvas-map.json` (`_quizzes`), keyed by file and heading. An unchanged quiz is skipped. A changed quiz keeps its id and link: settings are updated and the questions are replaced. A quiz deleted in Canvas is created again, and the page link is updated.
- **Takes over existing quizzes.** Without an entry in `canvas-map.json` (for example a project that lost it), a Test jezelf takes over the Canvas quiz with exactly the same title in the same assignment group: it keeps its id and link, and its questions are replaced by those in the Markdown. With several, the oldest is used and the tool says so. A quiz with that title in another group is left alone, because it may be graded. With `assignmentGroup: null` the title alone decides.
- **Doesn't delete.** Removing a Test jezelf from the Markdown leaves the quiz in Canvas; the tool reports it so you can delete it there.

In a dry run, `out/quizzes/*.json` holds the exact payload per quiz, and the quiz block links to `#cs_quiz_not_published` until the quiz exists.

### Caveats

- **Editing after attempts.** Replacing questions in a quiz students already took may be refused by Canvas or may affect their earlier results. For a Test jezelf that's usually acceptable. If Canvas refuses, either edit that question in Canvas, or give the heading a new id (`### Test jezelf 1.1 – Titel {#tj-1-1-v2}`) to create a fresh quiz.
- **Renaming a heading** creates a new quiz (the key is based on the heading). Give the heading a fixed id with `{#…}` if you expect to rename it.
- **Fill-in-the-blank and formula types.** Instructure documents fill-in-the-blank scoring, but not how blanks are positioned in the question; `dropdown`, `woordenbank`, `invullen` and `formule` follow what Canvas does and have worked in practice, so the tool no longer warns about them. The public export still lists them per quiz (`experimental`).
- **Ordering.** The tool sends the items in the correct order and relies on Canvas to shuffle them for students. Check this once in Student View.

Options in `course.config.json` (`quizzes`):

| Option | Default | Effect |
|---|---|---|
| `enabled` | `true` | `false` leaves Test jezelf blocks as plain code blocks |
| `headingPattern` | `^Test jezelf\\b` | Which headings start a quiz |
| `assignmentGroup` | `Test jezelf` | Assignment group for the quizzes; `null` keeps Canvas's default group |
| `omitFromFinalGrade` | `true` | "Do not count this assignment towards the final grade" |
| `pointsPerQuestion` | `1` | |
| `shuffleChoices` | `true` | Shuffle answer options, matching and categorization items |
| `multiAnswerScoring` | `PartialScore` | Or `AllOrNothing` |
| `matchingScoring` | `PartialDeep` | Or `DeepEquals` (all or nothing) |
| `addAnswerHint` | `true` | Append *Kies één antwoord.* / *Kies alle juiste antwoorden.* when missing |
| `instructions` | Dutch text | Shown at the top of every quiz |
| `metaText` | `{n} vragen · telt niet mee · onbeperkt pogingen` | Line under the button on the page |

`blocks.quiz` sets the block's `logo` (default `assets/icons/quiz.svg`, `false` for none), `linkText` and `linkTarget`.

## Exams (`sync.js --exam`)

An exam is a graded New Quiz, written in `exams/<name>.md`, outside `content/`. A course publish never reads `exams/`: an exam goes to Canvas only with `node sync.js --exam exams/<name>.md`, one exam at a time.

````markdown
---
title: Examen Programming 1 – januari
group: Examens          # assignment group; created with weight 0 if it doesn't exist
attempts: 1             # a number, or "onbeperkt"
keep: highest           # highest | latest | average | first (with more attempts)
timeLimit: 120          # minutes; leave out for no limit
shuffleQuestions: true
shuffleAnswers: true
oneAtATime: false
backtracking: true      # only matters with oneAtATime
calculator: none        # none | basic | scientific
results: after-last     # none | score | after-each | after-last
points: 40              # optional: the total; default the sum of Punten
---

Lees elke vraag goed. Je mag je cursus niet gebruiken.

```text
Type: meerkeuze
Punten: 2
Vraag: Welke instructie is ondubbelzinnig?
Opties:
A. ...
B. ...
Juist: B
```
````

The text outside the question blocks becomes the instructions at the top of the quiz. Question blocks are ```` ```text ```` blocks that start with `Type:` (or `Sectie:`), in the format of Test jezelf, with three differences:

- **`Punten:`** on any question (default 1, a decimal comma is fine). The exam is worth their sum, unless `points` says otherwise (for example when you add an item bank in Canvas).
- **Feedback is optional.** What students see after handing in is the `results` setting: `none` (nothing), `score` (only the score, the default), `after-each` (everything after each attempt), `after-last` (answers and feedback after the last attempt).
- **Four types only exams have.** A Test jezelf with one of them is refused.

| Type | Fields | Canvas type |
|---|---|---|
| `open vraag` | `Woorden: 50 tot 300` (or `tot 300`, `50 tot`), `Beoordeling:` notes for the grader | Essay, graded by hand |
| `bestand` | `Bestanden: 1`, `Bestandstypes: pdf, docx` | File upload, graded by hand |
| `hotspot` | `Afbeelding: images/netwerk.png` (in `exams/images/`), `Zone: rechthoek x1 y1 x2 y2`, `ovaal x1 y1 x2 y2` or `veelhoek x,y x,y x,y …`, in % of the image | Hot spot |
| `formule` | `Formule: 2 * x + y`, `Variabelen:` lines `x: 1 tot 10, 0 decimalen`, `Marge: 0,1` or `1 %`, `Oplossingen: 10` (1–200). `Vraag` shows each variable as `[x]` | Formula |

A formula may use numbers, its variables, `+ - * / ^` (or `**`), brackets, `pi`, `e` and `abs sqrt sin cos tan ln log exp round floor ceil`. The tool works out the answers itself with its own small calculator (never `eval`), the same ones on every run. Check a formula question once in Canvas.

**What `--exam` does:**

- **Validates first**, like Test jezelf: any problem stops it before Canvas is called (`blocked-exam`).
- **A new exam is created unpublished and assigned to nobody** (`only_visible_to_overrides`, without overrides). You publish it and assign it in Canvas. After that the tool never changes its published state, who it is assigned to, or the weight of a group.
- **Dates and the access code are not in the Markdown.** The dates come from `exam-publish.json` (`{ "unlockAt": "2027-01-20T08:00:00Z", "dueAt": …, "lockAt": … }`, ISO 8601; `null` clears a date, a missing key leaves it alone; ignored by git). They are the dates for everyone: once you assign the exam to everyone, they apply. The access code comes from the environment variable `EXAM_ACCESS_CODE`; without it the exam has none. The code is never written to a file or the log, and a dry run shows `(set)`.
- **Settings, dates and the access code are sent on every run.** The questions only when they changed (a hash in `canvas-map.json`, `_exams`).
- **Questions are replaced only while the exam is unpublished in Canvas.** A published exam may have attempts, so the run is refused (`exam-published`) before anything is written. Change only dates and settings then, or unpublish it in Canvas first (Canvas allows that only before anyone started it). The tool reads only the assignment's `published` flag, nothing about students.
- **Leaves what you add in Canvas.** Only the questions the tool made (their ids are in `_exams`) are deleted when questions are replaced. An item bank or a question you add in Canvas stays. The API can't make item banks or "pick N from a bank": add those in Canvas.
- **Hot spot images** go to the quiz's own storage (`media_upload_url`), not to the course Files, so students can't find them beforehand.
- **An exam deleted in Canvas** is created again, with a warning. Renaming the file makes a new exam; the old one stays in Canvas. The tool never deletes an exam.

## Assignments (`sync.js --assignment`)

An assignment is a Canvas assignment, written in `assignments/<name>.md`, outside `content/`. A course publish never reads `assignments/`: an assignment goes to Canvas only with `node sync.js --assignment assignments/<name>.md`, one at a time.

```markdown
---
title: Opdracht 1 – Een netwerk ontwerpen
group: Opdrachten        # assignment group; created with weight 0 if it doesn't exist
points: 20               # may be left out with grading: not-graded
grading: points          # points | pass-fail | percent | not-graded
submission: [upload, text]   # upload | text | url | media | on-paper | none (the last two on their own)
fileTypes: pdf, docx     # only with upload; leave out for any type
attempts: 1              # a number, or "onbeperkt" (the default)
---

Ontwerp het netwerk van ![het gebouw](images/gebouw.png) en lees eerst [module 2](module-2.md#subnetten).

## Wat je indient
...
```

The text is the description, written like a page and rendered by the same renderer: callouts, code, exercises, images and links to pages and their sections. It gets the page's look without the overview. A Test jezelf can't be in a description (`blocked-assignment`). Images and files are relative to `assignments/` (for example `assignments/images/`) and go to the course Files like a page's (`files.folder`, `files.hidden`). A link to a page goes to that page in Canvas, so it must have been published once (otherwise `link-unknown-page`).

**What `--assignment` does:**

- **Validates first.** A problem in the settings, a Test jezelf in the text (`blocked-assignment`), a missing image (`blocked-images`) or a `[CONTROLEREN]` / `[NIET GETEST]` marker (`blocked-markers`, also when nothing is published) stops it before Canvas is called. A dry run reports the same, but writes its output unless the settings are wrong.
- **A new assignment is created unpublished and assigned to nobody** (`only_visible_to_overrides`, without overrides). You publish it and assign it in Canvas. After that the tool never changes its published state, who it is assigned to, or the weight of a group.
- **Dates are not in the Markdown.** They come from `assignment-publish.json`, as for exams (`unlockAt`, `dueAt`, `lockAt`; `null` clears a date, a missing key leaves it alone; ignored by git).
- **While the assignment is unpublished in Canvas, everything is sent.** Once it is published, only the title, the description and the dates. Points, grading, submission types (with file types and attempts) and the group are compared with what the tool sent last time (a hash in `canvas-map.json`, `_assignments`), not with Canvas: changed in the Markdown, the run is refused (`assignment-published`) before anything is written, images included; unchanged, they aren't sent, so a change you made by hand in Canvas stays. The tool reads only the assignment's `published` flag, nothing about students.
- **Leaves what it doesn't manage.** Rubrics, peer review, group assignments, moderated or anonymous grading, plagiarism checks and "do not count towards the final grade" are never sent: set them in Canvas.
- **An assignment deleted in Canvas** is created again, with a warning (`assignment-recreated`). Renaming the file makes a new assignment; every `--assignment` run reports the old one as an `orphan` (`kind: assignment`). The tool never deletes an assignment.

## PDF of the whole course

```bash
npm install && npx playwright install chromium     # once; Chromium does the printing
npm run pdf                                          # = node convert-pdf.js -> out/pdf/<title>.pdf
node convert-pdf.js --module 1                       # only module 1 (comma separated: 1,3)
node convert-pdf.js --published-only                 # only pages with `published: true`
node convert-pdf.js --with-glossary                  # the terms in glossary.json as the last chapter
node convert-pdf.js --out ~/Desktop/cursus.pdf       # other output path
```

`convert-pdf.js` is separate from `sync.js`: no Canvas calls, no token, and it never reads or writes `canvas-map.json`.

- **Order:** cover, table of contents with page numbers, then per module (front matter `module`) the module page(s) followed by the exercises, in `order`. A page with `pdf: false` in its front matter is skipped. Review notes in `review/` are never included.
- **Look:** `css/style.css` (the same CSS as the Canvas pages: light section headers, variant headers, code blocks, callouts, tables) plus `css/pdf.css` (everything PDF-only: wide unframed body text without card shadows, square variant headers, page breaks, cover, table of contents, quiz text). Code is highlighted by the same Shiki step as the pages. Bookmarks and internal links (`./module-1.md#1_6`) work.
- **Table of contents:** modules and their sections only; the exercise pages are not listed (`tocExercises: true` lists them).
- **Hidden blocks:** the GitHub and exercise-link blocks are left out (`hideBlocks`; add `"jsfiddle"` to hide those too, `[]` keeps all).
- **Test jezelf:** printed as numbered questions with answer boxes. **No answers and no feedback.** Matching, ordering and categorising items, and dropdown choices, are shown in a scrambled but fixed order, so the order never gives the answer.

### PDF in the course (`sync.js --with-pdf`)

`node sync.js --with-pdf` does the normal sync and additionally:

1. builds the PDF from the pages with `published: true` (a page without that key counts as unpublished, as everywhere else in the sync). The PDF is built first, so a problem (for example Chromium not installed) stops the run before anything is sent to Canvas;
2. uploads it to the course's Files under `course-sync/pdf/<title>.pdf` (`on_duplicate: overwrite`: the file keeps its id, so the link stays valid). The upload is skipped when nothing in the PDF changed since the last upload (`_pdf` in `canvas-map.json`);
3. adds **Download deze cursus (PDF)** as the last item of the course overview on every page (`pdfLinkTitle` in `course.config.json`).

The first run with `--with-pdf` republishes every page because the overview changed; later runs only republish pages whose content changed. The link stays on later runs without `--with-pdf` and points at the last uploaded PDF (the run says so). To remove the link, delete `"_pdf"` from `canvas-map.json` and run `node sync.js --force`. `--dry-run --with-pdf` builds `out/pdf/<title>.pdf` and links it from `out/*.html`.

The PDF is built with `pdf.config.json` (title, author, date, ...), exactly like `npm run pdf`. The title also decides the file name.

With `--with-glossary` the glossary is the last chapter of the PDF. A run that leaves the glossary as it is (neither `--with-glossary` nor `--without-glossary`) puts it in the PDF when its link is in the overview and `glossary.json` is there.

### pdf.config.json

All PDF settings live in `pdf.config.json` (`--config other.json` uses another file). Every key is optional.

| Key | Default | Used for |
|---|---|---|
| `title` | `Cursus` | Cover title, PDF title, file name (`out/pdf/<title>.pdf`) |
| `subtitle` | | Cover, under the title |
| `author` | | Cover, under the subtitle |
| `organisation` | | Cover, under the logo |
| `date` | `auto` | Cover, bottom left. `auto` = current month; or any text, e.g. `Academiejaar 2026-2027` |
| `edition` | | Cover, bottom right, e.g. `Versie 1.2` |
| `logo` | `null` | Cover image (png, jpg, svg) relative to the project. Chromium cannot embed `.eps`: use the PNG (`assets/ehb-logo.png`, 1063 px = about 400 dpi at 66 mm) |
| `footer` | `{title}` | Footer text, left of the page number. Placeholders: `{title}` `{subtitle}` `{author}` `{organisation}` `{date}` `{edition}` |
| `runningHeader` | `true` | Module title at the top of each page |
| `headerPrefix` | | Text in front of the module title in the running header, e.g. `{title}` gives `Netwerken · Module 1: ...` (same placeholders as `footer`) |
| `accent` | `#E30613` | Main colour of the PDF (the red of the EhB logo). Every teal of `style.css` is replaced by a shade of it, in the PDF only; the Canvas pages are untouched |
| `palette` | `{}` | Override single colours, e.g. `{"#d4560b": "#aa3300"}` (warning callout / let-op banner are orange-red by default) |
| `tocTitle` | `Inhoud` | Heading of the table of contents |
| `tocExercises` | `false` | List the exercise pages in the table of contents |
| `hideBlocks` | `["github","oefening"]` | Link blocks left out of the PDF |
| `quizNote` | | Line under each quiz; empty hides it |
| `fileNote` | `bestand in Canvas: {name}` | Added after a link to a downloadable file; empty hides it |
| `pageSize` | `A4` | `A4`, `Letter`, ... |
- The font is Lato if installed, then Inter, Segoe UI, Arial; the PDF embeds whatever the machine has.

## Glossary in the course (`sync.js --with-glossary`)

`glossary.json`, next to `course.config.json`, holds the course's terms. TI Cursusstudio makes it for a publish; by hand works too.

```json
{
  "title": "Termenlijst",
  "terms": [
    { "term": "loop", "article": "de", "plural": "loops", "dutch": "lus" },
    { "term": "array", "article": "de", "plural": "arrays", "description": "geordende lijst van waarden", "note": null }
  ]
}
```

Only `term` is required. The values are shown as text, without Markdown or HTML. The table is in alphabetical order, and a column without any value is left out.

- **`--with-glossary`** publishes the terms as one page and links it at the bottom of the course overview, above the PDF. The page has the overview too. An unchanged list isn't sent again, and a changed list updates only its own page.
- **`--without-glossary`** removes the link. The page itself stays in Canvas; delete it there if it isn't needed.
- **Without either** everything stays as it is, so a plain `node sync.js` keeps the link.
- **Adding or removing the link updates every page once**, because the overview is on every page. That is also why neither option works with `--only`.
- **Its own page only.** A page with the same title that the tool didn't make is never taken over: the glossary then gets a second page next to it. The page is remembered as `_glossary` in `canvas-map.json` (`linked` says whether the overview links to it).
- `--dry-run --with-glossary` writes `out/_glossary.html`.

## Class prefix

Every class and fixed id on a page starts with `classPrefix` from `course.config.json`: `cs_`, also when the config has none. `topId` (`cs_top`) is the anchor at the top of the page.

- **A course with `"classPrefix": "ti_"` keeps exactly the pages it had.** That was the prefix until December 2026; `npm run update` doesn't change it. The theme in the sub-account must have the rules for the prefix your pages use.
- **Switching a course to `cs_`:** change `classPrefix` to `cs_` and `topId` to `cs_top`. The next sync updates every page once. Make sure the theme with the `cs_` rules is in the sub-account first.
- **A course that TI Cursusstudio pushes to** gets `cs_` in its config. If its tool files are older than that, run `npm run update` before publishing from the command line: the old stylesheet only knows `ti_`.
- **A theme for both:** `node build-theme.js --prefix cs_ --prefix ti_`. Without options it uses the prefix in `course.config.json`.

In `css/`, `theme/` and `template.html` the prefix is written as `px_`; `lib/prefix.js` fills in the real one.

## Styling: what lives where

| | `css/style.css` → inlined | `theme/canvas-theme.css` → sub-account theme |
|---|---|---|
| Scope | Only the generated pages | Whole sub-account; every selector starts with a `cs_` class |
| Contents | Colours, cards, typography (own font stack on `.cs_page`), code colours, overview look, float/table layout | Sticky overview, narrow-screen stacking (overview, quiz bar), hover/focus, smooth scroll, print |
| Works in mobile app / course copies / Commons | Yes | Desktop file: no. `canvas-mobile.css` covers the app (stacked layout) |
| Change takes effect | After `node sync.js --force` | Immediately |

Rule of thumb: anything a page needs to be readable goes inline. Only pseudo-classes, media queries, `position: sticky` and `:has()` go in the theme. The sticky overview also needs `.user_content:has(.cs_page) { overflow: clip }` in the theme: Canvas gives its page wrapper `overflow-x: auto`, which turns it into a scroll box of its own, and a sticky element inside it then never sticks to the window. Its `max-height` and `overflow-y: auto !important` let a long overview scroll on its own: without `!important` the inlined `overflow: hidden` wins and the bottom of the overview (other modules, the PDF link) is cut off.

Canvas' sanitizer may drop some inline properties. Publish one page to a sandbox course and compare it with the dry-run output. Anything stripped can move to the theme file, scoped to its `cs_` class. Known: `box-sizing` is stripped, so never combine a `width` with padding or a border on the same element. Put margin, border and padding on a plain block and give the element inside `width: 100%` (the quiz bar's `cs_block_row`, the table's `cs_table_wrap`).

### A programme's own colours

`colors` in `course.config.json` replaces the teal on the Canvas pages. Without it the pages keep the palette below.

```json
"colors": { "main": "#8a1c5b", "accent": "#e0559f" }
```

| Key | Use |
|---|---|
| `main` | Bars and buttons, with white text on them, so choose a colour with a contrast of at least 4.5:1 with white. Titles, links and tints are shades of it, which then are readable too (`test/palette.test.js`) |
| `accent` | Lines only. Default: `main` |

Callouts, exercise levels and code keep their colours, because those have a meaning. The PDF has its own `accent` in `pdf.config.json`. The shades are in `lib/palette.js`; a new teal in `css/style.css` needs an entry there. The theme files have no colours of their own, so one file fits every programme.

### Palette (WCAG contrast)

| Colour | Use | Contrast |
|---|---|---|
| `#25b4b1` | Borders and accents only | 2.55:1 with white, so never behind text |
| `#167572` | Overview title, link blocks, quiz button (white text) | 5.5:1 |
| `#0d5c5a` | Section titles, exercise block, table header, labels | 7.8:1 |
| `#0f6e6b` | Teal text and links on white | 6.1:1 |
| `#d7ecec` | Card borders (sections, overview, quiz bar) | decoration |

Variant labels (white text): Easy `#2e7d32` 5.1:1, Medium `#1d4f91` 8.1:1, Hard `#b42318` 6.6:1, @Home `#6b3fa0` 7.4:1, Extra `#0d5c5a` 7.8:1, Case `#455a64` 7.2:1, Let op `#a14f0a` 5.8:1. Their titles on the tinted header are all above 7:1 (Case `#263238` on `#eceff1`: 11.4:1). Story callout: bold label `#37474f` 8.8:1 and body text 10.5:1 on `#f3f5f6`. Slate is not one of the teal shades, so it stays grey in the red PDF.

### Syntax highlighting

Done at build time by Shiki (`code.theme`, default `github-dark-default`). Every token becomes `<span style="color:…">`, so no theme CSS or JavaScript is needed and it also works in the mobile app.

- **Switch theme:** change `code.theme` to any Shiki theme name (for a light theme, also change `code.background` and the `.cs_codeblock` colours).
- **Add a language label:** add an entry to `code.labels`.
- **Add a language alias:** add it to `code.aliases`.

## How publishing works

1. **Match each file to a page.** List the course's pages and match each `.md` file by its stored `page_id`. On the first run, an existing page with the **same title** is adopted, so your current pages are taken over, not duplicated. Otherwise a new page is created, unpublished unless `published: true`.
2. **Update titles first.** If a title changed, it is updated before anything else. Canvas then changes the page's URL slug, so every page is re-rendered with the new links.
3. **Sync quizzes and images.** Images are uploaded and Test jezelf quizzes are created or updated, so pages can link to them.
4. **Render every page** with its own overview: the current module is open and highlighted, and links within the page are `#anchor`s. The other modules are collapsible `<details>`; the current one is a plain block that is always open, because Canvas strips the `open` attribute from `<details>`.
5. **Push only what changed.** Pages whose final HTML hash matches `canvas-map.json` are skipped, which keeps page history clean.
6. **Front page.** The page with `home: true` is made the course's front page when that changed (`_frontPage` in `canvas-map.json`), see "Front matter".
7. **Report leftovers.** A page in `canvas-map.json` whose `.md` file is gone is reported (like a removed quiz), never deleted.

**Renamed pages (`canvas-renames.json`).** Renaming a `.md` file would make a new page and quiz and leave the old ones as leftovers. A project can say which files were renamed since the last publish:

```json
{ "renames": [{ "from": "module-3.md", "to": "module-5.md" }] }
```

Before anything else, the tool moves their entries in `canvas-map.json`: the page, its quizzes (`<file>#<id>` in `_quizzes`) and `_frontPage`. The page then keeps its Canvas page and quizzes. A real publish saves the moved map with the pages; a dry run moves them in memory only. A rename whose old name isn't in the map is skipped, so applying the file again changes nothing. One whose new name is in the map already is left alone (`rename-conflict`). Names are files in the content folder; anything else stops the run (`config`). Cursusstudio writes this file; by hand you can also rename the keys in `canvas-map.json` yourself.

**The build owns these pages.** Edits made directly in Canvas are overwritten on the next publish.

**Network errors.** A failed request names the request, the host, the real cause with its code and a hint, for example `GET https://canvas.ehb.be/api/v1/courses/43147/pages failed: getaddrinfo ENOTFOUND canvas.ehb.be (ENOTFOUND)`. A dropped connection (`ECONNRESET`, `UND_ERR_SOCKET`, timeouts) is retried up to 4 times (after 1, 2 and 4 s) for GET, PUT and DELETE. POST and PATCH are only retried when the request never reached the server (the connection or TLS handshake failed), so nothing is created twice. A file upload that drops is started again from the beginning (up to 3 times): `on_duplicate: overwrite` replaces the same file, so no copies appear. Uploads go to Instructure's file storage (`inst-fs-….inscloudgate.net`), not to the Canvas host, so a network can work for Canvas and still fail for uploads. A VPN is a common cause: if uploads keep failing, sync without it or pick another VPN server. Running the sync again after a failure is safe: unchanged pages are skipped. Certificate errors (`SELF_SIGNED_CERT_IN_CHAIN`, `UNABLE_TO_VERIFY_LEAF_SIGNATURE`) usually mean a network proxy that replaces certificates: set `NODE_EXTRA_CA_CERTS` to its root certificate or use another network.

## Machine-readable output (`--json`)

For programs that drive the tool (such as TI Cursusstudio), `node sync.js --json` and `node convert-pdf.js --json` write one JSON object per line to stdout and nothing else; stderr stays empty. The human log is unchanged without `--json`. File paths in events are relative to the project root (`content/module-1.md`); `line` is 1-based, or `null` when unknown.

| `type` | Fields | When |
|---|---|---|
| `progress` | `step`, `message` | Steps of the run: `parse`, `highlight`, `validate`, `pdf`, `pages`, `files`, `quizzes`, `render`, `frontpage`, `exam`, `assignment`; `note` for informational lines |
| `warning` | `file`, `line`, `code`, `message` | Everything the human log shows with `!` |
| `page` | `file`, `action`, `url` | Publish only. `action`: `created`, `adopted`, `renamed`, `updated`, `skipped` (HTML unchanged). The glossary's page has `glossary.json` as its `file` |
| `quiz` | `key`, `action`, `url` | Publish only. `action`: `created`, `adopted`, `updated`, `unchanged`, `recreated` |
| `exam` | `file`, `action`, `url`, `questionsReplaced` | `--exam` publish only. `action`: `created`, `recreated`, `updated` (questions replaced), `settings` (only settings, dates and code) |
| `assignment` | `file`, `action`, `url` | `--assignment` publish only. `action`: `created`, `recreated`, `updated` (everything sent), `text` (published in Canvas: only title, description and dates) |
| `file` | `path`, `action`, `url` | Publish only. Images, downloads, block logos and the PDF (`pdf/<name>`). `action`: `uploaded`, `unchanged` |
| `orphan` | `kind` (`quiz`, `page` or `assignment`), `key` or `file`, `url` | Publish only (assignments: also a dry run). Exists in Canvas, no longer in the Markdown; never deleted |
| `error` | `message`, `code`, `hint` (and `status` for a Canvas HTTP error) | The run failed; exit code 1 |
| `result` | summary | Always the last line of a successful run |

**Warning codes:** `marker-blocking` (marker on a published page: blocks publishing), `marker-allowed`, `image-missing`, `image-unsupported`, `image-outside-project`, `image-is-folder`, `image-no-alt`, `file-missing`, `file-outside-project`, `file-is-folder`, `link-unknown-page`, `link-unknown-assignment`, `link-unknown-exam`, `rename-conflict`, `quiz-invalid`, `quiz-heading-without-questions`, `quiz-questions-without-heading`, `quiz-recreated`, `quiz-adopted-ambiguous`, `home-multiple`, `home-unpublished`, `pdf-no-published-pages`, `network-retry`, `upload-retry`, `exam-setting` (unknown setting, ignored), `exam-invalid`, `exam-recreated`, `assignment-setting` (unknown setting, ignored), `assignment-invalid`, `assignment-recreated`.

**Error codes:** `blocked-images`, `blocked-markers`, `blocked-quizzes`, `blocked-exam`, `blocked-assignment` (publish refused, see the warnings), `exam-published` (questions of a published exam changed; nothing written), `assignment-published` (points, grading, submission types or group of a published assignment changed; nothing written), `canvas-http`, `network`, `no-token`, `no-title`, `glossary` (missing, invalid or without terms), `config`, `usage`, `unknown`.

**Result:** a dry run gives `{ dryRun: true, only, pages, written: ["out/module-1.html", …], files, quizzes, questions, frontPage }`; a publish gives `{ dryRun: false, only, pages, pagesUpdated, pagesUnchanged, filesUploaded, quizzes: { created, adopted, updated, unchanged }, glossary: "created" | "updated" | "unchanged" | "unlinked" | null, pdf, frontPage: { file, url, action: "set" | "unchanged" } | null }`. `--exam` ends with `{ dryRun, exam, title, questions }`, plus `points` in a dry run and `action`, `url`, `questionsReplaced` on a publish. `--assignment` ends with `{ dryRun, assignment, title, points, orphans }`, plus `files` in a dry run and `action`, `url`, `filesUploaded` on a publish. `convert-pdf.js --json` ends with `{ pdfFile, name, hash, pageCount, parts, modules }`.

```bash
node sync.js --dry-run --json | jq -c 'select(.type == "warning") | [.file, .line, .code]'
```

## Public export flags

TI Cursusstudio builds a public course website from the dry-run output. These flags exist for that export. They only work with `--dry-run`, and without them the output is exactly what it was (the golden tests check this).

```bash
node sync.js --dry-run --json --public-markers --quiz-data .public/quizzes --page-data .public/pages.json --asset-base-url /assets/<course>
```

**`--public-markers`** adds stable `data-ti-*` attributes to the HTML, and nothing else, so a program can find elements without parsing the presentation markup:

| Attribute | On |
|---|---|
| `data-ti-quiz="<quiz key>"` | The `cs_block_quiz` element of a Test jezelf (`module-1.md#test-jezelf-1-1-algorithm`) |
| `data-ti-overview` | The course overview (`#cs_overview`) |
| `data-ti-page-link="<file>#<anchor>"` | Every link in a page body written as a link to another page (`[1.6](./module-1.md#1_6)` → `module-1.md#1_6`) |
| `data-ti-file="<project path>"` | Every download link (`content/files/module-1/pingtabel.csv`) |

**`--quiz-data <dir>`** writes one JSON file per Test jezelf without problems: `<dir>/<slug of the key>.json`, the same names as `out/quizzes`. It describes the same parsed quiz the Canvas New Quiz is built from. Fields:

- `id` (the file name), `key`, `title`, `file`, `experimental`
- `questions[]`, each with:
  - `id`: the first 16 hex characters of the sha256 of the question's source block. It is stable while the question text stays the same.
  - `position`, `section`, `type`, `prompt` (HTML, with the same answer hint as in Canvas), `code`
  - `options[{id, html}]`
  - `correct`, which depends on the type:

    | Type | `correct` |
    |---|---|
    | meerkeuze | a letter |
    | meerdere antwoorden | letters |
    | juist/fout | `true`/`false` |
    | koppelen | `[{left, right}]` |
    | ordenen | the items in order |
    | categoriseren | `[{item, category}]` |
    | numeriek | the parsed ranges |
    | dropdown, woordenbank, invullen | one entry per blank: `<span data-blank="n">` in `prompt` |

  - `distractors` for koppelen and categoriseren, `wordBank` for woordenbank
  - `feedback{general, correct, incorrect, options{A: …}}`. "zie 1.1" becomes a link to `module-1.md#1_1` with `data-ti-page-link`.

**`--page-data <file>`** writes every page as the tool sees it:

- `file`, `title`
- front matter: `published`, `home`, `module`, `order`, `moduleTitle`, `toc`, `tocMode`, `tocLabel`
- `sections[{id, title, variant}]`: the anchors in the HTML and the `{.easy}`-style variant
- `quizzes[key]`

## Inventory

`node sync.js --dry-run --inventory <file>` writes what the Markdown uses, with the same keys as `canvas-map.json`: `pages` (`module-1.md`), `quizzes` (`module-1.md#test-jezelf-1-1`) and `files` (`content/images/x.png`, block logos included, also when the file itself is missing). A program can compare it with Canvas to find what is left over there. The tool itself doesn't delete pages, quizzes or files.

## Tests

`npm test` runs the tests in `test/` (Node's built-in test runner, no extra dependencies). They test the tool, not the course: every test runs on the example course in `test/fixtures/` (its `content/`, `review/`, `course.config.json` and `pdf.config.json`), never on the project's own. A course project can therefore replace `content/` and its config without breaking the tests. `test/fixtures/` is a frozen copy: changing the example in `content/` of this repository does not change what the tests see.

`test/golden/` holds the dry-run output of the example course (HTML, quiz payloads and the human log); the tests fail when any of it changes. After a deliberate change to the rendered output or to `test/fixtures/`, run `node scripts/update-golden.js` and review the diff before committing. Publishing is tested against a small fake Canvas (`test/fake-canvas.js`). Course projects receive `test/` and `scripts/` through `npm run update`, so their tests match their tool version.

**Checking the course.** `node scripts/check-content.js` does a dry run of the project's own `content/` and fails on every warning that needs a fix before publishing: an invalid quiz, a missing image or download, an image without alt text, a link to an unknown page, a blocking marker. Markers and a front page on unpublished pages are allowed. `.github/workflows/test.yml` runs this check and `npm test` on every push to `main` and on every pull request.

## Running from GitHub Actions (optional)

```yaml
on: { push: { branches: [main], paths: ['content/**', 'css/**'] } }
jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm ci && node sync.js
        env: { CANVAS_TOKEN: '${{ secrets.CANVAS_TOKEN }}' }
      - run: git config user.name bot && git config user.email bot@users.noreply.github.com && git commit -am "update canvas-map" || true && git push
```

The token has your full Canvas permissions, including sub-account admin. Give it an expiry date and keep it in repository secrets.

## Not handled (yet)

- Images in raw HTML (`<img src="...">`) are passed through as-is, not uploaded. Use Markdown image syntax.
- Old image files are not deleted from Canvas when you remove them from the Markdown.
- Images inside quiz questions (except the image of a hot spot question in an exam).
- Item banks and "pick N from a bank": the Canvas API can't create them. Add them to an exam in Canvas.
- Quizzes are not deleted from Canvas when you remove them from the Markdown (they are reported).
- Module items. Pages are not added to Canvas Modules automatically.
- Deleting pages when a `.md` file is removed. This is deliberately manual.
