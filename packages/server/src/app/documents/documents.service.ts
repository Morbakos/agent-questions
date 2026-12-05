import { EventEmitter } from "node:events";
import { type BeforeApplicationShutdown, Inject, Injectable } from "@nestjs/common";
import {
	type Answers,
	MAX_COMMENTS_PER_DOCUMENT,
	MAX_DOCUMENT_QUESTIONS,
	MAX_DOCUMENT_SECTIONS,
	MAX_SECTION_CHARS,
	type Question,
	isAnswered,
	markerIds,
	pruneAnswer,
	sameAnswer,
	splitSections,
	validateAnswers,
	validateDocument,
} from "@agent-questions/shared";
import type {
	Document,
	DocumentComment,
	DocumentCursor,
	DocumentEvent,
	DocumentEventPayload,
	DocumentSection,
	DocumentStatus,
} from "@app/documents/domain/document.js";
import { DocumentRepository } from "@app/documents/persistence/document.repository.js";
import { HttpError } from "@app/http/http-error.js";

/** Open documents per user: bounds the work a client can impose on the server. */
export const MAX_OPEN_PER_OWNER = 100;

/** The token that notifies the agent from a comment. Must stand alone (not inside an e-mail address or a word). */
const MENTION = /(^|[^\w@])@agent\b/i;

/** A section as the agent writes it: the id is optional (derived from the title, or numbered). */
export interface SectionInput {
	id?: string;
	title?: string;
	markdown: string;
}

export interface NewCommentInput {
	sectionId: string;
	quote: string;
	prefix: string;
	suffix: string;
	text: string;
}

const slug = (title: string): string =>
	title
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/[^a-z0-9]+/g, "_")
		.replace(/^_+|_+$/g, "")
		.slice(0, 48);

/** Gives every new section a unique id: its title as a slug, else `section_<n>`; a clash gets a numeric suffix. */
function withIds(inputs: readonly SectionInput[], taken: Set<string>): DocumentSection[] {
	return inputs.map(({ id, title = "", markdown }) => {
		const base = id ?? (slug(title) || `section_${taken.size + 1}`);
		let candidate = base;
		for (let n = 2; id === undefined && taken.has(candidate); n++) {
			candidate = `${base}_${n}`;
		}
		taken.add(candidate);
		return { id: candidate, title, markdown };
	});
}

/**
 * Business rules of documents (validation of the whole document on every write, the two kinds of comment, the
 * confirmed answers and their history, waiting for what changed) on top of a `DocumentRepository`. Every method takes
 * the **owner** first: another user's document is not found (404), never "forbidden".
 */
@Injectable()
export class DocumentsService implements BeforeApplicationShutdown {
	// Wakes the calls waiting for changes. In-memory state of this process only: see CLAUDE.md before splitting the UI
	// API from the MCP handler.
	private readonly wakeups = new EventEmitter();
	private readonly waiters = new Set<() => void>();
	private closing = false;

	constructor(@Inject(DocumentRepository) private readonly repository: DocumentRepository) {
		this.wakeups.setMaxListeners(0);
	}

	/** On shutdown, wakes the waiting calls while the database is still open, like `SessionsService`. */
	beforeApplicationShutdown(): void {
		this.closing = true;
		for (const wake of [...this.waiters]) {
			wake();
		}
	}

	get(owner: string, id: string): Promise<Document | undefined> {
		return this.repository.get(owner, id);
	}

	private async mustGet(owner: string, id: string): Promise<Document> {
		const document = await this.repository.get(owner, id);
		if (!document) {
			throw new HttpError(404, "Document not found");
		}
		return document;
	}

	private async mustBeOpen(owner: string, id: string): Promise<Document> {
		const document = await this.mustGet(owner, id);
		if (document.status !== "open") {
			throw new HttpError(409, "This document is closed. Ask the user to reopen it (or call reopen_document).");
		}
		return document;
	}

	private wake(id: string, events: readonly DocumentEvent[]): void {
		if (events.length > 0) {
			this.wakeups.emit(id);
		}
	}

	/** @throws HttpError 409 when the agent edits from a version that is no longer the current one. */
	private assertRevision({ revision }: Document, expected: number | undefined): void {
		if (expected !== undefined && expected !== revision) {
			throw new HttpError(
				409,
				`The document changed since revision ${expected} (now ${revision}): call get_document, then retry.`,
			);
		}
	}

