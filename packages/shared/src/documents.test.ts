import { describe, expect, it } from "vitest";
import { markerIds, parseBlocks, splitSections, validateDocument } from "./documents.js";

const DOC = `# Section 1

Lorem ipsum
<!-- question: storage -->
<!-- question: retention -->

Dolor sit
<!-- question: migration_order -->

# Section 2

Final text
`;

describe("markerIds", () => {
	it("lists the markers in order", () => {
		expect(markerIds(DOC)).toEqual(["storage", "retention", "migration_order"]);
	});

	it("ignores markers inside fenced code and inline in a sentence", () => {
		const text = "```md\n<!-- question: in_fence -->\n```\n\nWrite `<!-- question: inline -->` to place one.";
		expect(markerIds(text)).toEqual([]);
	});

	it("does not close a ``` fence with a ~~~ line", () => {
		expect(markerIds("```\n~~~\n<!-- question: hidden -->\n```\n<!-- question: shown -->")).toEqual(["shown"]);
	});
});

describe("parseBlocks", () => {
	it("alternates markdown chunks and questions", () => {
		expect(parseBlocks("A\n<!-- question: q1 -->\nB")).toEqual([
			{ type: "markdown", markdown: "A" },
			{ type: "question", id: "q1" },
			{ type: "markdown", markdown: "B" },
		]);
	});

	it("keeps adjacent markers as consecutive questions", () => {
		const blocks = parseBlocks("<!-- question: a -->\n<!-- question: b -->");
		expect(blocks).toEqual([
			{ type: "question", id: "a" },
			{ type: "question", id: "b" },
		]);
	});
});

describe("splitSections", () => {
	it("cuts at the shallowest heading level present", () => {
		const sections = splitSections(DOC);
		expect(sections.map((s) => s.title)).toEqual(["Section 1", "Section 2"]);
		expect(sections[0]?.markdown).toContain("<!-- question: migration_order -->");
	});

	it("cuts at ## when there is no #, and keeps deeper headings inside", () => {
		const sections = splitSections("## A\n\n### detail\n\n## B");
		expect(sections.map((s) => s.title)).toEqual(["A", "B"]);
		expect(sections[0]?.markdown).toContain("### detail");
	});

	it("honours split_level", () => {
		const sections = splitSections("# T\n\n## A\n\n## B", 2);
		expect(sections.map((s) => s.title)).toEqual(["", "A", "B"]);
	});

	it("does not cut on a heading inside a code fence", () => {
		expect(splitSections("# A\n\n```\n# not a heading\n```\n\n# B").map((s) => s.title)).toEqual(["A", "B"]);
	});

	it("gives the text before the first heading an empty title, and handles no heading at all", () => {
		expect(splitSections("intro\n\n# A").map((s) => s.title)).toEqual(["", "A"]);
		expect(splitSections("just text")).toEqual([{ title: "", markdown: "just text" }]);
	});
});

describe("validateDocument", () => {
	const sections = [{ markdown: DOC }];

	it("accepts markers and questions that match one to one", () => {
		expect(validateDocument(sections, ["storage", "retention", "migration_order"])).toEqual([]);
	});

	it("lists a marker without a question", () => {
		expect(validateDocument(sections, ["storage", "retention"])).toEqual([
			"Marker without a question: migration_order",
		]);
	});

	it("lists a question without a marker", () => {
		expect(validateDocument(sections, ["storage", "retention", "migration_order", "extra"])).toEqual([
			"Question without a marker: extra",
		]);
	});

	it("lists a marker used twice, across sections", () => {
		const twice = [{ markdown: "<!-- question: a -->" }, { markdown: "<!-- question: a -->" }];
		expect(validateDocument(twice, ["a"])).toEqual(["Marker used more than once: a"]);
	});

	it("lists a duplicate question id", () => {
		expect(validateDocument([{ markdown: "<!-- question: a -->" }], ["a", "a"])).toEqual([
			"Duplicate question id: a",
		]);
	});
});
