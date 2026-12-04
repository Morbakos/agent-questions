import { type Answer, type Question, isAnswered, isRequired, parseBlocks } from "@agent-questions/shared";
import type { Document, DocumentComment, DocumentEvent } from "@app/documents/domain/document.js";

/** An answer with the option labels next to their ids, the form agents read. */
export interface LabelledAnswer {
	selected: { id: string; label: string; note?: string }[];
	text?: string;
}

export function labelAnswer(question: Question, { selected, text, notes }: Answer): LabelledAnswer {
	return {
		selected: selected.map((id) => ({
			id,
			label: question.options?.find((option) => option.id === id)?.label ?? id,
			...(notes?.[id] && { note: notes[id] }),
		})),
		...(text && { text }),
	};
}

/** One line for an answer: "SQLite (note: ...), other: ...". */
export function answerLine(question: Question, answer: Answer): string {
	const { selected, text } = labelAnswer(question, answer);
	const parts = selected.map(({ label, note }) => (note ? `${label} (note: ${note})` : label));
	if (text) {
		parts.push(question.type === "text" ? text : `other: ${text}`);
	}
	return parts.join(", ");
}

const quote = (text: string): string =>
	text
		.split("\n")
		.map((line) => (line === "" ? ">" : `> ${line}`))
		.join("\n");

const questionBlock = (question: Question, answer: Answer | undefined, history: readonly DocumentEvent[]): string => {
	const lines = [`**Question${question.header ? ` (${question.header})` : ""}:** ${question.prompt}`];
	lines.push(
		answer && isAnswered(question, answer)
			? `**Answer:** ${answerLine(question, answer)}`
			: "**Answer:** _not answered yet_",
	);
	const own = history.filter((event) => "questionId" in event && event.questionId === question.id);
	if (own.length > 1) {
		lines.push("**History:**");
		for (const event of own) {
			const when = new Date(event.createdAt).toISOString();
			if (event.type === "answered") {
				lines.push(`- ${when} answered: ${answerLine(question, event.after)}`);
			} else if (event.type === "answer_changed") {
				lines.push(
					`- ${when} changed: ${answerLine(question, event.before) || "(empty)"} -> ${answerLine(question, event.after) || "(empty)"}`,
				);
			}
		}
	}
	return quote(lines.join("\n"));
};

/**
 * Renders the document as markdown for whoever reads it (the agent, then whatever tool it hands the text to, or the
 * user's export): each question marker is replaced by the question and its confirmed answer, so the decision sits where
 * the question was. Unanswered required questions are listed at the end. Comments and answer history are optional.
 */
export function renderDocument(
	{ title, sections, questions, answers }: Pick<Document, "title" | "sections" | "questions" | "answers">,
	{ comments = [], history = [] }: { comments?: readonly DocumentComment[]; history?: readonly DocumentEvent[] } = {},
): string {
	const byId = new Map(questions.map((question) => [question.id, question]));
	const body = sections
		.map(({ markdown }) =>
			parseBlocks(markdown)
				.map((block) => {
					if (block.type === "markdown") {
						return block.markdown;
					}
					const question = byId.get(block.id);
					return question ? questionBlock(question, answers[block.id], history) : "";
				})
				.filter((text) => text !== "")
				.join("\n\n"),
		)
		.join("\n\n");
	const out = [`# ${title}`, body];
	const open = questions.filter((question) => isRequired(question) && !isAnswered(question, answers[question.id]));
	if (open.length > 0) {
		out.push(
			["## Unanswered required questions", ...open.map((question) => `- ${question.header ?? question.id}`)].join(
				"\n",
			),
		);
	}
	const roots = comments.filter((comment) => comment.parentId === null);
	if (roots.length > 0) {
		const thread = (root: DocumentComment) =>
			[
				`- On "${root.quote}" (section ${root.sectionId})${root.resolved ? " [resolved]" : ""}:`,
				...[root, ...comments.filter((comment) => comment.parentId === root.id)].map(
					(comment) => `    - ${comment.author}: ${comment.text}`,
				),
			].join("\n");
		out.push(["## Comments", ...roots.map(thread)].join("\n"));
	}
	return `${out.join("\n\n")}\n`;
}