	/**
	 * Creates a document from sections, or from one markdown text cut on headings (`splitLevel` or the shallowest level
	 * present). Markers and questions must match one to one: nothing is stored otherwise.
	 * @throws HttpError 400 for bad input or limits, 409 at `MAX_OPEN_PER_OWNER`, 422 when markers and questions differ.
	 */
	async create(
		owner: string,
		input: {
			title: string;
			sections?: SectionInput[];
			markdown?: string;
			splitLevel?: number;
			questions?: Question[];
		},
	): Promise<Document> {
		const { title, sections, markdown, splitLevel, questions = [] } = input;
		if ((sections === undefined) === (markdown === undefined)) {
			throw new HttpError(400, "Give either `sections` or `markdown`, not both and not neither.");
		}
		const inputs = sections ?? splitSections(markdown ?? "", splitLevel);
		const built = withIds(inputs, new Set());
		this.validate(built, questions);
		if ((await this.repository.list(owner, "open")).length >= MAX_OPEN_PER_OWNER) {
			throw new HttpError(
				409,
				`Too many open documents (${MAX_OPEN_PER_OWNER}): ask the user to close some of them.`,
			);
		}
		return this.repository.create(owner, { title, sections: built, questions });
	}

	/** Checks limits and the markers/questions invariant on the **resulting** state. */
	private validate(sections: readonly DocumentSection[], questions: readonly Question[]): void {
		if (sections.length === 0 || sections.every((section) => section.markdown.trim() === "")) {
			throw new HttpError(400, "A document needs at least one section with text.");
		}
		if (sections.length > MAX_DOCUMENT_SECTIONS) {
			throw new HttpError(400, `A document holds at most ${MAX_DOCUMENT_SECTIONS} sections.`);
		}
		if (questions.length > MAX_DOCUMENT_QUESTIONS) {
			throw new HttpError(400, `A document holds at most ${MAX_DOCUMENT_QUESTIONS} questions.`);
		}
		const ids = sections.map((section) => section.id);
		if (new Set(ids).size !== ids.length) {
			throw new HttpError(400, "Duplicate section ids.");
		}
		const tooLong = sections.filter((section) => section.markdown.length > MAX_SECTION_CHARS);
		if (tooLong.length > 0) {
			throw new HttpError(
				400,
				`A section holds at most ${MAX_SECTION_CHARS} characters: ${tooLong.map((section) => section.id).join(", ")}.`,
			);
		}
		const errors = validateDocument(
			sections,
			questions.map((question) => question.id),
		);
		if (errors.length > 0) {
			throw new HttpError(422, "The markers in the text do not match the questions", errors);
		}
	}

	/**
	 * Adds or replaces sections and/or questions **by id**, removes the questions named in `removeQuestionIds`, and
	 * validates the final state: adding a question means writing its marker in the same call, removing one means removing
	 * its marker. A section whose id exists is replaced in place; a new one goes after `afterSectionId`, or at the end.
	 * Answers of changed questions are pruned to the options that remain, and that is recorded as an `answer_changed`.
	 * @throws HttpError 404, 409 (closed, or `expectedRevision` stale), 400 (nothing to change, unknown id, limits),
	 * 422 (markers and questions differ).
	 */
	async update(
		owner: string,
		id: string,
		input: {
			title?: string;
			sections?: SectionInput[];
			questions?: Question[];
			removeQuestionIds?: string[];
			afterSectionId?: string;
			expectedRevision?: number;
		},
	): Promise<{ document: Document; events: DocumentEvent[] }> {
		const { title, sections = [], questions = [], removeQuestionIds = [], afterSectionId } = input;
		if (title === undefined && sections.length + questions.length + removeQuestionIds.length === 0) {
			throw new HttpError(400, "Nothing to update: give a title, sections, questions or question ids to remove.");
		}
		const current = await this.mustBeOpen(owner, id);
		this.assertRevision(current, input.expectedRevision);

		const known = new Set(current.sections.map((section) => section.id));
		const incoming = withIds(sections, new Set(known));
		const merged = current.sections.map((existing) => incoming.find((s) => s.id === existing.id) ?? existing);
		// An input without an id never matches an existing section: it is new, with the id derived above.
		const added = incoming.filter((section) => !known.has(section.id));
		let index = merged.length;
		if (afterSectionId !== undefined) {
			const position = merged.findIndex((section) => section.id === afterSectionId);
			if (position < 0) {
				throw new HttpError(400, `Unknown section id for after_section_id: ${afterSectionId}`);
			}
			index = position + 1;
		}
		merged.splice(index, 0, ...added);

		const knownQuestions = new Set(current.questions.map((question) => question.id));
		const unknown = removeQuestionIds.filter((questionId) => !knownQuestions.has(questionId));
		if (unknown.length > 0) {
			throw new HttpError(400, `Unknown question ids: ${unknown.join(", ")}`);
		}
		const removed = new Set(removeQuestionIds);
		const replaced = current.questions
			.filter((question) => !removed.has(question.id))
			.map((existing) => questions.find((candidate) => candidate.id === existing.id) ?? existing);
		const addedQuestions = questions.filter((question) => !knownQuestions.has(question.id));
		return this.replace(owner, current, title ?? current.title, merged, [...replaced, ...addedQuestions]);
	}

