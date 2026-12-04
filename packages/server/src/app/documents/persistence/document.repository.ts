import type { Answers, Question } from "@agent-questions/shared";
import type {
	CommentAuthor,
	Document,
	DocumentComment,
	DocumentCursor,
	DocumentEvent,
	DocumentEventPayload,
	DocumentSection,
	DocumentStatus,
} from "@app/documents/domain/document.js";

/** Content of a document to create. */
export interface NewDocument {
	title: string;
	sections: DocumentSection[];
	questions: Question[];
}

/** New content of a document after the agent rewrote it; the service has already validated it as a whole. */
export interface DocumentContent extends NewDocument {
	/** Answers and draft are passed again because the service drops those of removed questions. */
	answers: Answers;
	draft: Answers;
	/** Events caused by the rewrite (an answer pruned because its option disappeared), appended in the same transaction. */
	events?: DocumentEventPayload[];
}

export interface NewComment {
	sectionId: string;
	quote: string;
	prefix: string;
	suffix: string;
	text: string;
	author: CommentAuthor;
	parentId: string | null;
	mentionsAgent: boolean;
}

/**
 * Persistence of documents, with no business rule (validation, who may do what, waiting: see `DocumentsService`).
 *
 * **Every method is filtered by owner**, like `SessionRepository`: another user's document is simply not found. The
 * methods that write an event do it **in the same transaction** as the change that caused it, and give the event its
 * `seq`. Abstract class: also the Nest injection token.
 */
export abstract class DocumentRepository {
	abstract create(owner: string, input: NewDocument): Promise<Document>;
	abstract get(owner: string, id: string): Promise<Document | undefined>;
	/** The owner's documents with this status, most recently updated first. */
	abstract list(owner: string, status: DocumentStatus): Promise<Document[]>;
	/**
	 * Replaces title, sections, questions, answers and draft, increments the revision and appends the `events`, in one
	 * transaction. Returns the events with their `seq`.
	 */
	abstract replaceContent(owner: string, id: string, input: DocumentContent): Promise<DocumentEvent[]>;
	abstract saveDraft(owner: string, id: string, draft: Answers): Promise<void>;
	/**
	 * Stores the confirmed `answers` and the remaining `draft`, and appends `events`, in one transaction. Returns the
	 * events with their `seq`.
	 */
	abstract commitAnswers(
		owner: string,
		id: string,
		input: { answers: Answers; draft: Answers; events: DocumentEventPayload[] },
	): Promise<DocumentEvent[]>;
	/** Sets the status (and `closedAt`: `at` when closing, `null` when reopening) and appends its event. */
	abstract setStatus(
		owner: string,
		id: string,
		status: DocumentStatus,
		event: Extract<DocumentEventPayload, { type: "closed" | "reopened" }>,
	): Promise<DocumentEvent | undefined>;

	/** Comments of a document, oldest first. */
	abstract listComments(owner: string, documentId: string): Promise<DocumentComment[]>;
	/** Adds a comment; with `mention`, the matching event is appended in the same transaction. `undefined`: no such document. */
	abstract addComment(
		owner: string,
		documentId: string,
		input: NewComment,
	): Promise<{ comment: DocumentComment; event: DocumentEvent | null } | undefined>;
	abstract setResolved(owner: string, documentId: string, commentId: string, resolved: boolean): Promise<void>;

	/** Events with `seq` greater than `afterSeq`, oldest first. */
	abstract listEvents(owner: string, documentId: string, afterSeq: number, limit?: number): Promise<DocumentEvent[]>;
	/** Moves the agent's cursor forward (never back): a late call with an older `seq` changes nothing. */
	abstract advanceAgentCursor(owner: string, id: string, seq: number): Promise<void>;

	/**
	 * **The only methods without an owner filter**, reserved for admin supervision (read-only: no write method exists
	 * without an owner).
	 */
	abstract findAnyById(id: string): Promise<Document | undefined>;
	/** All documents of all users, most recent first (`createdAt` then `id` descending), after the `before` cursor. */
	abstract listAll(limit: number, before?: DocumentCursor): Promise<Document[]>;
	/** Assigns the documents of `from` to `to` (taking over pre-accounts documents). Returns their number. */
	abstract reassignOwner(from: string, to: string): Promise<number>;
}
