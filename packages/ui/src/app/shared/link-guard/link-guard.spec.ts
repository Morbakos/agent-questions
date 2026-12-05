import { OverlayContainer } from "@angular/cdk/overlay";
import { ApplicationRef } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { LinkGuard } from "./link-guard";

describe("LinkGuard", () => {
	let open: ReturnType<typeof vi.spyOn>;
	let anchors: HTMLAnchorElement[];

	beforeEach(() => {
		open = vi.spyOn(window, "open").mockReturnValue(null);
		anchors = [];
		TestBed.inject(LinkGuard).start();
	});

	afterEach(() => {
		anchors.forEach((a) => a.remove());
		TestBed.inject(OverlayContainer).ngOnDestroy();
		open.mockRestore();
	});

	const link = (href: string) => {
		const anchor = document.createElement("a");
		anchor.href = href;
		anchor.target = "_blank";
		anchor.textContent = "link";
		document.body.append(anchor);
		anchors.push(anchor);
		return anchor;
	};
	const overlay = () => TestBed.inject(OverlayContainer).getContainerElement();
	const settle = async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
		await TestBed.inject(ApplicationRef).whenStable();
	};
	const dialogButton = (text: string) =>
		Array.from(overlay().querySelectorAll("button")).find((b) => b.textContent?.includes(text));

	it("asks for confirmation before following an external link, and does not follow it yet", async () => {
		const event = new MouseEvent("click", { bubbles: true, cancelable: true });
		link("https://example.com/page").dispatchEvent(event);
		await settle();
		expect(event.defaultPrevented).toBe(true);
		expect(overlay().textContent).toContain("https://example.com/page");
		expect(open).not.toHaveBeenCalled();
	});

	it("opens the link in a new tab, without opener, once confirmed", async () => {
		link("https://example.com/page").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
		await settle();
		dialogButton("Open link")!.click();
		await vi.waitFor(() =>
			expect(open).toHaveBeenCalledWith("https://example.com/page", "_blank", "noopener,noreferrer"),
		);
	});

	it("does nothing when cancelled", async () => {
		link("https://example.com/").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
		await settle();
		dialogButton("Cancel")!.click();
		await settle();
		expect(open).not.toHaveBeenCalled();
	});

	it("also guards a middle click", async () => {
		const event = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
		link("https://example.com/").dispatchEvent(event);
		await settle();
		expect(event.defaultPrevented).toBe(true);
		expect(overlay().textContent).toContain("Open an external link?");
	});

	it("guards other schemes such as mailto", async () => {
		const event = new MouseEvent("click", { bubbles: true, cancelable: true });
		link("mailto:someone@example.com").dispatchEvent(event);
		await settle();
		expect(event.defaultPrevented).toBe(true);
	});

	it("leaves same-origin links alone", async () => {
		const event = new MouseEvent("click", { bubbles: true, cancelable: true });
		link("/s/abc").dispatchEvent(event);
		await settle();
		expect(event.defaultPrevented).toBe(false);
		expect(overlay().textContent).not.toContain("external link");
	});
});