	/**
	 * Removes sections and the questions whose markers they hold (destructive: the confirmed answers stay in the event
	 * history). Refuses to empty the document.
	 * @throws HttpError 404, 409, 400 (unknown section id, or it would leave no section).
	 */
	async removeSections(
		owner: string,
		id: string,
		{ ids, expectedRevision }: { ids: string[]; expectedRevision?: number },
	): Promise<{ document: Document; events: DocumentEvent[] }> {
		const current = await this.mustBeOpen(owner, id);
		this.assertRevision(current, expectedRevision);
		const known = new Set(current.sections.map((section) => section.id));
		const unknown = ids.filter((sectionId) => !known.has(sectionId));
		if (unknown.length > 0) {
			throw new HttpError(400, `Unknown section ids: ${unknown.join(", ")}`);
		}
		const gone = new Set(ids);
		const kept = current.sections.filter((section) => !gone.has(section.id));
		if (kept.length === 0) {
			throw new HttpError(400, "A document needs at least one section.");
		}
		const goneQuestions = new Set(
			current.sections.filter((section) => gone.has(section.id)).flatMap(({ markdown }) => markerIds(markdown)),
		);
		return this.replace(
			owner,
			current,
			current.title,
			kept,
			current.questions.filter((question) => !goneQuestions.has(question.id)),
		);
	}

	/** Validates and stores the new content, pruning answers and draft to what remains, and returns the new state. */
	private async replace(
		owner: string,
		current: Document,
		title: string,
		sections: DocumentSection[],
		questions: Question[],
	): Promise<{ document: Document; events: DocumentEvent[] }> {
		this.validate(sections, questions);
		const answers: Answers = {};
		const draft: Answers = {};
		const events: DocumentEventPayload[] = [];
		for (const question of questions) {
			const confirmed = current.answers[question.id];
			if (confirmed) {
				const pruned = pruneAnswer(question, confirmed);
				answers[question.id] = pruned;
				if (!sameAnswer(confirmed, pruned)) {
					events.push({ type: "answer_changed", questionId: question.id, before: confirmed, after: pruned });
				}
			}
			const pending = current.draft[question.id];
			if (pending) {
				draft[question.id] = pruneAnswer(question, pending);
			}
		}
		const stored = await this.repository.replaceContent(owner, current.id, {
			title,
			sections,
			questions,
			answers,
			draft,
			events,
		});
		this.wake(current.id, stored);
		return { document: await this.mustGet(owner, current.id), events: stored };
	}

	/** Reads a document of any user, for an administrator's supervision (read-only routes only). */
	getAny(id: string): Promise<Document | undefined> {
		return this.repository.findAnyById(id);
	}

	/** All documents, most recent first; `before` identifies (creation, id) the last previous entry. */
	async listAll(limit: number, before?: DocumentCursor): Promise<{ items: Document[]; hasMore: boolean }> {
		const rows = await this.repository.listAll(limit + 1, before);
		return { items: rows.slice(0, limit), hasMore: rows.length > limit };
	}

	list(owner: string, status: DocumentStatus): Promise<Document[]> {
		return this.repository.list(owner, status);
	}

