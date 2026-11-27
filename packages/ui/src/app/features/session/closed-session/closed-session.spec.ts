import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import type { SessionView } from "@agent-questions/shared";
import { sessionView } from "../../../../testing/fixtures";
import { ClosedSessionComponent } from "./closed-session";

describe("ClosedSessionComponent", () => {
	function render(view: SessionView) {
		TestBed.configureTestingModule({ providers: [provideRouter([])] });
		const fixture = TestBed.createComponent(ClosedSessionComponent);
		fixture.componentRef.setInput("session", view);
		fixture.detectChanges();
		return fixture.nativeElement as HTMLElement;
	}

	it("shows the title, the questions and a link back to the list", () => {
		const el = render(sessionView({ status: "answered", answers: {} }));
		expect(el.querySelector("h1")?.textContent).toBe("My session");
		expect(el.querySelectorAll(".past")).toHaveLength(2);
		expect(el.querySelector("a")?.getAttribute("href")).toBe("/");
	});

	it("shows the chosen option, its note and the free text of an answered session", () => {
		const el = render(
			sessionView({
				status: "answered",
				answers: {
					choice: { selected: ["b"], text: "", notes: { b: "my note" } },
					free: { selected: [], text: "because" },
				},
			}),
		);
		const [choice, free] = Array.from(el.querySelectorAll(".past-answer"));
		expect(choice?.querySelector(".past-choice")?.textContent).toBe("Option B");
		expect(choice?.textContent).toContain("my note");
		expect(free?.textContent?.trim()).toBe("because");
	});

	it("renders the notes and free text as markdown", () => {
		const el = render(
			sessionView({
				status: "answered",
				answers: {
					choice: { selected: ["a"], text: "", notes: { a: "with `code`" } },
					free: { selected: [], text: "- one\n- two\n\n**bold**" },
				},
			}),
		);
		const [choice, free] = Array.from(el.querySelectorAll(".past-answer"));
		expect(choice?.querySelector(".past-text code")?.textContent).toBe("code");
		expect(free?.querySelectorAll(".past-text li")).toHaveLength(2);
		expect(free?.querySelector(".past-text strong")?.textContent).toBe("bold");
	});

	it("falls back to the option id when the option has disappeared", () => {
		const el = render(sessionView({ status: "answered", answers: { choice: { selected: ["gone"], text: "" } } }));
		expect(el.querySelector(".past-choice")?.textContent).toBe("gone");
	});

	it("flags a question without answer", () => {
		const el = render(sessionView({ status: "answered", answers: {} }));
		expect(el.querySelectorAll(".past-answer")[0]?.textContent).toContain("No answer.");
	});

	it("shows the decline reason and no answers for a declined session", () => {
		const el = render(sessionView({ status: "declined", declineReason: "off topic" }));
		expect(el.querySelector(".notice")?.textContent).toContain("off topic");
		expect(el.querySelector(".past-answer")).toBeNull();
	});

	it("does not show a reason when the decline had none", () => {
		const el = render(sessionView({ status: "declined" }));
		expect(el.querySelector(".notice")?.textContent?.trim()).toBe("You declined to answer");
	});

	it("is read-only", () => {
		const el = render(sessionView({ status: "answered", answers: {} }));
		expect(el.querySelector("textarea, input, button")).toBeNull();
	});
});
