import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { type McpContext, Tool } from "@nestjs/mcp";
import { z } from "zod";
import { MAX_QUESTIONS_PER_SESSION, type Question, QuestionSchema } from "@agent-questions/shared";
import { getRuntimeConfig } from "@app/config/runtime-config.js";
import { UiHub } from "@app/events/ui-hub.js";
import { type AuthenticatedRequest, QuestionResponder } from "@app/mcp/question-responder.js";
import { relayHintOf } from "@app/mcp/relay-hint.js";
import { waitSecondsField, waitingAdvice } from "@app/mcp/tool-descriptions.js";
import { SessionsService } from "@app/sessions/sessions.service.js";

/** @throws BadRequestException when two questions share an id (answers are keyed by question id). */
function assertUniqueIds(questions: Question[]): void {
	const ids = questions.map((question) => question.id);
	if (new Set(ids).size !== ids.length) {
		throw new BadRequestException("Duplicate question ids");
	}
}

/**
 * Configuration read **when the `@Tool` decorators are evaluated** (descriptions: default `wait_seconds`, relay
 * instruction). This file is therefore never imported statically: `QuestionsMcpModule.register` sets the configuration
 * (`setRuntimeConfig`) then imports it dynamically. Descriptions are read by models: changing them changes agent
 * behavior (see CLAUDE.md).
 */
const descriptionConfig = getRuntimeConfig();
const relayHint = relayHintOf(descriptionConfig);

/** Optimistic-concurrency guard shared by the editing tools: the edit is refused if the session moved on. */
const expectedRevisionField = z
	.number()
	.int()
	.min(0)
	.optional()
	.describe("Revision you based this edit on (from get_session or the previous edit); refused if it is stale");

/**
 * The MCP tools (`ask_user`, `get_answers`, `get_session`, `update_questions`, `remove_questions`). The session owner is the user that
 * authentication established on the `/mcp` HTTP request (API token or local profile): never a tool argument.
 * Everything after the session exists (owner, waiting, result) is `QuestionResponder`'s.
 */
@Injectable()
export class QuestionTools {
	private readonly logger = new Logger("mcp");

	constructor(
		@Inject(SessionsService) private readonly sessions: SessionsService,
		@Inject(UiHub) private readonly hub: UiHub,
		@Inject(QuestionResponder) private readonly responder: QuestionResponder,
	) {}

	@Tool({
		name: "ask_user",
		title: "Ask the user (rich form)",
		description:
			"Ask the user a set of questions in a dedicated web form. Prefer this over inline questions when you " +
			"have several questions, long context (code, diffs, trade-offs) or many options. It is for open " +
			"questions and decisions you cannot make alone (choices, missing requirements, preferences), NOT for " +
			"asking the user to approve or validate your plan, your design or a change you are about to make: give " +
			"the plan in your normal reply or through your client's own approval step, and ask here only what would " +
			"change it. For choice questions the user may attach a note to each option they pick: it comes back in " +
			"selected[].note. " +
			waitingAdvice(descriptionConfig) +
			"Never re-ask the same questions: reuse the session_id." +
			(relayHint ? ` ${relayHint}` : ""),
		// Helps clients: replaying the same call creates no duplicate, and nothing is destroyed or sent outside the server.
		annotations: { idempotentHint: true, destructiveHint: false, openWorldHint: false },
		inputSchema: z.object({
			title: z.string().max(120).optional().describe("Short title of this question set"),
			questions: z.array(QuestionSchema).min(1).max(MAX_QUESTIONS_PER_SESSION),
			session_id: z
				.uuid()
				.optional()
				.describe("Existing session to keep waiting on (returned by a previous 'pending' result)"),
			wait_seconds: waitSecondsField(
				descriptionConfig,
				"Waiting blocks you until the user answers: set it only when you cannot continue without the answers " +
					"and have nothing else to do.",
			),
		}),
	})
	async askUser(
		{
			title,
			questions,
			session_id,
			wait_seconds,
		}: { title?: string; questions: Question[]; session_id?: string; wait_seconds?: number },
		context: McpContext<AuthenticatedRequest>,
	) {
		assertUniqueIds(questions);
		const owner = this.responder.owner(context);
		const { session, created } = await this.sessions.findOrCreate(owner, {
			sessionId: session_id,
			title: title ?? "Agent questions",
			questions,
		});
		if (created) {
			this.hub.announce(owner, session);
		}
		return this.responder.waitAndRespond(owner, session, wait_seconds, context);
	}

	@Tool({
		name: "get_answers",
		title: "Get the answers of a question session",
		description:
			"Fetch the answers of a session previously created with ask_user, optionally waiting for them (wait_seconds). " +
			"Returns status 'answered', 'declined' or 'pending'. Call it when you need the answers, or when the user " +
			"tells you they have answered.",
		annotations: { idempotentHint: true, destructiveHint: false, openWorldHint: false },
		inputSchema: z.object({
			session_id: z.uuid(),
			wait_seconds: waitSecondsField(
				descriptionConfig,
				"0 only checks the current state; use a positive value to wait for the answers when you have nothing else to do.",
			),
		}),
	})
	async getAnswers(
		{ session_id, wait_seconds }: { session_id: string; wait_seconds?: number },
		context: McpContext<AuthenticatedRequest>,
	) {
		const owner = this.responder.owner(context);
		const session = await this.sessions.get(owner, session_id);
		if (!session) {
			throw new NotFoundException(`Unknown session_id: ${session_id}`);
		}
		return this.responder.waitAndRespond(owner, session, wait_seconds, context);
	}

