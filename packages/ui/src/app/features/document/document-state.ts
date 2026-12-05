import { DestroyRef, Injectable, computed, effect, inject, signal } from "@angular/core";
import {
	type Answer,
	type Answers,
	type CommentInput,
	type DocumentView,
	type Question,
	emptyAnswer,
	isAnswered,
	pruneAnswer,
	sameAnswer,
} from "@agent-questions/shared";
import { ApiService } from "../../core/api";
import { errorMessage } from "../../core/errors";
import { LiveService } from "../../core/live";
import { DRAFT_DELAY_MS, POLL_MS } from "../session/session-state";
import { Title } from "@angular/platform-browser";

export type DocumentViewState = "loading" | "missing" | "ready";

/**
 * State of a document page: loading, the answers being typed (autosaved as a silent draft), the single "Send to agent",
 * comments, closing, and the refresh when the agent rewrites the document. Provided by the page (one instance per page).
 */
@Injectable()
export class DocumentState {
	private readonly api = inject(ApiService);
	private readonly destroyRef = inject(DestroyRef);
	private readonly live = inject(LiveService);

	private id = "";
	private saveTimer?: ReturnType<typeof setTimeout>;
	/** Input not yet saved in the draft. */
	private dirty = false;
	private polling = false;

	readonly state = signal<DocumentViewState>("loading");
	/** The document as last loaded; the polling replaces it when the agent or the server changed something. */
	readonly doc = signal<DocumentView | null>(null);
	/** Form state, keyed by question id: one entry per question, starting from the draft, else the confirmed answer. */
	readonly answers = signal<Answers>({});
	readonly savedAt = signal<Date | null>(null);
	readonly draftFailed = signal(false);
	readonly sending = signal(false);
	/** User-facing message of the last failed action; reset by the next attempt. */
	readonly error = signal<string | null>(null);
	/**
	 * A newer version of the text, published by the agent while the page was open. It is offered, not applied: swapping
	 * the text under the reader would move what they are looking at (and the comment they may be writing).
	 */
	readonly available = signal<DocumentView | null>(null);
	/** Questions the agent added while the page was open, until the user opens or answers them. */
	readonly fresh = signal<ReadonlySet<string>>(new Set());
	readonly closed = computed(() => this.doc()?.status === "closed");

	private readonly titleService = inject(Title);

	/** Questions whose typed answer is complete and differs from the confirmed one: what "Send to agent" will confirm. */
	readonly unsent = computed(() => {
		const doc = this.doc();
		return doc
			? doc.questions.filter((q) => {
					const typed = this.answers()[q.id];
					return typed && isAnswered(q, typed) && !sameAnswer(typed, doc.answers[q.id]);
				})
			: [];
	});

	constructor() {
		// While the user may be typing, a new session announced by the agent is offered rather than opened.
		effect(() => this.live.editing.set(this.state() === "ready" && !this.closed()));
		this.destroyRef.onDestroy(() => {
			this.live.editing.set(false);
			clearTimeout(this.saveTimer);
			if (this.dirty) {
				void this.saveDraft();
			}
		});

		effect(() => {
			switch (this.state()) {
				case "loading":
					this.titleService.setTitle("Loading…");
					break;
				case "missing":
					this.titleService.setTitle("Document not found");
					break;
				case "ready":
					this.titleService.setTitle(this.doc()?.title ?? "Document");
					break;
				default:
					this.titleService.setTitle("Document");
					break;
			}
		});
	}

	async init(id: string): Promise<void> {
		this.id = id;
		let destroyed = false;
		this.destroyRef.onDestroy(() => (destroyed = true));
		try {
			const doc = await this.api.getDocument(id);
			this.doc.set(doc);
			this.answers.set(this.initial(doc, {}));
			this.state.set("ready");
		} catch {
			this.state.set("missing");
			return;
		}
		if (destroyed) {
			return;
		}
		const timer = setInterval(() => void this.refresh(), POLL_MS);
		this.destroyRef.onDestroy(() => clearInterval(timer));
	}

	/** Answer to start from for each question: what the user typed, else the draft, else the confirmed answer. */
	private initial(doc: DocumentView, local: Answers): Answers {
		return Object.fromEntries(
			doc.questions.map((q) => {
				const start = local[q.id] ?? doc.draft[q.id] ?? doc.answers[q.id] ?? emptyAnswer();
				return [q.id, pruneAnswer(q, start)];
			}),
		);
	}

