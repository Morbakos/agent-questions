import { Inject, Injectable, Logger } from "@nestjs/common";
import { type McpContext, Tool } from "@nestjs/mcp";
import { z } from "zod";
import {
	MAX_DOCUMENT_QUESTIONS,
	MAX_DOCUMENT_SECTIONS,
	MAX_SECTION_CHARS,
	type Question,
	QuestionSchema,
} from "@agent-questions/shared";
import { getRuntimeConfig } from "@app/config/runtime-config.js";
import { type SectionInput, DocumentsService } from "@app/documents/documents.service.js";
import { renderDocument, labelAnswer } from "@app/documents/domain/render-document.js";
import { DocumentResponder, json } from "@app/mcp/document-responder.js";
import { type AuthenticatedRequest, QuestionResponder } from "@app/mcp/question-responder.js";
import { documentWaitingAdvice, waitSecondsField } from "@app/mcp/tool-descriptions.js";
import { HttpError } from "@app/http/http-error.js";

/**
 * Configuration read **when the `@Tool` decorators are evaluated** (default `wait_seconds` in the descriptions): this
 * file is imported dynamically by `QuestionsMcpModule.register`, like `question-tools.ts`. Descriptions are read by
 * models: changing them changes agent behavior (see CLAUDE.md).
 */
const descriptionConfig = getRuntimeConfig();

const SectionInputSchema = z.object({
	id: z
		.string()
		.regex(/^[a-z0-9_-]{1,64}$/, "lowercase letters, digits, _ and - expected")
		.optional()
		.describe("Stable id of the section; derived from the title if omitted. Comments are attached to it"),
	title: z.string().max(200).optional(),
	markdown: z.string().max(MAX_SECTION_CHARS),
});

const documentIdField = z.uuid().describe("Document returned by create_document");

const expectedRevisionField = z
	.number()
	.int()
	.min(0)
	.optional()
	.describe("Revision you based this edit on (from get_document or the previous edit); refused if it is stale");

const MARKER_RULE =
	"Place each question in the text with a line `<!-- question: <id> -->` (alone on its line, outside code blocks): " +
	"the markers and the questions must match exactly, one to one (every marker has a question, every question has " +
	"one marker), otherwise nothing is saved and the error lists the ids.";

/**
 * The document tools (`create_document`, `update_document`, `remove_sections`, `wait_for_changes`, `get_document`,
 * `reply_to_comment`, `close_document`, `reopen_document`). The owner is the user that authentication established on
 * the `/mcp` request, never a tool argument.
 */
@Injectable()
export class DocumentTools {
	private readonly logger = new Logger("mcp");

	constructor(
		@Inject(DocumentsService) private readonly documents: DocumentsService,
		@Inject(DocumentResponder) private readonly responder: DocumentResponder,
		@Inject(QuestionResponder) private readonly questionResponder: QuestionResponder,
	) {}

	private owner(context: McpContext<AuthenticatedRequest>): string {
		return this.questionResponder.owner(context);
	}

	@Tool({
		name: "create_document",
		title: "Share a document with questions inside it",
		description:
			"Publish a markdown document to the user, with the questions you need answered placed inside the text where " +
			"they belong, so context and decisions live in one place. Use it after your research, when you have a plan " +
			"or analysis to discuss and several decisions to take; use ask_user for a few standalone questions. It is " +
			"NOT for asking the user to approve your plan: ask only what would change it. " +
			"Give either `markdown` (cut into sections on headings: at the shallowest heading level present, or at " +
			"split_level) or `sections` (each with an optional id and title). " +
			MARKER_RULE +
			" The user answers in the page, may comment on any passage (a comment reaches you only if it mentions " +
			"@agent) and changes answers later: you are told what changed, with the value before and after. The call " +
			"returns at once with the document_id and the address to give the user. " +
			documentWaitingAdvice(descriptionConfig),
		annotations: { idempotentHint: false, destructiveHint: false, openWorldHint: false },
		inputSchema: z.object({
			title: z.string().min(1).max(120).describe("Short title of the document"),
			markdown: z.string().optional().describe("The whole document; use this OR sections"),
			split_level: z
				.number()
				.int()
				.min(1)
				.max(6)
				.optional()
				.describe("Heading level (1-6) that starts a new section; default: the shallowest level present"),
			sections: z.array(SectionInputSchema).min(1).max(MAX_DOCUMENT_SECTIONS).optional(),
			questions: z
				.array(QuestionSchema)
				.max(MAX_DOCUMENT_QUESTIONS)
				.optional()
				.describe("The questions, defined here and placed in the text by their markers"),
		}),
	})
	async createDocument(
		{
			title,
			markdown,
			split_level,
			sections,
			questions,
		}: {
			title: string;
			markdown?: string;
			split_level?: number;
			sections?: SectionInput[];
			questions?: Question[];
		},
		context: McpContext<AuthenticatedRequest>,
	) {
		const owner = this.owner(context);
		const document = await this.documents.create(owner, {
			title,
			markdown,
			splitLevel: split_level,
			sections,
			questions,
		});
		this.logger.log(`document ${document.id}: created`);
		this.responder.announce(document);
		return this.responder.describe(document);
	}

