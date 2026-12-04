// Shared constants without dependencies: the UI imports them at runtime without bundling zod.
/** Minimum password length, in characters (enforced by `PasswordSchema`, mirrored by the UI forms). */
export const PASSWORD_MIN_LENGTH = 10;
/** Maximum password length, in characters (same sharing as `PASSWORD_MIN_LENGTH`). */
export const PASSWORD_MAX_LENGTH = 200;
/** Maximum number of questions in one session (enforced by the MCP tools and by the service when editing). */
export const MAX_QUESTIONS_PER_SESSION = 30;
/** Maximum number of sections in one document (enforced when the agent creates or edits it). */
export const MAX_DOCUMENT_SECTIONS = 100;
/** Maximum size of one section, in characters of markdown. */
export const MAX_SECTION_CHARS = 100_000;
/** Maximum number of questions in one document. */
export const MAX_DOCUMENT_QUESTIONS = 100;
/** Maximum number of comments (replies included) on one document. */
export const MAX_COMMENTS_PER_DOCUMENT = 500;
