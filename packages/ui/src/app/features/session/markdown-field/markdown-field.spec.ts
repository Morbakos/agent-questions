import { TestBed } from "@angular/core/testing";
import { MarkdownFieldComponent } from "./markdown-field";

describe("MarkdownFieldComponent", () => {
	function render(value: string) {
		const fixture = TestBed.createComponent(MarkdownFieldComponent);
		fixture.componentRef.setInput("value", value);
		const emitted: string[] = [];
		fixture.componentInstance.changed.subscribe((v) => emitted.push(v));
		fixture.detectChanges();
		const el = fixture.nativeElement as HTMLElement;
		const toggle = () => el.querySelector<HTMLButtonElement>("mat-slide-toggle button");
		const flip = async () => {
			toggle()!.click();
			fixture.detectChanges();
			await fixture.whenStable();
		};
		return { fixture, el, emitted, toggle, flip };
	}

	it("emits the text on every edit", () => {
		const { el, emitted } = render("");
		const area = el.querySelector("textarea")!;
		area.value = "**bold**";
		area.dispatchEvent(new Event("input"));
		expect(emitted).toEqual(["**bold**"]);
	});

	it("is a Material outlined field, with an optional label", () => {
		const fixture = TestBed.createComponent(MarkdownFieldComponent);
		fixture.componentRef.setInput("value", "");
		fixture.componentRef.setInput("label", "Other");
		fixture.detectChanges();
		const el = fixture.nativeElement as HTMLElement;
		expect(el.querySelector("mat-form-field textarea[matInput]")).not.toBeNull();
		expect(el.querySelector("mat-label")?.textContent).toBe("Other");
	});

	it("offers no preview while the field is empty", () => {
		const { toggle } = render("  ");
		expect(toggle()).toBeNull();
	});

	it("shows the rendered markdown on demand, then hides it", async () => {
		const { el, flip } = render("some **bold** text\n\n- one\n- two");
		expect(el.querySelector(".preview")).toBeNull();

		await flip();
		expect(el.querySelector(".preview strong")?.textContent).toBe("bold");
		expect(el.querySelectorAll(".preview li")).toHaveLength(2);

		await flip();
		expect(el.querySelector(".preview")).toBeNull();
	});

	it("keeps the preview in sync with the value", async () => {
		const { fixture, el, flip } = render("a");
		await flip();
		fixture.componentRef.setInput("value", "`code`");
		fixture.detectChanges();
		expect(el.querySelector(".preview code")?.textContent).toBe("code");
	});

	it("passes the accessibility attributes to the textarea", () => {
		const fixture = TestBed.createComponent(MarkdownFieldComponent);
		fixture.componentRef.setInput("value", "");
		fixture.componentRef.setInput("ariaLabel", "Note on A");
		fixture.componentRef.setInput("ariaRequired", true);
		fixture.detectChanges();
		const area = (fixture.nativeElement as HTMLElement).querySelector("textarea")!;
		expect(area.getAttribute("aria-label")).toBe("Note on A");
		expect(area.getAttribute("aria-required")).toBe("true");
	});
});