	@Tool({
		name: "update_document",
		title: "Edit the sections and questions of a document",
		description:
			"Rewrite parts of a document that is still open. Send only what changes: `sections` and `questions` are " +
			"added or replaced BY ID (a section or question whose id exists is replaced in place, send it complete; a " +
			"new one is added at the end, or after after_section_id). Keep the id of a question you only reword: its " +
			"answer and history stay attached. Adding a question means writing its marker in the same call, " +
			"removing one means listing it in remove_question_ids and removing its marker. " +
			MARKER_RULE +
			" Answers whose option you removed are dropped and reported to you as a change. Pass expected_revision " +
			"to refuse the edit if the document changed meanwhile. Fails if the user closed the document. It does not wait.",
		annotations: { idempotentHint: true, destructiveHint: false, openWorldHint: false },
		inputSchema: z.object({
			document_id: documentIdField,
			title: z.string().min(1).max(120).optional().describe("New title; unchanged if omitted"),
			sections: z.array(SectionInputSchema).min(1).max(MAX_DOCUMENT_SECTIONS).optional(),
			questions: z.array(QuestionSchema).min(1).max(MAX_DOCUMENT_QUESTIONS).optional(),
			remove_question_ids: z
				.array(z.string())
				.min(1)
				.optional()
				.describe(
					"Ids of questions to remove (destructive: their draft is lost; confirmed answers stay in history)",
				),
			after_section_id: z.string().optional().describe("Id of the section after which NEW sections are inserted"),
			expected_revision: expectedRevisionField,
		}),
	})
	async updateDocument(
		{
			document_id,
			title,
			sections,
			questions,
			remove_question_ids,
			after_section_id,
			expected_revision,
		}: {
			document_id: string;
			title?: string;
			sections?: SectionInput[];
			questions?: Question[];
			remove_question_ids?: string[];
			after_section_id?: string;
			expected_revision?: number;
		},
		context: McpContext<AuthenticatedRequest>,
	) {
		const owner = this.owner(context);
		const { document, events } = await this.documents.update(owner, document_id, {
			title,
			sections,
			questions,
			removeQuestionIds: remove_question_ids,
			afterSectionId: after_section_id,
			expectedRevision: expected_revision,
		});
		this.logger.log(`document ${document.id}: updated (revision ${document.revision})`);
		return this.responder.describe(document, events);
	}

