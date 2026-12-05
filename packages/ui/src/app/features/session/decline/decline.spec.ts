import { OverlayContainer } from "@angular/cdk/overlay";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { button } from "../../../../testing/dom";
import { SessionState } from "../session-state";
import { DeclineComponent } from "./decline";

describe("DeclineComponent", () => {
	const state = { declineSending: signal(false), decline: vi.fn() };

	beforeEach(() => {
		state.declineSending.set(false);
		state.decline.mockReset();
		TestBed.configureTestingModule({ providers: [{ provide: SessionState, useValue: state }] });
	});

	async function render() {
		const fixture = TestBed.createComponent(DeclineComponent);
		fixture.detectChanges();
		const el = fixture.nativeElement as HTMLElement;
		/** The dialog lives in the CDK overlay container, outside the component. */
		const overlay = TestBed.inject(OverlayContainer).getContainerElement();
		const settle = async () => {
			fixture.detectChanges();
			await fixture.whenStable();
		};
		const click = async (root: HTMLElement, text: string) => {
			button(root, text).click();
			await settle();
		};
		const dialog = () => overlay.querySelector("mat-dialog-container");
		return { fixture, el, overlay, click, settle, dialog };
	}

	it("only shows the Decline button at first", async () => {
		const { el, dialog } = await render();
		expect(button(el, "Decline")).toBeDefined();
		expect(dialog()).toBeNull();
	});

	it("opens a dialog asking for an optional reason, then sends it on confirmation", async () => {
		const { el, overlay, click, settle } = await render();
		await click(el, "Decline");
		expect(overlay.textContent).toContain("Why not answer? (optional)");

		const reason = overlay.querySelector<HTMLTextAreaElement>("textarea")!;
		reason.value = "off topic";
		reason.dispatchEvent(new Event("input"));
		await settle();

		await click(overlay, "Confirm decline");
		expect(state.decline).toHaveBeenCalledWith("off topic");
	});

	it("sends an empty reason when none is typed", async () => {
		const { el, overlay, click } = await render();
		await click(el, "Decline");
		await click(overlay, "Confirm decline");
		expect(state.decline).toHaveBeenCalledWith("");
	});

	it("does not decline when the dialog is cancelled", async () => {
		const { el, overlay, click } = await render();
		await click(el, "Decline");
		await click(overlay, "Cancel");
		expect(state.decline).not.toHaveBeenCalled();
		expect(button(el, "Decline")).toBeDefined();
	});

	it("disables the confirmation while the decline is being sent", async () => {
		state.declineSending.set(true);
		const { el, overlay, click } = await render();
		await click(el, "Decline");
		expect(button(overlay, "Confirm decline").disabled).toBe(true);
	});
});
