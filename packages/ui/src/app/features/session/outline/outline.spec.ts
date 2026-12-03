import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import type { Question, SessionView } from "@agent-questions/shared";
import { sessionView } from "../../../../testing/fixtures";
import { SessionState } from "../session-state";
import { OutlineComponent } from "./outline";

describe("OutlineComponent", () => {
	const view = signal<SessionView | null>(sessionView());
	const state = {
		session: view,
		done: vi.fn<(q: Question) => boolean>(() => false),
		doneCount: signal(0),
	};

	beforeEach(() => {
		view.set(sessionView());
		state.done.mockReturnValue(false);
		state.doneCount.set(0);
		TestBed.configureTestingModule({ providers: [{ provide: SessionState, useValue: state }] });
	});

	afterEach(() => vi.unstubAllGlobals());

	const links = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLButtonElement>(".outline-link"));

	function render() {
		const fixture = TestBed.createComponent(OutlineComponent);
		fixture.detectChanges();
		return { fixture, el: fixture.nativeElement as HTMLElement };
	}

	it("lists the questions by header, falling back to the id", async () => {
		view.set(
			sessionView({ questions: [sessionView().questions[0]!, { id: "nohead", prompt: "?", type: "text" }] }),
		);
		const { el } = render();
		expect(links(el).map((b) => b.textContent?.replace(/\s+/g, " ").trim())).toEqual(["1 Choice", "2 nohead"]);
	});

	it("ticks the answered questions and shows the progress", async () => {
		state.done.mockImplementation((q) => q.id === "choice");
		state.doneCount.set(1);
		const { el } = render();
		expect(links(el)[0]?.classList.contains("done")).toBe(true);
		expect(links(el)[0]?.textContent).toContain("✓");
		expect(links(el)[1]?.classList.contains("done")).toBe(false);
		expect(el.textContent).toContain("1 of 2 answered");
		expect(el.querySelector("mat-progress-bar")?.getAttribute("aria-valuenow")).toBe("50");
	});

	it("scrolls to the question when its item is clicked", async () => {
		const scrollIntoView = vi.fn();
		const target = document.createElement("div");
		target.id = "q-free";
		target.scrollIntoView = scrollIntoView;
		document.body.append(target);
		vi.stubGlobal("matchMedia", () => ({ matches: false }));
		const { el } = render();

		links(el)[1]!.click();
		expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
		target.remove();
	});

	it("does not animate the scroll when the user prefers reduced motion", async () => {
		const scrollIntoView = vi.fn();
		const target = document.createElement("div");
		target.id = "q-choice";
		target.scrollIntoView = scrollIntoView;
		document.body.append(target);
		vi.stubGlobal("matchMedia", () => ({ matches: true }));
		const { el } = render();

		links(el)[0]!.click();
		expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "start" });
		target.remove();
	});

	it("renders nothing before the session is loaded", async () => {
		view.set(null);
		const { el } = render();
		expect(el.querySelector("nav")).toBeNull();
	});
});
