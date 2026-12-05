import { type DocumentCommentView, type DocumentSummary, type DocumentView, isAnswered } from "@agent-questions/shared";
import type { Document, DocumentComment } from "@app/documents/domain/document.js";

export const commentView = ({
	id,
	sectionId,
	quote,
	prefix,
	suffix,
	text,
	author,
	parentId,
	mentionsAgent,
	resolved,
	createdAt,
}: DocumentComment): DocumentCommentView => ({
	id,
	sectionId,
	quote,
	prefix,
	suffix,
	text,
	author,
	parentId,
	mentionsAgent,
	resolved,
	createdAt,
});

/** UI projection of a document: drops the internal fields (`ownerId`, agent cursor, closing date). */
export const documentView = (
	{ id, title, status, revision, sections, questions, answers, draft, createdAt, updatedAt }: Document,
	comments: DocumentComment[],
): DocumentView => ({
	id,
	title,
	status,
	revision,
	sections,
	questions,
	answers,
	draft,
	comments: comments.map(commentView),
	createdAt,
	updatedAt,
});

export const documentSummary = ({
	id,
	title,
	status,
	createdAt,
	updatedAt,
	questions,
	answers,
}: Document): DocumentSummary => ({
	id,
	title,
	status,
	createdAt,
	updatedAt,
	questionCount: questions.length,
	answeredCount: questions.filter((question) => isAnswered(question, answers[question.id])).length,
});
