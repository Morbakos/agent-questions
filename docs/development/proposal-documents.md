# Proposal: documents with inline questions

Status: **draft for discussion**, nothing implemented. Written to decide whether the idea is worth building.

## Problem

When an agent prepares work from a ticket or a spec, it reads a lot of context and then asks questions. Today the context
and the questions are separate: the context lives in the chat, the questions in a form. As the discussion goes on, earlier
decisions are forgotten or contradicted, and the same question is asked again in another form.

## Goal

The agent publishes a **markdown document made of sections**. Questions are anchored in the sections they belong to, so
the user reads the context and answers right below it. The document is the shared state of the discussion: it holds the
context, the questions and the decisions.

## Decisions already taken

1. The user **comments on a passage of text** (a selected phrase), as in Claude Docs or Confluence. The user does not
   edit the agent's markdown: the agent is the only one who rewrites sections. A comment reaches the agent immediately
   **only if it mentions `@agent`**; otherwise nothing happens until the user tells the agent (see "Comments").
2. An **answer can be changed** after it was given. The agent is told **what changed**: question, value before and value
   after, not only the new value.
3. The app **never uploads** the document anywhere (Confluence or other). It only **renders** it: to the agent through a
   dedicated tool, to the user in the UI.
4. The **user closes** the document, either in the UI or through their agent. Closing is reversible.
5. **No dependencies between questions** for now.

## Document and questions are two notions

A document is its own entity. Standalone `ask_user` sessions are untouched: a question can still be asked without any
document. Questions that belong to a document reuse `QuestionSchema` as is; their position comes from a marker in the text.

|                | Standalone session (today)              | Document (new)                                         |
| -------------- | --------------------------------------- | ------------------------------------------------------ |
| Content        | A list of questions                     | Sections of markdown, each with zero or more questions |
| Answering      | One submission closes the session       | Drafts, then a "Send to agent" button; answers can be changed |
| Lifecycle      | `pending`, then `answered` / `declined` | `open` and `closed`, reversible                        |
| Agent informed | Once, with the final answers            | By events (see below)                                  |

### Share the mechanism or not?

Recommendation: **two separate mechanisms for storage and lifecycle, one shared kernel for everything pure.**

- Not shared: tables, repositories, services, waiting. A session is one-shot and closed forever (`409` afterwards); a
  document is long-lived and mutable. Forcing both into one entity would add a mode flag to every rule of
  `SessionsService`, and the "closed sessions never change" invariant would stop being true.
- Shared: `QuestionSchema`, `AnswerSchema`, `validateAnswers` (`answers.ts`), and in the UI the `question/` and
  `markdown-field/` components. These are already independent of the session lifecycle.

The cost of separating is a second repository and service; the cost of merging would be paid in every future change to
sessions. Both can be revisited: nothing in the data model prevents moving documents onto sessions later.

## Data model

Table `documents` (one row per document; same owner rules as `sessions`: every repository method takes the owner first):

| Column          | Meaning                                                                |
| --------------- | ---------------------------------------------------------------------- |
| `id`            | UUID, the `document_id` seen by agents and in UI addresses (`/d/<id>`) |
| `owner_user_id` | Owner                                                                  |
| `title`         | Title                                                                  |
| `sections`      | JSON array of `{ id, title, markdown }`, in order                      |
| `questions`     | JSON array of `Question` (position comes from the marker in the section markdown, see "Where a question sits in the text") |
| `answers`       | JSON map of question id to the **confirmed** `Answer`                  |
| `draft`         | JSON map of question id to the in-progress `Answer` (not yet confirmed) |
| `revision`      | Incremented by each edit made by the agent                             |
| `status`        | `open` or `closed`                                                     |
| `created_at`, `updated_at`, `closed_at` | Timestamps (ms)                                |

Table `document_comments`:

| Column        | Meaning                                                                                      |
| ------------- | -------------------------------------------------------------------------------------------- |
| `id`          | UUID                                                                                         |
| `document_id` | Parent document                                                                              |
| `section_id`  | Section holding the passage                                                                  |
| `quote`       | The selected text                                                                            |
| `prefix`, `suffix` | A few characters before and after the quote, to find it again                           |
| `text`        | The comment (markdown)                                                                       |
| `author`      | `user` or `agent`                                                                            |
| `parent_id`   | The comment this replies to, for threads. `NULL` for a root comment                          |
| `mentions_agent` | `1` if the text contains `@agent`                                                         |
| `resolved`    | `0` or `1`                                                                                   |
| `created_at`  | Timestamp (ms)                                                                               |

Table `document_events`: append-only log of what can wake the agent.

| Column        | Meaning                                                                             |
| ------------- | ----------------------------------------------------------------------------------- |
| `document_id` | Parent document                                                                     |
| `seq`         | Increasing integer per document                                                     |
| `type`        | `answered`, `answer_changed`, `mention`, `closed`, `reopened`. Never purged: it is also the answer history |
| `payload`     | JSON: `{ question_id, before, after }`, `{ comment_id }`, ...                       |
| `created_at`  | Timestamp (ms)                                                                      |

`document_events` is what makes "before and after" possible: the server writes the previous value at the moment the
answer is replaced. `documents.agent_cursor` holds the last `seq` returned to the agent, so a call without `after_seq`
returns only what is new.

Requires a **new migration** (`Migration002Documents`); `Migration001Initial` is never edited.

## Where a question sits in the text

A section is not "text, then its questions": questions can fall between paragraphs, as in

```md
# Section 1

Lorem ipsum Lorem ipsum Lorem ipsum
<!-- question: storage -->
<!-- question: retention -->

Lorem ipsum Lorem ipsum Lorem ipsum
<!-- question: migration_order -->

# Section 2
```

**A marker in the markdown references a question by its `id`**; the question itself (type, options, prompt...) is defined
in the `questions` array, as today. The markdown is therefore the single place that says *where*, and the array says
*what*.

Why an HTML comment, `<!-- question: id -->`:

- It is valid markdown everywhere. A document uploaded as a file, copied, or exported shows no junk in a renderer that
  does not know the marker (Confluence, GitHub, an editor).
- It is easy for an agent to write, and a file produced elsewhere can be uploaded with the markers in place (see the
  upload section).
- Alternatives (custom directives such as `:::question`, `{{question:id}}`) would show as literal text outside the app.
  A structured `blocks: [{ markdown } | { question }]` form is the other option; it is heavier to write and does not fit
  uploading an existing `.md` file, so it is not proposed.

Rules, checked in one **pure function in `packages/shared`** (no zod, like `answers.ts`) used by the server to validate
and by the UI to render:

- The document is cut at each marker into an ordered list of blocks: markdown chunk, question, markdown chunk, ...
  Markers inside fenced or inline code are ignored, so an agent can quote the syntax.
- **One invariant, imposed: markers and questions match exactly, one to one.** Every marker has a question, and every
  question has exactly one marker. There is no `section_id`, no placeholder, no "unplaced" tray, no warning.
- **Every write is validated on the resulting state, atomically.** A violation is a `422` that lists the offending ids
  (markers without a question, questions without a marker, an id used as a marker twice, a duplicate question id),
  and nothing is stored. A visible document therefore always satisfies the invariant.
- Sections are cut at the **shallowest heading level present** (here `#`), or at the level given by `split_level`.
  A heading inside a fenced code block does not cut.

### How the text and the questions are sent

**Questions are defined first, the text references them.** There are two ways in, and the same rule applies to both:

1. **Inline** (normal size): one `create_document` call with `markdown` (or `sections`) **and** `questions`. It is
   validated atomically: the document exists only once it is consistent.
2. **Large file**: `request_document_upload({ title, questions })` stores the questions on a **draft** document, which the
   user cannot see. The agent then uploads the `.md` with the `curl` it was given; the body is validated against the stored
   questions, and on success the document becomes visible. A failed upload is a `422` and the draft stays, so the agent
   can fix the file and upload again with a new ticket. A draft that is never completed is deleted after a short delay.