	/**
	 * Stores the unsent form state, silently: no event, so the agent is not woken by work in progress.
	 * @throws HttpError 404, 409 if closed.
	 */
	async saveDraft(owner: string, id: string, draft: Answers): Promise<void> {
		await this.mustBeOpen(owner, id);
		await this.repository.saveDraft(owner, id, draft);
	}

	/**
	 * Confirms every question whose draft is answered and differs from its confirmed answer, in one step: `answered` the
	 * first time, `answer_changed` (with the previous value) afterwards. A draft that is not answered (a cleared field)
	 * stays a draft. Nothing to confirm is not an error.
	 * @throws HttpError 404, 409 if closed, 422 if a changed answer is not valid for its question.
	 */
	async send(owner: string, id: string): Promise<{ document: Document; events: DocumentEvent[] }> {
		const current = await this.mustBeOpen(owner, id);
		const changed = current.questions.filter((question) => {
			const next = current.draft[question.id];
			return next && isAnswered(question, next) && !sameAnswer(next, current.answers[question.id]);
		});
		if (changed.length === 0) {
			return { document: current, events: [] };
		}
		const given = Object.fromEntries(changed.map((question) => [question.id, current.draft[question.id]!]));
		const errors = validateAnswers(changed, given);
		if (errors.length > 0) {
			throw new HttpError(422, "Invalid answers", errors);
		}
		const answers: Answers = { ...current.answers, ...given };
		const draft: Answers = Object.fromEntries(Object.entries(current.draft).filter(([key]) => !(key in given)));
		const events = changed.map((question): DocumentEventPayload => {
			const before = current.answers[question.id];
			const after = given[question.id]!;
			return before
				? { type: "answer_changed", questionId: question.id, before, after }
				: { type: "answered", questionId: question.id, after };
		});
		const stored = await this.repository.commitAnswers(owner, id, { answers, draft, events });
		this.wake(id, stored);
		return { document: await this.mustGet(owner, id), events: stored };
	}

	/** Closes the document (reversible). Closing a closed document changes nothing. */
	async close(owner: string, id: string): Promise<Document> {
		return this.setStatus(owner, id, "closed", { type: "closed" });
	}

	/** Reopens a closed document. Reopening an open one changes nothing. */
	async reopen(owner: string, id: string): Promise<Document> {
		return this.setStatus(owner, id, "open", { type: "reopened" });
	}

	private async setStatus(
		owner: string,
		id: string,
		status: DocumentStatus,
		event: Extract<DocumentEventPayload, { type: "closed" | "reopened" }>,
	): Promise<Document> {
		const current = await this.mustGet(owner, id);
		if (current.status !== status) {
			const stored = await this.repository.setStatus(owner, id, status, event);
			this.wake(id, stored ? [stored] : []);
		}
		return this.mustGet(owner, id);
	}

	listComments(owner: string, id: string): Promise<DocumentComment[]> {
		return this.repository.listComments(owner, id);
	}

	/**
	 * A comment of the user on a quoted passage. If its text mentions `@agent`, the `mention` event wakes the agent;
	 * otherwise the comment is only stored.
	 * @throws HttpError 404, 409 if closed or at `MAX_COMMENTS_PER_DOCUMENT`, 400 for an unknown section or empty text.
	 */
	async addComment(owner: string, id: string, input: NewCommentInput): Promise<DocumentComment> {
		const current = await this.mustBeOpen(owner, id);
		if (!current.sections.some((section) => section.id === input.sectionId)) {
			throw new HttpError(400, `Unknown section id: ${input.sectionId}`);
		}
		if (input.text.trim() === "" || input.quote === "") {
			throw new HttpError(400, "A comment needs a quote and a text.");
		}
		await this.assertRoom(owner, id);
		const added = await this.repository.addComment(owner, id, {
			...input,
			author: "user",
			parentId: null,
			mentionsAgent: MENTION.test(input.text),
		});
		if (!added) {
			throw new HttpError(404, "Document not found");
		}
		this.wake(id, added.event ? [added.event] : []);
		return added.comment;
	}

