import type { Answer, Answers, Question } from "@agent-questions/shared";

export type DocumentStatus = "open" | "closed";

/** A part of the document, cut at a heading. `id` is stable: comments refer to it, a rewrite keeps it. */
export interface DocumentSection {
	id: string;
	title: string;
	/** Markdown, with the `<!-- question: id -->` markers that place the questions. */
	markdown: string;
}

/** A markdown document with questions inside it. Timestamps are milliseconds since the epoch. */
export interface Document {
	id: string;
	ownerId: string;
	title: string;
	sections: DocumentSection[];
	questions: Question[];
	/** The **confirmed** answers. */
	answers: Answers;
	/** The answers being typed, not yet sent to the agent. */
	draft: Answers;
	/** Incremented each time the agent rewrites the text or the questions. */
	revision: number;
	status: DocumentStatus;
	/** The last event `seq` the agent has received: a call without `after_seq` returns only what is newer. */
	agentCursor: number;
	createdAt: number;
	updatedAt: number;
	closedAt: number | null;
}

export type CommentAuthor = "user" | "agent";

/** A comment on a quoted passage (W3C text quote: the quote and a few characters around it), or a reply to one. */
export interface DocumentComment {
	id: string;
	documentId: string;
	sectionId: string;
	quote: string;
	prefix: string;
	suffix: string;
	text: string;
	author: CommentAuthor;
	/** The comment this one replies to; `null` for a root comment. */
	parentId: string | null;
	mentionsAgent: boolean;
	resolved: boolean;
	createdAt: number;
}

/** What can wake the agent, and the permanent history of the answers. */
export type DocumentEventPayload =
	| { type: "answered"; questionId: string; after: Answer }
	| { type: "answer_changed"; questionId: string; before: Answer; after: Answer }
	| { type: "mention"; commentId: string }
	| { type: "closed" }
	| { type: "reopened" };

export type DocumentEventType = DocumentEventPayload["type"];

/** An event as stored: `seq` increases by one per document, from 1. */
export type DocumentEvent = DocumentEventPayload & { documentId: string; seq: number; createdAt: number };

/** Keyset pagination cursor over `(timestamp DESC, id DESC)`, same idea as the session one. */
export interface DocumentCursor {
	at: number;
	id: string;
}
