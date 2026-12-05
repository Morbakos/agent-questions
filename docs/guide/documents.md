# Documents with questions inside

A **document** is a markdown text the agent shares with you, with its questions placed **where they belong in the text**.
Use it after the agent has done its research and has a plan or an analysis to discuss: the context and the decisions live
in one place, so the same question is not asked twice with contradictory answers. For a few standalone questions, a
[session](concepts.md) (`ask_user`) is still the right tool.

## The flow

1. The agent calls `create_document` with a title, the markdown (cut into sections on its headings), and the questions.
   Each question is placed in the text by a line `<!-- question: <id> -->`.
2. The page `/d/<document_id>` opens (or the agent gives you the address, depending on `AQ_NO_OPEN`).
3. You read, answer the questions where they appear, and comment on passages.
4. You press **Send to agent**: every answer that is complete and different from the last confirmed one is sent at once.
5. The agent listens with `wait_for_changes`, and can rewrite sections with `update_document`. Within a few seconds the page
   offers a **Reload** button for the new version. It is never swapped under your eyes; your typed answers are kept.

## Answering

- What you type is saved as a **draft** and **never reaches the agent by itself**. A "Not sent to the agent yet" mark
  stays under the question until you press **Send to agent**.
- You can **change an answer later**: edit it and send again. The agent is told which question changed, with the value
  **before and after**, not only the new value.
- Every confirmed value is kept in a permanent history; the agent can read it with `get_document(include_history)`.

## Finding your way

The side column has three tabs. **Questions** lists every question of the document, in reading order, with where it
stands (to answer, not sent yet, answered). A question the agent added while you were reading is marked **New**, in the
list and in the text, until you open it from the list or answer it. **Comments** holds the threads (resolved ones can be
reopened while the document is open). **Outline** is the plan of the document, built from its headings. Click an entry
to jump to it.

The browser tab carries the title of the document, so several documents open in different tabs stay easy to tell
apart. If the agent renames the document, the tab follows.

## Commenting

Highlight a passage of the text as you read: a small comment button (a speech bubble) appears next to it, and the comment box opens only
when you press it. Highlighting without commenting leaves nothing behind. The comment is attached to the passage you quoted, and follows it if the
agent rewrites the text around it. If the passage itself disappears, the comment stays in the side panel marked
**Outdated**, never deleted.

- A comment that **mentions `@agent`** wakes the agent immediately, with the quote and the thread.
- A comment **without** `@agent` is only stored. The agent sees it when you tell it (it reads the document with
  comments). This is how you leave notes for yourself without interrupting the agent.
- The agent answers in the thread with `reply_to_comment`; **Resolve** hides the highlight and dims the thread.
- A selection cannot cross a question: select text inside one block.

## Closing and reusing the text

- **Close document** pauses everything (answers, comments, agent edits are refused) and tells the agent. It is
  reversible: **Reopen** brings it back.
- **Copy markdown** and **Download** give the document with each question replaced by its answer. Agent Questions never
  uploads it anywhere: paste it into Confluence, a ticket or a file yourself, or ask your agent to do it with the tool it
  already has (`get_document` returns the same text).

## Rules the agent must follow

- Markers and questions must match exactly, one to one. Otherwise the write is refused and nothing is stored; the error
  names the ids.
- Adding or removing a question means editing its marker in the same call (`update_document`, `remove_question_ids`).
- Sections are cut at the shallowest heading level present (or at `split_level`). A heading inside a code block does not
  cut, and a marker inside a code block is ignored.
- Limits: 100 sections, 100 000 characters per section, 100 questions and 500 comments per document, 100 open documents
  per user.

See [MCP tools](../reference/mcp-tools.md#document-tools) for the parameters, and
[HTTP API](../reference/http-api.md#documents) for the routes of the page.
