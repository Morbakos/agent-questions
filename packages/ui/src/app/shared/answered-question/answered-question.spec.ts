import { TestBed } from "@angular/core/testing";
import type { Answer, Question } from "@agent-questions/shared";
import { AnsweredQuestionComponent } from "./answered-question";

describe("AnsweredQuestionComponent", () => {
	const question: Question = {
		id: "db",
		header: "Database",
		prompt: "Which **database**?",
		context_markdown: "`context`",
		type: "multi",
		options: [
			{ id: "a", label: "A" },
			{ id: "b", label: "B" },
		],
	};

	function render(answer?: Answer, showAnswer = true) {
		const fixture = TestBed.createComponent(AnsweredQuestionComponent);
		fixture.componentRef.setInput("question", question);
		fixture.componentRef.setInput("answer", answer);
		fixture.componentRef.setInput("showAnswer", showAnswer);
		fixture.detectChanges();
		return fixture.nativeElement as HTMLElement;
	}

	it("shows the header, the prompt and the context as markdown", () => {
		const el = render();
		expect(el.querySelector(".q-head")?.textContent).toBe("Database");
		expect(el.querySelector(".q-prompt strong")?.textContent).toBe("database");
		expect(el.querySelector("mat-expansion-panel code")?.textContent).toBe("context");
	});

	it("lists every chosen option with its note, then the free text", () => {
		const el = render({ selected: ["a", "b"], text: "**more**", notes: { b: "a `note`" } });
		expect(Array.from(el.querySelectorAll(".chosen-label")).map((n) => n.textContent?.trim())).toEqual([
			"✓ A",
			"✓ B",
		]);
		expect(el.querySelector(".chosen .a-text code")?.textContent).toBe("note");
		expect(el.querySelector(".answer > .a-text strong")?.textContent).toBe("more");
	});

	it("falls back to the id of an option that does not exist any more", () => {
		const el = render({ selected: ["gone"], text: "" });
		expect(el.querySelector(".chosen-label")?.textContent).toContain("gone");
	});

	it('says "No answer." when there is nothing', () => {
		expect(render({ selected: [], text: "" }).querySelector(".answer")?.textContent).toContain("No answer.");
		expect(render(undefined).querySelector(".answer")?.textContent).toContain("No answer.");
	});

	it("shows no answer block when asked not to", () => {
		expect(render({ selected: ["a"], text: "" }, false).querySelector(".answer")).toBeNull();
	});
});