	@Tool({
		name: "remove_sections",
		title: "Remove sections of a document",
		description:
			"DESTRUCTIVE: remove sections of an open document, together with the questions whose markers they hold " +
			"(their confirmed answers stay in the history, whatever the user typed and did not send is lost) and the " +
			"comments on them become outdated. A document must keep at least one section. Pass expected_revision to " +
			"refuse the removal if the document changed meanwhile. It does not wait.",
		annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false },
		inputSchema: z.object({
			document_id: documentIdField,
			section_ids: z
				.array(z.string())
				.min(1)
				.max(MAX_DOCUMENT_SECTIONS)
				.describe("Ids of the sections to remove"),
			expected_revision: expectedRevisionField,
		}),
	})
	async removeSections(
		{
			document_id,
			section_ids,
			expected_revision,
		}: { document_id: string; section_ids: string[]; expected_revision?: number },
		context: McpContext<AuthenticatedRequest>,
	) {
		const owner = this.owner(context);
		const { document, events } = await this.documents.removeSections(owner, document_id, {
			ids: [...new Set(section_ids)],
			expectedRevision: expected_revision,
		});
		this.logger.log(`document ${document.id}: sections removed (revision ${document.revision})`);
		return this.responder.describe(document, events);
	}

	@Tool({
		name: "wait_for_changes",
		title: "Wait for what the user did in a document",
		description:
			"Return what happened in a document since your last call: answers given (answered), answers modified " +
			"(answer_changed, with the value before and after), comments that mention @agent (mention, with the quoted " +
			"passage and the thread), and the user closing or reopening the document. Option labels come with their ids. " +
			"Each event is returned once. Comments that do not mention @agent never appear here: read them with " +
			"get_document(include_comments: true) when the user tells you they left some. " +
			documentWaitingAdvice(descriptionConfig) +
			" After a 'closed' status nothing will change unless the user reopens the document.",
		annotations: { idempotentHint: false, destructiveHint: false, openWorldHint: false },
		inputSchema: z.object({
			document_id: documentIdField,
			after_seq: z
				.number()
				.int()
				.min(0)
				.optional()
				.describe("Replay the events after this seq instead of only the ones you have not received yet"),
			wait_seconds: waitSecondsField(
				descriptionConfig,
				"0 only checks what changed so far; use a positive value to wait when you have nothing else to do.",
			),
		}),
	})
	async waitForChanges(
		{ document_id, after_seq, wait_seconds }: { document_id: string; after_seq?: number; wait_seconds?: number },
		context: McpContext<AuthenticatedRequest>,
	) {
		return this.responder.waitAndRespond(
			this.owner(context),
			document_id,
			{ waitSeconds: wait_seconds, afterSeq: after_seq },
			context,
		);
	}

	@Tool({
		name: "get_document",
		title: "Read a document with the decisions in place",
		description:
			"Read a document as it stands: with format 'markdown' (default) each question is replaced by the user's " +
			"confirmed answer, so the decisions sit where the questions were, and unanswered required questions are " +
			"listed at the end. This is the text to hand to whatever tool you already have (a file, a ticket, a wiki " +
			"page): the app never publishes it anywhere. Format 'json' returns sections, questions, answers (with " +
			"option labels), revision and status. include_comments adds all comments, mentioned or not; " +
			"include_history adds every value an answer ever had. It does not wait and does not consume events.",
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
		inputSchema: z.object({
			document_id: documentIdField,
			format: z.enum(["markdown", "json"]).optional().describe("Default: markdown"),
			include_comments: z.boolean().optional(),
			include_history: z.boolean().optional(),
		}),
	})
	async getDocument(
		{
			document_id,
			format = "markdown",
			include_comments,
			include_history,
		}: { document_id: string; format?: "markdown" | "json"; include_comments?: boolean; include_history?: boolean },
		context: McpContext<AuthenticatedRequest>,
	) {
		const owner = this.owner(context);
		const document = await this.documents.get(owner, document_id);
		if (!document) {
			throw new HttpError(404, `Unknown document_id: ${document_id}`);
		}
		const comments = include_comments ? await this.documents.listComments(owner, document_id) : [];
		const history = include_history ? await this.documents.history(owner, document_id) : [];
		if (format === "markdown") {
			return {
				content: [{ type: "text" as const, text: renderDocument(document, { comments, history }) }],
			};
		}
		const { id, title, status, revision, sections, questions, answers } = document;
		return json({
			document_id: id,
			status,
			title,
			revision,
			url: this.responder.urlOf(document),
			sections,
			questions,
			answers: Object.fromEntries(
				questions.flatMap((question) => {
					const answer = answers[question.id];
					return answer ? [[question.id, labelAnswer(question, answer)]] : [];
				}),
			),
			...(include_comments && { comments }),
			...(include_history && { history: this.responder.eventsOf(document, history, comments) }),
		});
	}

	@Tool({
		name: "reply_to_comment",
		title: "Reply to a comment of the user",
		description:
			"Reply in the thread of a comment (typically one that mentioned @agent), optionally marking the thread " +
			"resolved. The reply shows under the quoted passage in the user's page. Replying to a reply goes to the same " +
			"thread. Fails if the document is closed.",
		annotations: { idempotentHint: false, destructiveHint: false, openWorldHint: false },
		inputSchema: z.object({
			document_id: documentIdField,
			comment_id: z.uuid().describe("Comment to reply to (from a mention event or get_document)"),
			text: z.string().min(1).max(5000).describe("Your reply, in markdown"),
			resolve: z.boolean().optional().describe("Mark the thread resolved"),
		}),
	})
	async replyToComment(
		{
			document_id,
			comment_id,
			text,
			resolve,
		}: { document_id: string; comment_id: string; text: string; resolve?: boolean },
		context: McpContext<AuthenticatedRequest>,
	) {
		const comment = await this.documents.reply(this.owner(context), document_id, {
			commentId: comment_id,
			text,
			resolve,
		});
		return json({ comment_id: comment.id, thread_id: comment.parentId, resolved: resolve === true });
	}

	@Tool({
		name: "close_document",
		title: "Close a document",
		description:
			"Close a document, only when the user asked you to in the conversation (the user can also close it in the " +
			"page). Closing is reversible: the answers are kept, edits and new answers are refused until it is " +
			"reopened. Closing a closed document changes nothing.",
		annotations: { idempotentHint: true, destructiveHint: false, openWorldHint: false },
		inputSchema: z.object({ document_id: documentIdField }),
	})
	async closeDocument({ document_id }: { document_id: string }, context: McpContext<AuthenticatedRequest>) {
		return this.responder.describe(await this.documents.close(this.owner(context), document_id));
	}

	@Tool({
		name: "reopen_document",
		title: "Reopen a closed document",
		description:
			"Reopen a closed document, only when the user asked you to in the conversation (the user can also reopen it " +
			"in the page). Reopening an open document changes nothing.",
		annotations: { idempotentHint: true, destructiveHint: false, openWorldHint: false },
		inputSchema: z.object({ document_id: documentIdField }),
	})
	async reopenDocument({ document_id }: { document_id: string }, context: McpContext<AuthenticatedRequest>) {
		return this.responder.describe(await this.documents.reopen(this.owner(context), document_id));
	}
}
