import { OverlayContainer } from "@angular/cdk/overlay";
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

	/** Menu items live in the CDK overlay container, outside the component. */
	const links = () =>
		Array.from(
			TestBed.inject(OverlayContainer).getContainerElement().querySelectorAll<HTMLButtonElement>(".outline-link"),
		);

	async function render({ open = true } = {}) {
		const fixture = TestBed.createComponent(OutlineComponent);
		fixture.detectChanges();
		const el = fixture.nativeElement as HTMLElement;
		const trigger = () => el.querySelector<HTMLButtonElement>(".outline-toggle")!;
		const toggle = async () => {
			trigger().click();
			fixture.detectChanges();
			await fixture.whenStable();
		};
		if (open) {
			await toggle();
		}
		return { fixture, el, trigger, toggle };
	}

	it("lists the questions by header, falling back to the id", async () => {
		view.set(
			sessionView({ questions: [sessionView().questions[0]!, { id: "nohead", prompt: "?", type: "text" }] }),
		);
		await render();
		expect(links().map((b) => b.textContent?.trim())).toEqual(["Choice", "nohead"]);
	});

	it("ticks the answered questions and shows the progress", async () => {
		state.done.mockImplementation((q) => q.id === "choice");
		state.doneCount.set(1);
		const { el } = await render();
		expect(links()[0]?.classList.contains("done")).toBe(true);
		expect(links()[0]?.textContent).toContain("✓");
		expect(links()[1]?.classList.contains("done")).toBe(false);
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
		await render();

		links()[1]!.click();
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
		await render();

		links()[0]!.click();
		expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "start" });
		target.remove();
	});

	it("is closed by default but still shows the progress", async () => {
		const { el, trigger } = await render({ open: false });
		expect(links()).toHaveLength(0);
		expect(trigger().getAttribute("aria-expanded")).toBe("false");
		expect(el.textContent).toContain("0 of 2 answered");
	});

	it("opens the menu from the trigger", async () => {
		const { trigger, toggle } = await render({ open: false });
		expect(trigger().getAttribute("aria-haspopup")).toBe("menu");
		await toggle();
		expect(trigger().getAttribute("aria-expanded")).toBe("true");
	});

	it("closes the menu after an item is used", async () => {
		vi.stubGlobal("matchMedia", () => ({ matches: false }));
		const { fixture, trigger } = await render();
		links()[0]!.click();
		fixture.detectChanges();
		await fixture.whenStable();
		expect(trigger().getAttribute("aria-expanded")).toBe("false");
	});

	it("renders nothing before the session is loaded", async () => {
		view.set(null);
		const { el } = await render({ open: false });
		expect(el.querySelector("nav")).toBeNull();
	});
});
