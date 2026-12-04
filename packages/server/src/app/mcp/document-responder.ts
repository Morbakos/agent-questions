import { Inject, Injectable, Logger } from "@nestjs/common";
import type { ConfigType } from "@nestjs/config";
import type { McpContext } from "@nestjs/mcp";
import type { Question } from "@agent-questions/shared";
import { UiHub } from "@app/events/ui-hub.js";
import { openInBrowser } from "@app/mcp/open.js";
import { appConfig } from "@app/config/app.config.js";
import type { Document, DocumentComment, DocumentEvent } from "@app/documents/domain/document.js";
import { labelAnswer } from "@app/documents/domain/render-document.js";
import { DocumentsService } from "@app/documents/documents.service.js";
import type { AuthenticatedRequest } from "@app/mcp/question-responder.js";

/** Tool result carrying `value` as a single JSON text block (what the agent parses). */
export const json = (value: unknown) => ({
	content: [{ type: "text" as const, text: JSON.stringify(value) }],
});

/**
 * What the document tools share: the address of the document, the events the way an agent reads them (option labels
 * next to the ids, the thread of a mention) and the long wait of `wait_for_changes`. Reads no configuration when it is
 * imported, so unlike `DocumentTools` it can be imported statically.
 */
@Injectable()
export class DocumentResponder {
	private readonly logger = new Logger("mcp");

	constructor(
		@Inject(appConfig.KEY) private readonly cfg: ConfigType<typeof appConfig>,
		@Inject(DocumentsService) private readonly documents: DocumentsService,
		@Inject(UiHub) private readonly hub: UiHub,
	) {}

	/**
	 * Shows a new document to its owner: an open tab goes there by itself (`new-session` event), otherwise the server
	 * opens one, unless `noOpen` (the agent then relays the address).
	 */
	announce({ id, ownerId, title }: Pick<Document, "id" | "ownerId" | "title">): void {
		this.hub.announce(ownerId, { id, title, kind: "document" });
		if (!this.cfg.noOpen && !this.hub.hasUi(ownerId)) {
			this.hub.markOpened(ownerId);
			openInBrowser(this.urlOf({ id }));
		}
	}

	/** Address of the document in the UI, given to the agent to share with the user. */
	urlOf({ id }: Pick<Document, "id">): string {
		return `${this.cfg.baseUrl}/d/${id}`;
	}

	/** Result of the tools that create or edit a document: what the agent needs to go on. */
	describe(document: Document, events: readonly DocumentEvent[] = []) {
		const { id, title, status, revision, sections, questions } = document;
		return json({
			document_id: id,
			status,
			title,
			revision,
			url: this.urlOf(document),
			sections: sections.map(({ id: sectionId, title: sectionTitle }) => ({
				id: sectionId,
				title: sectionTitle,
			})),
			question_ids: questions.map((question) => question.id),
			...(events.length > 0 && { events: this.eventsOf(document, events, []) }),
		});
	}

	/** Events as the agent reads them. `comments` are needed only for `mention` events. */
	eventsOf(
		{ questions }: Pick<Document, "questions">,
		events: readonly DocumentEvent[],
		comments: readonly DocumentComment[],
	) {
		const byId = new Map(questions.map((question) => [question.id, question]));
		const labelled = (question: Question | undefined, answer: Parameters<typeof labelAnswer>[1]) =>
			question ? labelAnswer(question, answer) : answer;
		return events.map((event) => {
			const base = { seq: event.seq, type: event.type, at: new Date(event.createdAt).toISOString() };
			if (event.type === "answered") {
				const question = byId.get(event.questionId);
				return {
					...base,
					question_id: event.questionId,
					header: question?.header,
					after: labelled(question, event.after),
				};
			}
			if (event.type === "answer_changed") {
				const question = byId.get(event.questionId);
				return {
					...base,
					question_id: event.questionId,
					header: question?.header,
					before: labelled(question, event.before),
					after: labelled(question, event.after),
				};
			}
			if (event.type === "mention") {
				const comment = comments.find(({ id }) => id === event.commentId);
				const root = comment && (comments.find(({ id }) => id === comment.parentId) ?? comment);
				return {
					...base,
					comment: comment && {
						id: comment.id,
						section_id: comment.sectionId,
						quote: comment.quote,
						text: comment.text,
						thread: comments
							.filter(({ id, parentId }) => id === root?.id || parentId === root?.id)
							.filter(({ createdAt }) => createdAt <= comment.createdAt)
							.map(({ author, text }) => ({ author, text })),
					},
				};
			}
			return base;
		});
	}

	/** Waits for changes with MCP progress notifications (if the client asks for them), then builds the result. */
	async waitAndRespond(
		owner: string,
		documentId: string,
		{ waitSeconds, afterSeq }: { waitSeconds?: number; afterSeq?: number },
		context: McpContext<AuthenticatedRequest>,
	) {
		const notify = (progress: number, message: string) =>
			void context.reportProgress(progress, undefined, message).catch(() => undefined);
		let tick = 0;
		notify(++tick, "Waiting for the user");
		const keepalive = setInterval(() => notify(++tick, "Waiting for the user"), 15_000);
		const ms = Math.min(waitSeconds ?? this.cfg.defaultWaitSeconds, 3600) * 1000;
		this.logger.log(`document ${documentId}: waiting ${ms / 1000}s`);
		try {
			const { document, events } = await this.documents.waitForChanges(owner, documentId, {
				ms,
				signal: context.signal,
				afterSeq,
			});
			const comments = events.some(({ type }) => type === "mention")
				? await this.documents.listComments(owner, documentId)
				: [];
			return json({
				status: events.length > 0 ? "changes" : document.status === "closed" ? "closed" : "pending",
				document_id: document.id,
				document_status: document.status,
				revision: document.revision,
				url: this.urlOf(document),
				events: this.eventsOf(document, events, comments),
				...(events.length === 0 && { message: this.messageFor(document) }),
			});
		} finally {
			clearInterval(keepalive);
		}
	}

	private messageFor({ status }: Document): string {
		if (status === "closed") {
			return "The user closed this document. Nothing more will change unless they reopen it.";
		}
		return this.cfg.defaultWaitSeconds > 0
			? "Nothing new yet. Tell the user the document is waiting at the url. Unless you have other useful work to " +
					"do, call wait_for_changes again straight away and repeat. Do not stop and wait for the user to tell " +
					"you they have answered."
			: "Nothing new yet. Keep working on whatever does not depend on the user's decisions, and call " +
					"wait_for_changes when you need them (set wait_seconds to wait for them).";
	}
}