After creation, `update_document` takes `sections` and/or `questions` (add or replace **by `id`**, like
`update_questions`) and is validated on the final state. So adding a question means rewriting the section that holds its
marker **in the same call**, and removing a question means removing its marker in that call.

Consequences:

- When the agent rewrites the text only, it does **not** resend the questions: ids are stable, so existing answers and
  history stay attached as long as the marker keeps its id.
- The only moment a document is incomplete is the few seconds between `request_document_upload` and the upload, and it
  is invisible then, so no `ready` flag is needed.

Consequences elsewhere:

- `get_document` replaces each marker with the answer (and `include_history` adds the changes), so the decision sits where
  the question was.
- A comment's quote is matched only inside the **markdown chunks** of its section, never across a question block, so
  selecting text cannot straddle a form. A selection that touches a question is clipped to the text around it.
- Because markers are plain text in `sections[].markdown`, an agent rewriting a section with `update_document` moves a
  question by moving its marker. Adding or removing one is validated like any other write (see the invariant above).

## Comments

A comment is anchored to a **quoted passage** of a section, not to a whole section. The anchor stores the quote with a
little context before and after (the same idea as the W3C text quote selector), so it survives small edits.

- **Anchor lost**: the agent rewrites sections, so a quote may disappear. The comment is then shown at the top of its
  section as "outdated", never deleted silently.
- **Two cases**, decided when the comment is posted by looking for the token `@agent` in its text:
    - **With `@agent`**: the server writes a `mention` event. A pending `wait_for_changes` returns at once with the
      comment, its quote, its section and the thread so far.
    - **Without**: the comment is stored and visible in the UI, and **no event is written**. The agent sees it only if it
      asks: `get_document` can include unmentioned comments (`include_comments: true`), which is what an agent does after
      the user says "I left comments" in the chat. This mirrors Claude Docs, where only a mention triggers the agent.
- The agent answers with `reply_to_comment` (thread reply, optionally `resolve: true`). Without it a mention could not be
  answered in place.

## MCP tools

New tools, added to `QuestionTools`. Their descriptions are prompts: they need the same care as the existing ones.

| Tool               | Purpose                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| `create_document`  | `{ title, sections: [{ id, title, markdown }], questions }`, or `{ title, markdown, questions }` instead of `sections`: the server splits the text on headings (shallowest level present, or `split_level`) and derives each section `id` from its title. Question positions come from `<!-- question: id -->` markers, which must match `questions` exactly (`422` otherwise). Returns `document_id` and the UI address. |
| `request_document_upload` | For a large file the agent already has on disk. Takes `{ title, questions }` (or `{ document_id }` to replace the text of an existing document), returns a one-time upload URL and a ready-to-run `curl` command. See "Uploading a large file". |
| `update_document`  | `sections` and/or `questions`, both added or replaced **by `id`** (same semantics as `update_questions`), `remove_question_ids` (the only way to drop a question without dropping its section), `after_section_id`, `expected_revision`. Validated on the resulting state. Refused (`409`) if the document is closed. |
| `remove_sections`  | Removes sections and the questions whose markers they hold (`destructiveHint: true`, refuses to empty the document). |
| `wait_for_changes` | Long polling (`AQ_WAIT_SECONDS`, `wait_seconds`) that returns the new events, or `pending`.                      |
| `get_document`     | Renders the document for the agent: `format: "markdown"` (decisions written in place) or `"json"`, optional `include_comments`. |
| `reply_to_comment` | Replies in a thread, optionally resolves it.                                                                     |
| `close_document` / `reopen_document` | Only when the user asked for it in the conversation; the description says so.                  |

### Uploading a large file

Sending a big document inline forces the agent to write it back into its own call even though it already exists as a
file. For that case, an HTTP upload that is **entirely driven by an MCP tool**:

1. The agent calls `request_document_upload({ title, questions })`. The questions are stored on an invisible **draft**
   document. With `document_id` instead, the upload replaces the text of an existing document and is validated against
   its current questions.
2. The server returns `{ upload_url, expires_at, curl }`. The URL carries a **one-time ticket** bound to the caller and
   to that document. The ticket is stored only as a SHA-256 hash (like invitation links), expires after a few minutes,
   and is consumed by the first upload. The agent needs **no API token in its shell**.
3. The agent runs the `curl` command (`PUT` or `POST` of the file, `Content-Type: text/markdown`).
4. The server splits the body on headings as `create_document` does and checks the markers against the stored
   questions. On success the document becomes visible and the answer carries `document_id` and the section ids; on a
   mismatch it is a `422` listing the ids, the draft stays, and the agent fixes the file and asks for a new ticket.

Properties:

- The server **never reads a path**: it only receives bytes, so it works against Docker or a remote server, and there is
  no arbitrary file read.
- The route is the only unauthenticated-by-cookie route that accepts a body: it is `@Public()` and authenticated by the
  ticket alone, so it must be listed in the hand-written route list of `auth.e2e-spec.ts`, refuse any other method, and
  have its own body limit (the global one is too small), set from `limits.ts`.
- The ticket URL is a secret: the request logger must mask it, like the invitation token.
- Needs a table `document_upload_tickets` (`token_hash`, `owner_user_id`, `document_id`, `expires_at`), in the same
  `Migration002Documents`.
- Only worth building if inline sending proves too costly on real tickets; it is not needed for phase 1.

### What `wait_for_changes` returns

Option **labels** come with the ids so the agent does not have to look them up:

```json
{
	"status": "changes",
	"revision": 4,
	"events": [
		{ "seq": 7, "type": "answered", "question_id": "storage", "after": { "selected": [{ "id": "sqlite", "label": "SQLite" }] } },
		{
			"seq": 8,
			"type": "answer_changed",
			"question_id": "storage",
			"before": { "selected": [{ "id": "sqlite", "label": "SQLite" }] },
			"after": { "selected": [{ "id": "postgres", "label": "PostgreSQL" }], "text": "" }
		},
		{
			"seq": 9,
			"type": "mention",
			"comment": { "id": "c1", "section_id": "migration", "quote": "drop the legacy table", "text": "@agent this ignores the audit job." }
		}
	]
}
```

### What `get_document` renders

Markdown where each question is replaced by its current answer, followed by the list of unanswered required questions.
This is the text the agent can hand to whatever tool it already has (Confluence, a file, a ticket). The app does not
call any of them.

## Consistency when the agent edits

- Changing a question's options keeps the answer where it is still valid; selected options that disappeared are dropped
  and **recorded as an `answer_changed` event**, so the change is visible to the agent too.
- A changed answer does not invalidate any other question: there are no dependencies for now.

## Saving answers

**Decision: draft autosave, and one button at the bottom of the document.** The agent should be woken by deliberate
actions only, never by work in progress.

- Typing and selecting save a **draft** silently (the existing draft mechanism). No event, so no write path runs in a loop.
- A single **Send to agent** button at the bottom commits every question whose draft differs from its confirmed answer.
  Each one writes an `answered` event (first time) or an `answer_changed` event (with `before` = last confirmed value,
  `after` = new value). The whole send is one transaction, so the agent receives the batch together.
- A comment that mentions `@agent` notifies the agent on its own, without waiting for the button.
- The button is also how the user changes an earlier answer: edit, then send again.

### History

A confirmed answer is never overwritten without a trace. `document_events` is the **permanent history**: it is never
purged and never rewritten, and `answered` / `answer_changed` rows hold every value a question ever had, with its
timestamp. `documents.answers` only caches the latest confirmed value. The UI shows the history of a question (who,
when, from what to what), and `get_document` can include it (`include_history: true`). The agent's read position
(`documents.agent_cursor`) is separate from the log, so reading never consumes history.

