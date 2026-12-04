# MCP tools reference

Agent Questions exposes five MCP tools for question sessions (and eight [document tools](#document-tools)): [`ask_user`](#ask_user), [`get_answers`](#get_answers),
[`get_session`](#get_session), [`update_questions`](#update_questions) and [`remove_questions`](#remove_questions). This page lists every parameter, result and error. For the concepts behind
them (sessions, waiting, idempotent resume) see [Concepts](../guide/concepts.md); to wire a client, see
[Connect your agent](../guide/connect-your-agent.md).

## Transport and identity

| Item              | Value                                                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Endpoint          | `POST {AQ_PUBLIC_URL}/api/mcp` (MCP Streamable HTTP, default `http://127.0.0.1:4317/api/mcp`)                                                                                                                  |
| Server name       | `agent-questions`                                                                                                                                                                                      |
| State             | Stateless: no `Mcp-Session-Id`, one MCP server and one transport per request                                                                                                                           |
| Request headers   | `Content-Type: application/json`, `Accept: application/json, text/event-stream`                                                                                                                        |
| Authentication    | Local profile: none (the local user). Server profile: `Authorization: Bearer aq_<id>_<secret>` (a personal API token, see [Accounts and roles](../guide/accounts-and-roles.md)). A session cookie is refused on `/api/mcp`. |
| Server `instructions` | Sent only when the browser is not opened automatically (`AQ_NO_OPEN=1`, or the server profile): it asks the agent to give the user the list address before calling `ask_user`.                     |

The owner of a session is the authenticated user of the HTTP request, never a tool argument. A session that belongs
to another user is reported as unknown.

The tool descriptions are read by models, and two of them depend on the configuration: the default of `wait_seconds`
(`AQ_WAIT_SECONDS`) and the relay hint (`AQ_NO_OPEN`). They are computed once per process, at startup. See
[Configuration](configuration.md).

The `initialize` result advertises `tools: { listChanged: true }`. This comes from the MCP SDK, which `@nestjs/mcp`
does not let the application override: the tool list is in fact fixed for the lifetime of the process, and the server
never sends a `notifications/tools/list_changed` (it is stateless and has no channel to push one). Clients can ignore
the flag.

## Calling a tool

Any MCP client works. With plain HTTP:

```bash
curl -s -X POST http://127.0.0.1:4317/api/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "ask_user",
      "arguments": {
        "title": "Database choice",
        "questions": [
          {
            "id": "db",
            "prompt": "Which database should the service use?",
            "type": "single",
            "options": [
              { "id": "pg", "label": "PostgreSQL", "recommended": true },
              { "id": "sqlite", "label": "SQLite" }
            ]
          }
        ]
      }
    }
  }'
```

Every tool returns one MCP `text` content block whose text is a JSON document (see
[Results](#results)); there is no `structuredContent`. In the server profile, add the header
`-H 'Authorization: Bearer aq_...'` to the command above.

## Shared types

### Question

Used by `ask_user.questions` and `update_questions.questions`, and returned by `get_session`. Source: `QuestionSchema` in
`packages/shared/src/schema.ts`.

| Field              | Type                                | Required                 | Default | Bounds and rules                                                                                              |
| ------------------ | ----------------------------------- | ------------------------ | ------- | ------------------------------------------------------------------------------------------------------------- |
| `id`               | string                              | yes                      |         | Matches `^[a-z0-9_]{1,64}$` (snake_case). Unique within the call. Keys the answers.                           |
| `prompt`           | string (markdown)                   | yes                      |         | 1 to 20,000 characters. Agents are told to keep it scannable (short paragraphs, lists) and to put details in `context_markdown`. |
| `type`             | `"single"`, `"multi"` or `"text"`   | yes                      |         | `single`: one option. `multi`: several options. `text`: free text.                                            |
| `header`           | string                              | no                       | none    | At most 60 characters. Short label shown in the outline; also used in "missing answer" messages.              |
| `context_markdown` | string (markdown)                   | no                       | none    | At most 200,000 characters. Code, diffs, trade-offs; shown in a collapsible block.                            |
| `options`          | array of [Option](#option)          | for `single` and `multi` | none    | At most 20. At least 2 for `single` and `multi`, with unique `id`s. Not validated for `text` and not displayed. |
| `allow_other`      | boolean                             | no                       | `true`  | Adds a free-text "Other" field to `single`/`multi`. `false` removes it.                             |
| `allow_notes`      | boolean                             | no                       | `true`  | Lets the user attach an optional note to each selected option (returned as `selected[].note`). `false` removes it. |
| `required`         | boolean                             | no                       | `true`  | A required question must be answered before the user can submit.                                              |
| `placeholder`      | string                              | no                       | none    | At most 200 characters.                                                                                       |

### Option

| Field         | Type    | Required | Bounds and rules                                                                                       |
| ------------- | ------- | -------- | ------------------------------------------------------------------------------------------------------ |
| `id`          | string  | yes      | 1 to 64 characters. Stable identifier, unique within the question.                                     |
| `label`       | string  | yes      | 1 to 200 characters.                                                                                   |
| `description` | string (markdown) | no | At most 2,000 characters. Rendered as markdown under the option label.                                |
| `recommended` | boolean | no       | Shows a "Recommended" badge. The option is not preselected. Several options may be marked. |

### `wait_seconds`

Present on `ask_user`, `get_answers`, `update_questions` and `remove_questions`. Integer from 0 to 3600 (inclusive), optional. When omitted the value of `AQ_WAIT_SECONDS`
is used (default `45`, under the usual client tool timeouts). Values above 3600 are rejected by the input schema.

- `0`: the call does not wait; it returns the current state at once.
- A positive value: the call blocks until the user answers or declines, the delay expires, the client cancels the
  call, or the server shuts down. It then returns the state at that moment.

While a call waits, the server sends an MCP progress notification right away and then every 15 seconds, if the client
accepted progress reporting. The message is `Waiting for the user's answer`. A failed
notification never interrupts the call.

## Tools

### `ask_user`

Title: "Ask the user (rich form)". Annotations: `idempotentHint: true`, `destructiveHint: false`,
`openWorldHint: false`.

Creates a question session and shows it in the web UI, or resumes an existing one.

| Parameter      | Type                              | Required | Default                       | Bounds                                                       |
| -------------- | --------------------------------- | -------- | ----------------------------- | ------------------------------------------------------------ |
| `questions`    | array of [Question](#question)    | yes      |                               | 1 to 30 items; question `id`s must be unique.                |
| `title`        | string                            | no       | `Agent questions`             | At most 120 characters.                                      |
| `session_id`   | string (UUID)                     | no       | none                          | Session returned by an earlier call.                         |
| `wait_seconds` | integer                           | no       | `AQ_WAIT_SECONDS` (default 45) | 0 to 3600. See [`wait_seconds`](#wait_seconds).              |

Behaviour:

1. Question ids are checked for duplicates (`Duplicate question ids`).
2. With `session_id`: the session is looked up for the current owner, whatever its status. `title` and `questions`
   are then **ignored**. An unknown id fails. Use this to keep waiting on a session instead of re-asking.
3. Without `session_id`: the server computes a SHA-256 hash of the title and the questions and looks for a
   **reusable** session of the same owner: same hash, and either still `pending` or closed but not yet delivered
   (`delivered_at` is empty). If one exists it is returned and no new form is created. Otherwise a new session is
   created, unless the owner already has 100 pending sessions.
4. When a session is created, the open UI tabs of the owner are notified. If the browser may be opened
   (`AQ_NO_OPEN` unset, local profile) and no UI tab of the owner is connected, the server opens the session
   address in the default browser.
5. The call waits as described in [`wait_seconds`](#wait_seconds), then returns a [result](#results).

Changing the title or any question produces a different hash, hence a new session. See
[Data model](data-model.md#session-lifecycle).

Example result when the user has not answered yet (the default behaviour):

```json
{
	"status": "pending",
	"session_id": "6f1d3c1e-9d3b-4a53-9c1e-0f4f5f6a7b8c",
	"revision": 0,
	"url": "http://127.0.0.1:4317/s/6f1d3c1e-9d3b-4a53-9c1e-0f4f5f6a7b8c",
	"message": "The user has not answered yet. Tell the user the form is waiting at the url (they can open it if the page did not open by itself). Unless you have other useful work to do, call get_answers with this session_id straight away (it waits again) and repeat until the status is 'answered' or 'declined'. Do not stop and wait for the user to tell you they have answered. Do not re-ask the questions."
}
```

With `AQ_WAIT_SECONDS=0` the message instead tells the agent to keep working on what does not depend on the answers and to call `get_answers` when it needs them.

### `get_answers`

Title: "Get the answers of a question session". Annotations: `idempotentHint: true`, `destructiveHint: false`,
`openWorldHint: false`.

Reads the state of a session created by `ask_user`, optionally waiting for the answers.

| Parameter      | Type          | Required | Default                       | Bounds                                          |
| -------------- | ------------- | -------- | ----------------------------- | ----------------------------------------------- |
| `session_id`   | string (UUID) | yes      |                               | Must belong to the caller.                      |
| `wait_seconds` | integer       | no       | `AQ_WAIT_SECONDS` (default 45) | 0 to 3600. See [`wait_seconds`](#wait_seconds). |

An unknown `session_id` (or one owned by someone else) fails with `Unknown session_id: <id>`. A pending session
also triggers the browser-opening rule described for `ask_user`.

### `get_session`

Title: "Read the questions of a session". Annotations: `readOnlyHint: true`, `idempotentHint: true`,
`openWorldHint: false`.

Reads the current title, revision and questions of a session, for an agent that lost track of what the form contains
before editing it. It never waits and never returns the user's draft or answers (use `get_answers` for the answers).
It works on a closed session too.

| Parameter    | Type          | Required | Notes                      |
| ------------ | ------------- | -------- | -------------------------- |
| `session_id` | string (UUID) | yes      | Must belong to the caller. |

Result:

```json
{
	"session_id": "6f1d3c1e-9d3b-4a53-9c1e-0f4f5f6a7b8c",
	"status": "pending",
	"title": "Database choice",
	"revision": 2,
	"url": "http://127.0.0.1:4317/s/6f1d3c1e-9d3b-4a53-9c1e-0f4f5f6a7b8c",
	"questions": [{ "id": "db", "prompt": "…", "type": "single", "options": [] }]
}
```

### `update_questions`

Title: "Add or modify questions of a pending session". Annotations: `idempotentHint: true`, `destructiveHint: false`,
`openWorldHint: false`.

Adds questions to, or modifies questions of, a session that is still pending. It never removes a question: use
[`remove_questions`](#remove_questions).

| Parameter           | Type                           | Required | Default                        | Bounds                                                                                                      |
| ------------------- | ------------------------------ | -------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `session_id`        | string (UUID)                  | yes      |                                | Must belong to the caller.                                                                                  |
| `questions`         | array of [Question](#question) | no       | none                           | 1 to 30 items, unique `id`s. Only the questions to add or change, not the complete list.                    |
| `title`             | string                         | no       | current title kept             | At most 120 characters. At least one of `title` and `questions` is required.                                |
| `after_id`          | string                         | no       | end of the list                | Id of an existing question after which the **new** questions are inserted, in the order given.              |
| `expected_revision` | integer                        | no       | no check                       | Revision the edit is based on (from `get_session` or the previous result); refused if the session moved on. |
| `wait_seconds`      | integer                        | no       | `AQ_WAIT_SECONDS` (default 45) | 0 to 3600. See [`wait_seconds`](#wait_seconds).                                                             |

Behaviour:

- A question whose `id` already exists is replaced **in place** (send it complete, not a diff); a question with a new
  `id` is added at the end, or after `after_id`. The other questions are left untouched. `after_id` never moves an
  existing question.
- The title, the questions and the hash are replaced and `revision` is incremented by one.
- The user's draft is kept for the questions that remain; selected options that no longer exist are dropped from it.
  Keep the id of a question you only reword.
- An open form notices the change within about 5 seconds, shows the new version and suspends submission until the
  user accepts it. No event is pushed.
- It then waits as described in [`wait_seconds`](#wait_seconds) and returns a [result](#results).

### `remove_questions`

Title: "Remove questions from a pending session". Annotations: `destructiveHint: true`, `idempotentHint: false`,
`openWorldHint: false`.

Removes questions from a session that is still pending. What the user already typed for them is lost.

| Parameter           | Type             | Required | Default                        | Bounds                                                                        |
| ------------------- | ---------------- | -------- | ------------------------------ | ----------------------------------------------------------------------------- |
| `session_id`        | string (UUID)    | yes      |                                | Must belong to the caller.                                                    |
| `question_ids`      | array of strings | yes      |                                | 1 to 30 ids of existing questions. A session must keep at least one question. |
| `expected_revision` | integer          | no       | no check                       | Same as for `update_questions`.                                               |
| `wait_seconds`      | integer          | no       | `AQ_WAIT_SECONDS` (default 45) | 0 to 3600. See [`wait_seconds`](#wait_seconds).                               |

It increments `revision` by one, drops the draft of the removed questions, recomputes the hash, then waits and returns
a [result](#results) like `update_questions`. An unknown id, or an attempt to remove every question, fails.

## Document tools

A document is a markdown text with questions placed in it by markers. The concepts are in
[Documents](../guide/documents.md). Like the session tools, these take the owner from the authenticated request, and
another user's document is reported as unknown. Only `wait_for_changes` waits.

The text holds one line `<!-- question: <id> -->` per question, alone on its line and outside code blocks. **Markers and
questions must match exactly, one to one.** Every write is validated on the resulting state; a violation is refused with
the ids named (`422`) and nothing is stored.

| Tool                                 | Purpose                                                                                                          | Main parameters                                                                                         |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `create_document`                    | Publish a document. Returns at once with `document_id`, `url`, section ids and question ids.                     | `title`; `markdown` **or** `sections` (`{ id?, title?, markdown }`); `split_level`; `questions`         |
| `update_document`                    | Add or replace sections and questions **by id**; remove questions. Refused while the document is closed.         | `document_id`; `title`; `sections`; `questions`; `remove_question_ids`; `after_section_id`; `expected_revision` |
| `remove_sections`                    | Destructive: remove sections and the questions whose markers they hold. Keeps at least one section.              | `document_id`; `section_ids`; `expected_revision`                                                       |
| `wait_for_changes`                   | Return the events since the last call, waiting up to `wait_seconds` (default `AQ_WAIT_SECONDS`). Never waits on a closed document. | `document_id`; `after_seq` (replay without moving the cursor); `wait_seconds`                |
| `get_document`                       | Read the document with each question replaced by its confirmed answer, or as `json`. Consumes no event.          | `document_id`; `format` (`markdown` or `json`); `include_comments`; `include_history`                   |
| `reply_to_comment`                   | Reply in the thread of a comment, optionally resolving it. Writes no event.                                      | `document_id`; `comment_id`; `text`; `resolve`                                                          |
| `close_document`, `reopen_document`  | Reversible closing, when the user asked for it. Idempotent.                                                      | `document_id`                                                                                           |

### `wait_for_changes` result

```json
{
	"status": "changes",
	"document_id": "6f1d3c1e-9d3b-4a53-9c1e-0f4f5f6a7b8c",
	"document_status": "open",
	"revision": 4,
	"url": "http://127.0.0.1:4317/d/6f1d3c1e-9d3b-4a53-9c1e-0f4f5f6a7b8c",
	"events": [
		{ "seq": 7, "type": "answered", "at": "2026-12-04T10:00:00.000Z", "question_id": "storage", "after": { "selected": ["SQLite"] } },
		{ "seq": 9, "type": "mention", "at": "2026-12-04T10:02:00.000Z", "comment": { "id": "...", "section_id": "migration", "quote": "drop the legacy table", "text": "@agent this ignores the audit job.", "thread": [{ "author": "user", "text": "@agent this ignores the audit job." }] } }
	]
}
```

`status` is `changes`, `pending` (nothing new: call again, with a `message`) or `closed` (the user closed the document;
nothing changes until it is reopened). Event types: `answered` (first confirmation), `answer_changed` (with `before` and
`after`), `mention`, `closed`, `reopened`. Each event is returned once: the server keeps a read cursor per document.
Comments that do not mention `@agent` produce no event; read them with `get_document(include_comments: true)`.

When an edit removes options from a question, the selected options that no longer exist are dropped from its confirmed
answer, and the agent is told with an `answer_changed` event.

## Results

The text of the content block is JSON with a `status` field.

### `answered`

```json
{
	"status": "answered",
	"session_id": "6f1d3c1e-9d3b-4a53-9c1e-0f4f5f6a7b8c",
	"answers": [
		{
			"question_id": "db",
			"header": "Database",
			"selected": [{ "id": "pg", "label": "PostgreSQL", "note": "We already run it for billing." }],
			"text": "Maybe DuckDB for analytics later."
		}
	]
}
```

| Field                   | Type             | Notes                                                                                                         |
| ----------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------- |
| `answers[]`             | array            | One entry per question, in question order. A question the user left empty still appears, with `selected: []`. |
| `answers[].question_id` | string           | The question `id`.                                                                                            |
| `answers[].header`      | string           | Omitted when the question has no `header`.                                                                    |
| `answers[].selected[]`  | array of objects | `id` (option id) and `label` (current option label; falls back to the id if the option no longer exists). `note` is omitted when empty. |
| `answers[].text`        | string           | Omitted when empty. For `text` questions: the answer. For `single`/`multi`: the free text of the "Other" field. |

Returning an `answered` result marks the session as delivered (`delivered_at`). From then on, an identical
`ask_user` call (same title and questions) creates a new session instead of returning this one.

### `declined`

```json
{
	"status": "declined",
	"session_id": "6f1d3c1e-9d3b-4a53-9c1e-0f4f5f6a7b8c",
	"reason": "Not now, the scope is not decided."
}
```

`reason` is the text typed by the user; when empty it is `The user chose not to answer.`. A `declined` result also marks the session as delivered.

### `pending`

Same shape as the example under [`ask_user`](#ask_user): `status`, `session_id`, `revision` (the current one, to chain edits), `url` (`{AQ_PUBLIC_URL}/s/<session_id>`)
and a `message` that repeats the instruction to call `get_answers`. Returned when the user has not answered before the
delay, immediately when `wait_seconds` is 0, and also when the server is shutting down.

## Errors

A failed call returns `isError: true` with a plain text message (not JSON) that the agent can read and act on. Only
messages from HTTP-style errors reach the agent; any other failure becomes a generic `Internal server error`.

| Situation                                                  | Tool(s)                                 | Message                                                                                            |
| ---------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Input does not match the schema (missing field, bound exceeded, malformed question, fewer than 2 options, duplicate option ids, invalid UUID) | all | Validation message produced by the MCP SDK; the call is refused before the tool runs.            |
| Duplicate question ids                                     | `ask_user`, `update_questions`          | `Duplicate question ids`                                                                           |
| Unknown `session_id` (or another user's)                   | all                                     | `Unknown session_id: <id>`                                                                         |
| Session already answered or declined                       | `update_questions`, `remove_questions`  | `Session already <answered\|declined>: it cannot be edited. Call get_answers with this session_id.` |
| Session closed between the check and the update            | `update_questions`, `remove_questions`  | `This session is already closed.`                                                                 |
| Stale `expected_revision`                                  | `update_questions`, `remove_questions`  | `The questions changed since revision <n> (now <m>): call get_session, then retry.`                |
| Nothing to update, unknown `after_id` or question id, no question left, more than 30 questions | `update_questions`, `remove_questions` | A 400 message naming the problem (for example `Unknown question ids: <ids>`).        |
| 100 pending sessions already                               | `ask_user`                              | `Too many pending sessions (100): ask the user to answer or decline some of them.`                 |
| Body that is not valid JSON (or empty)                     | all                                     | HTTP `400` with a JSON-RPC error `-32700` (`Parse error: …`) and `id: null`. Not a tool result.    |
| Missing or invalid credentials                             | all                                     | HTTP `401` on `/api/mcp` before any tool runs (server profile). Not a tool result.                     |

The 100-session cap is per user and counts only `pending` sessions.

## Related

- [HTTP API](http-api.md): the routes the UI uses to answer (`POST /api/sessions/:id/answers`).
- [Configuration](configuration.md): `AQ_WAIT_SECONDS`, `AQ_NO_OPEN`, `AQ_PUBLIC_URL`.
- [Rules and limits](../guide/rules-and-limits.md)
