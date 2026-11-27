import { HttpException, Inject, Injectable, Logger } from "@nestjs/common";
import type { ConfigType } from "@nestjs/config";
import type { McpContext } from "@nestjs/mcp";
import { emptyAnswer } from "@agent-questions/shared";
import { LOCAL_USER_ID, type Principal } from "@app/auth/domain/principal.js";
import { appConfig } from "@app/config/app.config.js";
import { UiHub } from "@app/events/ui-hub.js";
import { openInBrowser } from "@app/mcp/open.js";
import type { Session } from "@app/sessions/domain/session.js";
import { SessionsService } from "@app/sessions/sessions.service.js";

/** The HTTP request of `/mcp`, on which `@nestjs/authentication` set the user. */
export interface AuthenticatedRequest {
	user?: Principal;
}

/** Tool result carrying `value` as a single JSON text block (what the agent parses). */
const json = (value: unknown) => ({
	content: [{ type: "text" as const, text: JSON.stringify(value) }],
});

/**
 * What the question tools share once a session exists: who owns the call, where the form lives, opening it in the
 * browser, waiting for the answers and building the tool result. It reads no configuration when it is imported, so
 * unlike `QuestionTools` it can be imported statically.
 */
@Injectable()
export class QuestionResponder {
	private readonly logger = new Logger("mcp");

	constructor(
		@Inject(appConfig.KEY) private readonly cfg: ConfigType<typeof appConfig>,
		@Inject(SessionsService) private readonly sessions: SessionsService,
		@Inject(UiHub) private readonly hub: UiHub,
	) {}

	/**
	 * Owner of the call: the HTTP request's user (set by authentication); in local profile without a request (in-memory
	 * client), the local user.
	 */
	owner(context: McpContext<AuthenticatedRequest>): string {
		const principal = context.request?.user;
		if (principal) {
			return principal.userId;
		}
		if (this.cfg.deploymentMode === "local") {
			return LOCAL_USER_ID;
		}
		throw new HttpException("MCP call without an authenticated user.", 401);
	}

	/** Waits for the session to close, with MCP progress notifications (if the client asks for them). */
	async waitAndRespond(
		owner: string,
		session: Session,
		waitSeconds: number | undefined,
		context: McpContext<AuthenticatedRequest>,
	) {
		this.maybeOpen(owner, session);
		// A progress notification must never interrupt the tool call.
		const notify = (progress: number, message: string) =>
			void context.reportProgress(progress, undefined, message).catch(() => undefined);
		notify(1, `Waiting for the user's answer: ${this.urlOf(session)}`);
		let tick = 1;
		const keepalive = setInterval(() => notify(++tick, "Waiting for the user's answer"), 15_000);
		const ms = Math.min(waitSeconds ?? this.cfg.defaultWaitSeconds, 3600) * 1000;
		const startedAt = Date.now();
		this.logger.log(`session ${session.id}: waiting ${ms / 1000}s`);
		try {
			const final = await this.sessions.wait(owner, session.id, ms, context.signal);
			const elapsed = Math.round((Date.now() - startedAt) / 1000);
			this.logger.log(
				`session ${session.id}: ${final.status} after ${elapsed}s` +
					(context.signal.aborted ? " (call aborted by the client)" : ""),
			);
			return await this.toResult(owner, final);
		} finally {
			clearInterval(keepalive);
		}
	}

	/**
	 * Read-only description of a session: what an agent needs to edit it (title, revision, questions, form address).
	 * It leaves out the user's draft and answers, and waits for nothing.
	 */
	describe(session: Session) {
		const { id, status, title, revision, questions } = session;
		return json({ session_id: id, status, title, revision, url: this.urlOf(session), questions });
	}

	/** Address of the session's form in the UI, given to the agent (and opened in the browser). */
	private urlOf({ id }: Session): string {
		const { baseUrl } = this.cfg;
		return `${baseUrl}/s/${id}`;
	}

	/**
	 * Opens the form in the server's browser, only when it is not disabled (`noOpen`), the session is pending and
	 * the owner has no UI tab connected or just opened (otherwise the tab itself reacts to the `new-session` event).
	 */
	private maybeOpen(owner: string, session: Session): void {
		const { noOpen } = this.cfg;
		if (noOpen || session.status !== "pending" || this.hub.hasUi(owner)) {
			return;
		}
		this.hub.markOpened(owner);
		openInBrowser(this.urlOf(session));
	}

	/**
	 * Builds the tool result for the session state. Side effect: an `answered` or `declined` outcome is marked as
	 * delivered, so the session stops being resumable by `ask_user` with the same questions.
	 */
	private async toResult(owner: string, session: Session) {
		if (session.status === "answered" && session.answers) {
			const given = session.answers;
			await this.sessions.markDelivered(owner, session.id);
			const answers = session.questions.map((question) => {
				const answer = given[question.id] ?? emptyAnswer();
				return {
					question_id: question.id,
					header: question.header,
					selected: answer.selected.map((id) => ({
						id,
						label: question.options?.find((option) => option.id === id)?.label ?? id,
						note: answer.notes?.[id] || undefined,
					})),
					text: answer.text || undefined,
				};
			});
			return json({ status: "answered", session_id: session.id, answers });
		}
		if (session.status === "declined") {
			await this.sessions.markDelivered(owner, session.id);
			return json({
				status: "declined",
				session_id: session.id,
				reason: session.declineReason || "The user chose not to answer.",
			});
		}
		const { defaultWaitSeconds } = this.cfg;
		return json({
			status: "pending",
			session_id: session.id,
			revision: session.revision,
			url: this.urlOf(session),
			message:
				defaultWaitSeconds > 0
					? "The user has not answered yet. Tell the user the form is waiting at the url (they can open it if " +
						"the page did not open by itself). Unless you have other useful work to do, call get_answers with " +
						"this session_id straight away (it waits again) and repeat until the status is 'answered' or " +
						"'declined'. Do not stop and wait for the user to tell you they have answered. Do not re-ask the " +
						"questions."
					: "The user has not answered yet. Tell the user the form is waiting at the url (they can open it if " +
						"the page did not open by itself), and keep working on whatever does not depend on the answers. " +
						"When you need the answers, or when the user tells you they have answered, call get_answers with " +
						"this session_id (set wait_seconds to wait for them). Do not re-ask the questions.",
		});
	}
}
