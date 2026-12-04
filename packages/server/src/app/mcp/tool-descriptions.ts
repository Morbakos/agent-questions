import { z } from "zod";
import type { AppConfig } from "@app/config/config.js";

/**
 * Pieces of tool descriptions and input schemas that models read: changing them changes agent behavior (see
 * CLAUDE.md). Pure functions of the configuration, so they can be tested without evaluating any `@Tool` decorator.
 */

/** Shared `wait_seconds` input field, in seconds (0 to 3600); its description embeds the configured default. */
export const waitSecondsField = ({ defaultWaitSeconds }: AppConfig, extraAdvice: string) =>
	z
		.number()
		.int()
		.min(0)
		.max(3600)
		.optional()
		.describe(
			`Seconds to wait for the user's answers before returning 'pending' (max 3600; default ${defaultWaitSeconds}` +
				`${defaultWaitSeconds === 0 ? ", which returns immediately" : ""}). ${extraAdvice}`.trim(),
		);

/**
 * What `ask_user` says about waiting. With a positive default (the product's default) the call waits, and the agent is
 * told to keep calling `get_answers` until the session closes, so the user never has to say "I answered". With 0 the
 * call does not block and the agent chooses to wait.
 */
export const waitingAdvice = ({ defaultWaitSeconds }: AppConfig): string =>
	defaultWaitSeconds === 0
		? "By default the call does not wait: it creates the form and returns status 'pending' with a session_id and " +
			"the form url, and the user answers in their own time. Then tell the user the form is waiting, keep working " +
			"on whatever does not depend on the answers, and call get_answers with the session_id when you need them " +
			"(or when the user tells you they have answered). Only if you cannot continue without the answers and have " +
			"nothing else to do, set wait_seconds so that the call waits for them: it then blocks you until the user " +
			"answers or the delay ends (if your client can, run it as a background task). "
		: `The call waits up to ${defaultWaitSeconds} seconds for the answers, and the user may take longer. If the ` +
			"user has not answered in time the result is status 'pending' with a session_id: unless you have other " +
			"useful work to do, call get_answers with that session_id straight away (it waits again) and repeat until " +
			"the status is 'answered' or 'declined'. Do not stop and wait for the user to tell you they have answered. " +
			"If your client can, run the call as a background task (or in a background subagent) instead of blocking " +
			"the main thread. ";

/**
 * What `create_document` says about waiting for the user. A document is long-lived: the agent shares the address, keeps
 * working, and listens with `wait_for_changes`, which waits like `get_answers` does (`wait_seconds`, default from
 * `AQ_WAIT_SECONDS`).
 */
export const documentWaitingAdvice = ({ defaultWaitSeconds }: AppConfig): string =>
	defaultWaitSeconds === 0
		? "wait_for_changes does not wait by default: it returns what changed so far, so call it when you need the " +
			"user's decisions (set wait_seconds to wait for them)."
		: `wait_for_changes waits up to ${defaultWaitSeconds} seconds for something to happen, and the user may take ` +
			"longer: when it returns status 'pending', call it again straight away unless you have other useful work " +
			"to do. Do not stop and wait for the user to tell you they answered.";