	/** Picks up what changed on the server (agent rewrite, new comment reply, closing from elsewhere). */
	async refresh(): Promise<void> {
		if (this.state() !== "ready" || this.sending() || this.polling || document.visibilityState === "hidden") {
			return;
		}
		this.polling = true;
		try {
			await this.reload();
		} catch {
			/* non-blocking: next attempt on the next tick */
		} finally {
			this.polling = false;
		}
	}

	private async reload(): Promise<void> {
		const current = this.doc();
		const next = await this.api.getDocument(this.id);
		// The draft is the user's own: comparing without it keeps our own autosave from looking like a change.
		const key = (d: DocumentView) => JSON.stringify({ ...d, draft: null, updatedAt: null });
		if (current && key(current) === key(next)) {
			return;
		}
		if (current && next.revision !== current.revision) {
			// Everything but the text follows (answers, comments, closing); the text waits for the user's go-ahead.
			const { sections, questions, revision } = current;
			const merged = { ...next, sections, questions, revision };
			const unchanged = this.available()?.revision === next.revision && key(merged) === key(current);
			this.available.set(next);
			if (!unchanged) {
				this.doc.set(merged);
			}
			return;
		}
		this.available.set(null);
		this.doc.set(next);
		this.answers.update((local) => this.initial(next, local));
	}

	/** Shows the version the agent published, flagging the questions it added. */
	applyAvailable(): void {
		const next = this.available();
		const current = this.doc();
		if (!next) {
			return;
		}
		if (current) {
			const known = new Set(current.questions.map(({ id }) => id));
			const added = next.questions.map(({ id }) => id).filter((id) => !known.has(id));
			if (added.length > 0) {
				this.fresh.update((ids) => new Set([...ids, ...added]));
			}
		}
		this.available.set(null);
		this.doc.set(next);
		this.answers.update((local) => this.initial(next, local));
	}

	answerFor(q: Question): Answer {
		return this.answers()[q.id] ?? emptyAnswer();
	}

	/** The user has seen this question: it is no longer flagged as new. */
	seen(questionId: string): void {
		if (this.fresh().has(questionId)) {
			this.fresh.update((ids) => new Set([...ids].filter((id) => id !== questionId)));
		}
	}

	onAnswer(questionId: string, answer: Answer): void {
		this.seen(questionId);
		this.answers.update((cur) => ({ ...cur, [questionId]: answer }));
		this.dirty = true;
		clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(() => void this.saveDraft(), DRAFT_DELAY_MS);
	}

	private async saveDraft(): Promise<void> {
		this.dirty = false;
		try {
			await this.api.saveDocumentDraft(this.id, this.answers());
			this.savedAt.set(new Date());
			this.draftFailed.set(false);
		} catch {
			this.savedAt.set(null);
			this.draftFailed.set(true);
		}
	}

	/** Confirms the typed answers: the agent receives them as one batch. Returns how many were sent, or null on failure. */
	async send(): Promise<number | null> {
		clearTimeout(this.saveTimer);
		this.sending.set(true);
		this.error.set(null);
		try {
			// The server confirms the stored draft: make sure it holds what is on screen.
			await this.api.saveDocumentDraft(this.id, this.answers());
			this.dirty = false;
			const { sent } = await this.api.sendDocument(this.id);
			await this.reload();
			return sent;
		} catch (err) {
			this.error.set(errorMessage(err, "Sending failed."));
			return null;
		} finally {
			this.sending.set(false);
		}
	}

	async addComment(comment: CommentInput): Promise<boolean> {
		this.error.set(null);
		try {
			await this.api.addComment(this.id, comment);
			await this.reload();
			return true;
		} catch (err) {
			this.error.set(errorMessage(err, "The comment could not be added."));
			return false;
		}
	}

	async setResolved(commentId: string, resolved: boolean): Promise<void> {
		try {
			await this.api.setCommentResolved(this.id, commentId, resolved);
			await this.reload();
		} catch (err) {
			this.error.set(errorMessage(err, "The comment could not be updated."));
		}
	}

	async setClosed(closed: boolean): Promise<void> {
		this.error.set(null);
		try {
			await (closed ? this.api.closeDocument(this.id) : this.api.reopenDocument(this.id));
			await this.reload();
		} catch (err) {
			this.error.set(errorMessage(err, closed ? "Closing failed." : "Reopening failed."));
		}
	}

	exportMarkdown(): Promise<string> {
		return this.api.exportDocument(this.id);
	}
}
