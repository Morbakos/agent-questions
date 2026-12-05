import { describe, expect, it } from "vitest";
import { pruneAnswer, sameAnswer } from "./answers.js";
import type { Question } from "./schema.js";

const question = (overrides: Partial<Question> = {}): Question => ({
	id: "choice",
	prompt: "Which?",
	type: "single",
	options: [
		{ id: "a", label: "A" },
		{ id: "b", label: "B" },
	],
	...overrides,
});

describe("pruneAnswer", () => {
	it("drops selected options that no longer exist, with their notes, and keeps the free text", () => {
		const q = question({ options: [{ id: "a", label: "A" }] });
		expect(pruneAnswer(q, { selected: ["a", "b"], text: "why", notes: { a: "n1", b: "n2" } })).toEqual({
			selected: ["a"],
			text: "why",
			notes: { a: "n1" },
		});
	});

	it("drops every note when notes are now off", () => {
		const q = question({ allow_notes: false });
		expect(pruneAnswer(q, { selected: ["a"], text: "", notes: { a: "n" } })).toEqual({ selected: ["a"], text: "" });
	});
});

describe("sameAnswer", () => {
	it("ignores the order of the selected options and empty notes", () => {
		expect(
			sameAnswer({ selected: ["a", "b"], text: "", notes: { a: "" } }, { selected: ["b", "a"], text: "" }),
		).toBe(true);
	});

	it("tells different answers apart, and an absent answer from an empty one only by content", () => {
		expect(sameAnswer({ selected: ["a"], text: "" }, { selected: ["b"], text: "" })).toBe(false);
		expect(sameAnswer({ selected: ["a"], text: "x" }, { selected: ["a"], text: "y" })).toBe(false);
		expect(sameAnswer(undefined, { selected: [], text: "" })).toBe(true);
	});
});
