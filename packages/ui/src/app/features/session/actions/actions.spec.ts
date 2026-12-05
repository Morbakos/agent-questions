import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { button } from "../../../../testing/dom";
import { SessionState } from "../session-state";
import { ActionsComponent } from "./actions";

describe("ActionsComponent", () => {
	const state = {
		canSubmit: signal(true),
		sending: signal(false),
		pendingUpdate: signal<unknown>(null),
		missing: signal(0),
		draftFailed: signal(false),
		savedAt: signal<Date | null>(null),
		error: signal<string | null>(null),
		declineSending: signal(false),
		submit: vi.fn(),
	};

	beforeEach(() => {
		state.canSubmit.set(true);
		state.sending.set(false);
		state.pendingUpdate.set(null);
		state.missing.set(0);
		state.draftFailed.set(false);
		state.savedAt.set(null);
		state.error.set(null);
		state.submit.mockReset();
		TestBed.configureTestingModule({ providers: [{ provide: SessionState, useValue: state }] });
	});

	function render() {
		const fixture = TestBed.createComponent(ActionsComponent);
		fixture.detectChanges();
		return { fixture, el: fixture.nativeElement as HTMLElement };
	}

	it("submits when the button is clicked", () => {
		const { el } = render();
		button(el, "Send to the agent")!.click();
		expect(state.submit).toHaveBeenCalledOnce();
	});

	it("disables the button when submission is not allowed", () => {
		state.canSubmit.set(false);
		const { el } = render();
		expect(button(el, "Send to the agent")?.disabled).toBe(true);
	});

	it("disables the button and says so while sending", () => {
		state.sending.set(true);
		const { el } = render();
		expect(button(el, "Sending…")?.disabled).toBe(true);
	});

	it("counts the missing required answers", () => {
		state.missing.set(2);
		const { el } = render();
		expect(el.textContent).toContain("2 required answer(s) missing");
	});

	it("explains why sending is paused when the agent changed the questions", () => {
		state.pendingUpdate.set({});
		const { el } = render();
		expect(el.textContent).toContain("Sending paused");
	});

	it("shows when the draft was saved", () => {
		state.savedAt.set(new Date(2026, 9, 28, 14, 5));
		const { el } = render();
		expect(el.textContent).toContain("Draft saved at 14:05");
	});

	it("warns when the draft could not be saved", () => {
		state.savedAt.set(new Date());
		state.draftFailed.set(true);
		const { el } = render();
		expect(el.textContent).toContain("Draft not saved");
		expect(el.textContent).not.toContain("Draft saved at");
	});

	it("shows the error as an alert", () => {
		state.error.set("Sending failed.");
		const { el } = render();
		expect(el.querySelector("[role=alert]")?.textContent).toContain("Sending failed.");
	});

	it("embeds the decline control", () => {
		const { el } = render();
		expect(button(el, "Decline")).toBeDefined();
	});
});