## HTTP API and UI

- API for the UI (all `@SessionOnly()`): list, get, `PUT` a draft, `POST` a send (commits all changed drafts), `POST` / `PATCH` comments,
  `POST` close and reopen, and `GET /api/documents/:id/export.md` which returns the same markdown as `get_document`.
- The existing 5 s polling on `revision` and the SSE stream carry over. No event is pushed to the agent: it polls with
  `wait_for_changes`, exactly like `get_answers` today.
- UI page `features/document/`: sections rendered with the existing `markdown` pipe, the question form from
  `features/session/question/` under its section, a comment popover on text selection with `@agent` completion, a
  "Copy / download as markdown" button, a Close / Reopen button, and an outline in the `mat-sidenav`. Material only.
- Selecting text in markdown **rendered** through `[innerHTML]` and mapping it back to a quote is the riskiest UI piece:
  prototype it first, with a library (below) rather than hand-written range code.

### Library for anchoring comments

**Decision: Recogito Text Annotator for the selection and the highlights, our own quote resolution for re-anchoring.**
Details, measurements and the options rejected are in
[proposal-documents-anchoring-report.html](proposal-documents-anchoring-report.html).

- `@recogito/text-annotator` (CSS Custom Highlight API renderer, no DOM mutation, `not-annotatable` blocks for the
  questions) handles the selection and draws the highlights.
- Its own anchoring is by character positions and drifts silently when the agent rewrites the text, so we plug our
  resolver in through `selectorReviveFn`. We store a W3C text quote (`quote`, `prefix`, `suffix`) and nothing else.
- Resolution rule: a unique occurrence is accepted; with several, both the prefix and the suffix must agree for at least
  a quarter of their length; otherwise the comment is shown as **outdated**. A wrong anchor is worse than none.
- The resolver is plain code with no dependency on Recogito, so falling back to a fully home-made renderer (CSS Custom
  Highlight API only) costs little if the library becomes a problem.
- Apache Annotator was rejected: archived repository, last npm release in 2022, highlights insert `<mark>` nodes that
  disappear at every markdown re-render.
- Checked in the Angular UI (throwaway prototype, Chromium): markdown pipe re-render, `OnPush`, a question between two
  sections, Material popover. Still to check: Firefox and Safari, a message when a selection crosses a question block.

## Out of scope for the first version

Dependencies between questions, locking a decision, real-time co-editing, any export that the app performs itself,
document templates.

## Implementation notes

- `wait_for_changes` never sleeps on a closed document: it returns the `closed` event once, then `status: "closed"`.
- `send` confirms only the drafts that are answered and differ from the confirmed answer; a cleared field stays a draft.
- Closing is idempotent (no second event); answers, drafts, comments and agent edits are refused with `409` while closed.
- A reply by the agent never writes an event: only a user comment that mentions `@agent` does.

## Phasing

1. `shared` types (`document.ts`), migration, repositories, `DocumentsService`, MCP tools, e2e tests in
   `mcp.e2e-spec.ts` style. Validates the agent-side contract, including `answer_changed` and `mention`.
2. The full UI page and the export route (anchoring approach decided and prototyped, see above).
3. README and `docs/` (concepts, MCP tools, data model, HTTP API).

## Open questions

- How long should an uncompleted draft (a `request_document_upload` never followed by an upload) live before it is
  deleted? Proposal: the ticket lifetime plus a short margin, purged when a new ticket is requested.
- Should `answer_changed` after confirmation also be allowed to be silent (no wake-up)? Proposal: no, a decision change
  always wakes the agent.
- Is `@agent` enough as the trigger, or should it be configurable? Proposal: a fixed `@agent`.
- Limits: implemented with provisional values in `limits.ts` (100 sections, 100 000 characters per section, 100 questions, 500 comments per document) and 100 open documents per user. To be confirmed.

## How to judge success

Run it on a real ticket and count the questions asked twice or answered contradictorily, compared with the same work done
with standalone sessions.
