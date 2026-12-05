import { describe, expect, it } from "vitest";
import { singleQuestion, textQuestion } from "@server/test-helpers.js";
import type { DocumentComment, DocumentEvent } from "./document.js";
import { answerLine, labelAnswer, renderDocument } from "./render-document.js";

const questions = [singleQuestion({ header: "Storage" }), textQuestion()];
const document = {
	title: "Plan",
	sections: [
		{ id: "s1", title: "Storage", markdown: "# Storage\n\nWe use SQLite.\n<!-- question: choix -->\n\nAfter." },
		{ id: "s2", title: "Retention", markdown: "# Retention\n<!-- question: libre -->" },
	],
	questions,
};

describe("renderDocument", () => {
	it("replaces each marker by the question and its answer, where it stood", () => {
		const text = renderDocument({
			...document,
			answers: { choix: { selected: ["b"], text: "", notes: { b: "safer" } } },
		});
		expect(text).toContain(
			"We use SQLite.\n\n> **Question (Storage):** Lequel ?\n> **Answer:** B (note: safer)\n\nAfter.",
		);
		expect(text).not.toContain("<!--");
	});

	it("lists the unanswered required questions at the end", () => {
		const text = renderDocument({ ...document, answers: {} });
		expect(text).toContain("**Answer:** _not answered yet_");
		expect(text.trimEnd().endsWith("## Unanswered required questions\n- Storage\n- libre")).toBe(true);
	});

	it("shows the history of a question when it changed", () => {
		const at = Date.UTC(2026, 11, 4, 10);
		const history: DocumentEvent[] = [
			{
				type: "answered",
				questionId: "choix",
				after: { selected: ["a"], text: "" },
				documentId: "d",
				seq: 1,
				createdAt: at,
			},
			{
				type: "answer_changed",
				questionId: "choix",
				before: { selected: ["a"], text: "" },
				after: { selected: ["b"], text: "" },
				documentId: "d",
				seq: 2,
				createdAt: at,
			},
		];
		const text = renderDocument({ ...document, answers: { choix: { selected: ["b"], text: "" } } }, { history });
		expect(text).toContain("- 2026-12-04T10:00:00.000Z answered: A");
		expect(text).toContain("- 2026-12-04T10:00:00.000Z changed: A -> B");
	});

	it("adds the comments, threads and resolved state", () => {
		const base = {
			documentId: "d",
			sectionId: "s1",
			quote: "SQLite",
			prefix: "",
			suffix: "",
			mentionsAgent: false,
			createdAt: 1,
		};
		const comments: DocumentComment[] = [
			{ ...base, id: "c1", text: "why?", author: "user", parentId: null, resolved: true },
			{ ...base, id: "c2", text: "because", author: "agent", parentId: "c1", resolved: false },
		];
		const text = renderDocument({ ...document, answers: {} }, { comments });
		expect(text).toContain('- On "SQLite" (section s1) [resolved]:\n    - user: why?\n    - agent: because');
	});
});

describe("labelAnswer / answerLine", () => {
	it("puts the option label next to its id, and the note and free text", () => {
		const answer = { selected: ["a"], text: "also", notes: { a: "n" } };
		expect(labelAnswer(questions[0]!, answer)).toEqual({
			selected: [{ id: "a", label: "A", note: "n" }],
			text: "also",
		});
		expect(answerLine(questions[0]!, answer)).toBe("A (note: n), other: also");
		expect(answerLine(questions[1]!, { selected: [], text: "free" })).toBe("free");
	});
});
