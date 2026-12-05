import { TextFieldModule } from "@angular/cdk/text-field";
import {
	ChangeDetectionStrategy,
	Component,
	ElementRef,
	Injector,
	afterNextRender,
	effect,
	inject,
	input,
	output,
	signal,
} from "@angular/core";
import { MarkdownPipe } from "../../../shared/markdown.pipe";

const FENCE = /^\s{0,3}(```|~~~)/;

/** Splits markdown into blocks at blank lines, except inside fenced code. */
export function splitBlocks(text: string): string[] {
	const blocks: string[] = [];
	let current: string[] = [];
	let fenced = false;
	const flush = () => {
		if (current.length > 0) {
			blocks.push(current.join("\n"));
			current = [];
		}
	};
	for (const line of text.split("\n")) {
		if (FENCE.test(line)) {
			fenced = !fenced;
		}
		if (!fenced && line.trim() === "") {
			flush();
			continue;
		}
		current.push(line);
	}
	flush();
	return blocks;
}

/**
 * Free-text field whose content is markdown, edited and displayed in the same box. The text is split into
 * paragraphs (blank-line separated): the one being edited is a raw textarea, the others are shown rendered with the
 * markdown pipe. Click a rendered paragraph (or tab to it) to edit it; leaving the field renders everything. The value
 * is always the raw markdown as typed. Material has no rich-text control, hence this custom field.
 */
@Component({
	selector: "app-markdown-field",
	imports: [TextFieldModule, MarkdownPipe],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./markdown-field.html",
	styleUrl: "./markdown-field.scss",
})
export class MarkdownFieldComponent {
	readonly value = input.required<string>();
	readonly label = input<string | null>(null);
	readonly placeholder = input("");
	readonly rows = input(3);
	readonly ariaLabel = input<string | null>(null);
	readonly ariaLabelledby = input<string | null>(null);
	readonly ariaRequired = input<boolean | null>(null);
	/** Emits the complete new text on every edit. */
	readonly changed = output<string>();

	private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
	private readonly injector = inject(Injector);
	protected readonly blocks = signal<string[]>([""]);
	/** Index of the paragraph being edited, -1 when none. */
	protected readonly active = signal(-1);
	private lastText = "";

	constructor() {
		effect(() => {
			const text = this.value();
			if (text !== this.lastText) {
				this.lastText = text;
				this.blocks.set(this.toBlocks(text));
				this.active.set(-1);
			}
		});
	}

	private toBlocks(text: string): string[] {
		const parts = splitBlocks(text);
		return parts.length > 0 ? parts : [""];
	}

	protected onInput(index: number, event: Event): void {
		const text = (event.target as HTMLTextAreaElement).value;
		this.blocks.update((list) => list.map((block, i) => (i === index ? text : block)));
		const full = this.blocks().join("\n\n");
		this.lastText = full;
		this.changed.emit(full);
	}

	protected activate(target: number): void {
		const current = this.active();
		if (current === target) {
			return;
		}
		let list = this.blocks();
		let next = target;
		if (current >= 0 && current < list.length) {
			const parts = splitBlocks(list[current] ?? "");
			list = [...list.slice(0, current), ...parts, ...list.slice(current + 1)];
			if (target > current) {
				next += parts.length - 1;
			}
		}
		this.blocks.set(list.length > 0 ? list : [""]);
		this.active.set(next);
		afterNextRender(
			() => {
				const area = this.host.querySelector<HTMLTextAreaElement>("textarea[data-active]");
				area?.focus();
				area?.setSelectionRange(area.value.length, area.value.length);
			},
			{ injector: this.injector },
		);
	}

	protected activateLast(event: MouseEvent): void {
		if (event.target === event.currentTarget) {
			event.preventDefault();
			this.activate(this.blocks().length - 1);
		}
	}

	protected onBlur(event: FocusEvent): void {
		if (event.relatedTarget instanceof Node && this.host.contains(event.relatedTarget)) {
			return;
		}
		this.blocks.set(this.toBlocks(this.blocks().join("\n\n")));
		this.active.set(-1);
	}
}
