import { TestBed } from "@angular/core/testing";
import { MarkdownFieldComponent, splitBlocks } from "./markdown-field";

describe("splitBlocks", () => {
	it("splits at blank lines", () => {
		expect(splitBlocks("# T\n\npara\nline\n\n\nlast")).toEqual(["# T", "para\nline", "last"]);
	});

	it("keeps a fenced code block whole, blank lines included", () => {
		expect(splitBlocks("a\n\n```\nx\n\ny\n```\n\nb")).toEqual(["a", "```\nx\n\ny\n```", "b"]);
	});

	it("returns no block for an empty text", () => {
		expect(splitBlocks("")).toEqual([]);
	});
});

describe("MarkdownFieldComponent", () => {
	function render(inputs: Record<string, unknown> = {}) {
		const fixture = TestBed.createComponent(MarkdownFieldComponent);
		fixture.componentRef.setInput("value", "");
		for (const [name, value] of Object.entries(inputs)) {
			fixture.componentRef.setInput(name, value);
		}
		const emitted: string[] = [];
		fixture.componentInstance.changed.subscribe((v) => emitted.push(v));
		fixture.detectChanges();
		return { fixture, el: fixture.nativeElement as HTMLElement, emitted };
	}

	const blocks = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>(".block"));
	const press = (node: HTMLElement) => node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

	it("is a plain textarea while empty, with its placeholder", () => {
		const { el } = render({ placeholder: "Write…" });
		expect(el.querySelector("textarea")?.placeholder).toBe("Write…");
		expect(blocks(el)).toHaveLength(0);
	});

	it("emits the raw markdown on every edit", () => {
		const { el, emitted } = render();
		const area = el.querySelector("textarea")!;
		area.value = "**bold**";
		area.dispatchEvent(new Event("input"));
		expect(emitted).toEqual(["**bold**"]);
	});

	it("shows each paragraph rendered as markdown, in the same field", () => {
		const { el } = render({ value: "# Title\n\nsome **bold** text" });
		expect(blocks(el)).toHaveLength(2);
		expect(el.querySelector(".block h1")?.textContent).toBe("Title");
		expect(el.querySelector(".block strong")?.textContent).toBe("bold");
		expect(el.querySelector("textarea")).toBeNull();
	});

	it("shows the raw text of the clicked paragraph and keeps the others rendered", () => {
		const { fixture, el } = render({ value: "# Title\n\nsome **bold** text" });
		press(blocks(el)[1]!);
		fixture.detectChanges();
		expect(el.querySelector("textarea")?.value).toBe("some **bold** text");
		expect(blocks(el)).toHaveLength(1);
		expect(el.querySelector(".block h1")).not.toBeNull();
	});

	it("emits the whole raw text when a paragraph is edited", () => {
		const { fixture, el, emitted } = render({ value: "one\n\ntwo" });
		press(blocks(el)[0]!);
		fixture.detectChanges();
		const area = el.querySelector("textarea")!;
		area.value = "# one";
		area.dispatchEvent(new Event("input"));
		expect(emitted).toEqual(["# one\n\ntwo"]);
	});

	it("renders everything again when the field loses focus", () => {
		const { fixture, el } = render({ value: "one\n\ntwo" });
		press(blocks(el)[0]!);
		fixture.detectChanges();
		el.querySelector("textarea")!.dispatchEvent(new FocusEvent("blur"));
		fixture.detectChanges();
		expect(el.querySelector("textarea")).toBeNull();
		expect(blocks(el)).toHaveLength(2);
	});

	it("shows the label, and the markdown hint only while the field is being edited", () => {
		const { fixture, el } = render({ label: "Other" });
		expect(el.querySelector(".field-label")?.textContent).toBe("Other");
		expect(el.querySelector(".hint")).toBeNull();
		el.querySelector("textarea")!.dispatchEvent(new FocusEvent("focus"));
		fixture.detectChanges();
		expect(el.querySelector(".hint")?.textContent).toBe("Markdown supported");
	});

	it("passes the accessibility attributes to the textarea", () => {
		const { el } = render({ ariaLabel: "Note on A", ariaRequired: true });
		const area = el.querySelector("textarea")!;
		expect(area.getAttribute("aria-label")).toBe("Note on A");
		expect(area.required).toBe(true);
	});
});