	/**
	 * The agent's reply in the thread of a comment (a reply to a reply goes to the same thread), optionally resolving it.
	 * Never wakes anyone: the user reads replies in the UI.
	 * @throws HttpError 404 (document or comment), 409 if closed or at the comment limit.
	 */
	async reply(
		owner: string,
		id: string,
		{ commentId, text, resolve }: { commentId: string; text: string; resolve?: boolean },
	): Promise<DocumentComment> {
		await this.mustBeOpen(owner, id);
		const comments = await this.repository.listComments(owner, id);
		const target = comments.find((comment) => comment.id === commentId);
		const root = target && (comments.find((comment) => comment.id === target.parentId) ?? target);
		if (!root) {
			throw new HttpError(404, `Unknown comment_id: ${commentId}`);
		}
		if (comments.length >= MAX_COMMENTS_PER_DOCUMENT) {
			throw new HttpError(409, `A document holds at most ${MAX_COMMENTS_PER_DOCUMENT} comments.`);
		}
		const added = await this.repository.addComment(owner, id, {
			sectionId: root.sectionId,
			quote: root.quote,
			prefix: root.prefix,
			suffix: root.suffix,
			text,
			author: "agent",
			parentId: root.id,
			mentionsAgent: false,
		});
		if (!added) {
			throw new HttpError(404, "Document not found");
		}
		if (resolve) {
			await this.repository.setResolved(owner, id, root.id, true);
		}
		return added.comment;
	}

	/** Resolves or reopens a thread (UI). @throws HttpError 404, 409 if closed. */
	async setResolved(owner: string, id: string, commentId: string, resolved: boolean): Promise<void> {
		await this.mustBeOpen(owner, id);
		const comments = await this.repository.listComments(owner, id);
		if (!comments.some((comment) => comment.id === commentId)) {
			throw new HttpError(404, `Unknown comment_id: ${commentId}`);
		}
		await this.repository.setResolved(owner, id, commentId, resolved);
	}

	private async assertRoom(owner: string, id: string): Promise<void> {
		if ((await this.repository.listComments(owner, id)).length >= MAX_COMMENTS_PER_DOCUMENT) {
			throw new HttpError(409, `A document holds at most ${MAX_COMMENTS_PER_DOCUMENT} comments.`);
		}
	}

	/** The events the agent has not received yet (or after `afterSeq`), oldest first, without moving the cursor. */
	async history(owner: string, id: string, afterSeq = 0): Promise<DocumentEvent[]> {
		await this.mustGet(owner, id);
		return this.repository.listEvents(owner, id, afterSeq);
	}

	/**
	 * Returns what changed since the agent last asked, waiting up to `ms` for something to happen. Without `afterSeq`
	 * the agent's cursor is the starting point and moves forward over what is returned; with it, events are replayed
	 * from there and the cursor is left alone. A closed document never waits (nothing can happen until it is reopened).
	 * Always resolves, with no events after a timeout, an abort or a shutdown.
	 * @throws HttpError 404 if unknown to this owner.
	 */
	async waitForChanges(
		owner: string,
		id: string,
		{ ms, signal, afterSeq }: { ms: number; signal?: AbortSignal; afterSeq?: number },
	): Promise<{ document: Document; events: DocumentEvent[] }> {
		const first = await this.mustGet(owner, id);
		const from = afterSeq ?? first.agentCursor;
		// Registered **before** reading, so a write between the read and the sleep is not missed.
		let woken = false;
		let wake: () => void = () => undefined;
		const onWake = () => {
			woken = true;
			wake();
		};
		this.wakeups.on(id, onWake);
		this.waiters.add(onWake);
		try {
			let events = await this.repository.listEvents(owner, id, from);
			const mayWait = first.status === "open" && ms > 0 && !signal?.aborted && !this.closing;
			if (events.length === 0 && mayWait && !woken) {
				await new Promise<void>((resolve) => {
					const timer = setTimeout(resolve, ms);
					wake = () => {
						clearTimeout(timer);
						resolve();
					};
					signal?.addEventListener("abort", wake, { once: true });
				});
				events = await this.repository.listEvents(owner, id, from);
			}
			const last = events.at(-1);
			if (afterSeq === undefined && last) {
				await this.repository.advanceAgentCursor(owner, id, last.seq);
			}
			return { document: await this.mustGet(owner, id), events };
		} finally {
			this.wakeups.off(id, onWake);
			this.waiters.delete(onWake);
		}
	}
}
