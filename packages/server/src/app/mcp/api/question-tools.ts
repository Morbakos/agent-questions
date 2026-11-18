import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { type McpContext, Tool } from "@nestjs/mcp";
import { z } from "zod";
import { type Question, QuestionSchema } from "@agent-questions/shared";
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

/**
 * The three MCP tools (`ask_user`, `get_answers`, `update_questions`). The session owner is the user that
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
			questions: z.array(QuestionSchema).min(1).max(30),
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
		name: "update_questions",
		title: "Edit the questions of a pending session",
		description:
			"Replace the questions (and optionally the title) of a session the user has not answered yet, e.g. to " +
			"fix a mistake or refine an option. Send the COMPLETE new list of questions, not a diff. The open form " +
			"refreshes by itself and the user's draft is kept for the questions whose id is unchanged. Keep the ids " +
			"of questions you only reword. Fails if the session is already answered or declined: call get_answers. " +
			"Like ask_user, it waits for the answers only if wait_seconds says so.",
		annotations: { idempotentHint: true, openWorldHint: false },
		inputSchema: z.object({
			session_id: z.uuid().describe("Session returned by ask_user"),
			questions: z.array(QuestionSchema).min(1).max(30),
			title: z.string().max(120).optional().describe("New title; unchanged if omitted"),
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
			wait_seconds,
		}: { session_id: string; questions: Question[]; title?: string; wait_seconds?: number },
		context: McpContext<AuthenticatedRequest>,
	) {
		assertUniqueIds(questions);
		const owner = this.responder.owner(context);
		const current = await this.sessions.get(owner, session_id);
		if (!current) {
			throw new NotFoundException(`Unknown session_id: ${session_id}`);
		}
		if (current.status !== "pending") {
			throw new ConflictException(
				`Session already ${current.status}: it cannot be edited. Call get_answers with this session_id.`,
			);
		}
		const session = await this.sessions.updateQuestions(owner, session_id, title, questions);
		this.logger.log(`session ${session.id}: questions updated (revision ${session.revision})`);
		return this.responder.waitAndRespond(owner, session, wait_seconds, context);
	}
}