	@Tool({
		name: "get_session",
		title: "Read the questions of a session",
		description:
			"Read the current title, revision and questions of a session you created with ask_user, e.g. when you " +
			"lost track of what the form contains before editing it with update_questions or remove_questions. It " +
			"does not wait, and it never returns the user's draft or answers (use get_answers for the answers).",
		annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
		inputSchema: z.object({ session_id: z.uuid().describe("Session returned by ask_user") }),
	})
	async getSession({ session_id }: { session_id: string }, context: McpContext<AuthenticatedRequest>) {
		const owner = this.responder.owner(context);
		return this.responder.describe(await this.mustGetSession(owner, session_id));
	}

	@Tool({
		name: "update_questions",
		title: "Add or modify questions of a pending session",
		description:
			"Add questions to, or modify questions of, a session the user has not answered yet, e.g. to fix a mistake " +
			"or refine an option. It never removes a question (use remove_questions for that). Send only the " +
			"questions to add or change: one whose id already exists is replaced in place (send it complete, not a " +
			"diff), one with a new id is added at the end, or after the question named by after_id. Keep the id of a " +
			"question you only reword. The open form refreshes by itself and the user's draft is kept for the " +
			"questions that remain. Pass expected_revision (from get_session or a previous edit) to refuse the edit " +
			"if the questions changed meanwhile. Fails if the session is already answered or declined: call " +
			"get_answers. Like ask_user, it waits for the answers only if wait_seconds says so.",
		annotations: { idempotentHint: true, destructiveHint: false, openWorldHint: false },
		inputSchema: z.object({
			session_id: z.uuid().describe("Session returned by ask_user"),
			questions: z
				.array(QuestionSchema)
				.min(1)
				.max(MAX_QUESTIONS_PER_SESSION)
				.optional()
				.describe("Questions to add or replace, by id; the other questions are left untouched"),
			title: z.string().max(120).optional().describe("New title; unchanged if omitted"),
			after_id: z
				.string()
				.optional()
				.describe(
					"Id of an existing question after which the NEW questions are inserted (default: at the end)",
				),
			expected_revision: expectedRevisionField,
			wait_seconds: waitSecondsField(
				descriptionConfig,
				"Waiting blocks you until the user answers: set it only when you have nothing else to do.",
			),
		}),
	})
	async updateQuestions(
		{
			session_id,
			questions,
			title,
			after_id,
			expected_revision,
			wait_seconds,
		}: {
			session_id: string;
			questions?: Question[];
			title?: string;
			after_id?: string;
			expected_revision?: number;
			wait_seconds?: number;
		},
		context: McpContext<AuthenticatedRequest>,
	) {
		assertUniqueIds(questions ?? []);
		const owner = this.responder.owner(context);
		await this.mustBePendingSession(owner, session_id);
		const session = await this.sessions.updateQuestions(owner, session_id, {
			title,
			questions,
			afterId: after_id,
			expectedRevision: expected_revision,
		});
		this.logger.log(`session ${session.id}: questions updated (revision ${session.revision})`);
		return this.responder.waitAndRespond(owner, session, wait_seconds, context);
	}

	@Tool({
		name: "remove_questions",
		title: "Remove questions from a pending session",
		description:
			"DESTRUCTIVE: remove questions from a session the user has not answered yet; whatever the user already " +
			"typed for them is lost. Use it only for questions that should not be asked at all anymore. Give the ids " +
			"of the questions to remove (see get_session); a session must keep at least one question. Pass " +
			"expected_revision (from get_session or a previous edit) to refuse the removal if the questions changed " +
			"meanwhile. Fails if the session is already answered or declined: call get_answers. Like ask_user, it " +
			"waits for the answers only if wait_seconds says so.",
		annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false },
		inputSchema: z.object({
			session_id: z.uuid().describe("Session returned by ask_user"),
			question_ids: z
				.array(z.string())
				.min(1)
				.max(MAX_QUESTIONS_PER_SESSION)
				.describe("Ids of the questions to remove"),
			expected_revision: expectedRevisionField,
			wait_seconds: waitSecondsField(
				descriptionConfig,
				"Waiting blocks you until the user answers: set it only when you have nothing else to do.",
			),
		}),
	})
	async removeQuestions(
		{
			session_id,
			question_ids,
			expected_revision,
			wait_seconds,
		}: { session_id: string; question_ids: string[]; expected_revision?: number; wait_seconds?: number },
		context: McpContext<AuthenticatedRequest>,
	) {
		const owner = this.responder.owner(context);
		await this.mustBePendingSession(owner, session_id);
		const session = await this.sessions.removeQuestions(owner, session_id, {
			ids: [...new Set(question_ids)],
			expectedRevision: expected_revision,
		});
		this.logger.log(`session ${session.id}: questions removed (revision ${session.revision})`);
		return this.responder.waitAndRespond(owner, session, wait_seconds, context);
	}

	private async mustGetSession(owner: string, sessionId: string) {
		const session = await this.sessions.get(owner, sessionId);
		if (!session) {
			throw new NotFoundException(`Unknown session_id: ${sessionId}`);
		}
		return session;
	}

	/** @throws ConflictException (readable by the agent) when the session is closed: it can only be read with get_answers. */
	private async mustBePendingSession(owner: string, sessionId: string) {
		const session = await this.mustGetSession(owner, sessionId);
		if (session.status !== "pending") {
			throw new ConflictException(
				`Session already ${session.status}: it cannot be edited. Call get_answers with this session_id.`,
			);
		}
		return session;
	}
}
