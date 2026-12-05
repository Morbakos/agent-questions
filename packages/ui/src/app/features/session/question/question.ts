import { NgTemplateOutlet } from "@angular/common";
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { MatCheckboxModule } from "@angular/material/checkbox";
import { MatChipsModule } from "@angular/material/chips";
import { MatExpansionModule } from "@angular/material/expansion";
import { MatRadioModule } from "@angular/material/radio";
import { type Answer, type Question, allowsNotes, allowsOther, isRequired } from "@agent-questions/shared";
import { MarkdownPipe } from "../../../shared/markdown.pipe";
import { MarkdownFieldComponent } from "../markdown-field/markdown-field";

/** Renders one question and edits its answer. Stateless about the answer: it emits a new `Answer` through `changed`. */
@Component({
	selector: "app-question",
	imports: [
		MarkdownPipe,
		MarkdownFieldComponent,
		MatButtonModule,
		MatCheckboxModule,
		MatChipsModule,
		MatExpansionModule,
		MatRadioModule,
		NgTemplateOutlet,
	],
	changeDetection: ChangeDetectionStrategy.OnPush,
	styleUrl: "./question.scss",
	templateUrl: "./question.html",
})
export class QuestionComponent {
	readonly question = input.required<Question>();
	readonly answer = input.required<Answer>();
	/** Emits the complete new answer (never a patch) on every edit. */
	readonly changed = output<Answer>();
	protected readonly required = computed(() => isRequired(this.question()));
	protected readonly allowOther = computed(() => allowsOther(this.question()));
	protected readonly allowNotes = computed(() => allowsNotes(this.question()));
	private readonly opened = signal<ReadonlySet<string>>(new Set());

	isOn(id: string): boolean {
		return this.answer().selected.includes(id);
	}

	noteOf(id: string): string {
		return this.answer().notes?.[id] ?? "";
	}

	/** The note field is open as soon as it is requested or a note already exists. */
	noteOpen(id: string): boolean {
		return this.opened().has(id) || this.noteOf(id) !== "";
	}

	openNote(id: string) {
		this.opened.update((ids) => new Set(ids).add(id));
	}

	setNote(id: string, text: string) {
		const a = this.answer();
		this.changed.emit({ ...a, notes: { ...a.notes, [id]: text } });
	}

	/** An unchecked option loses its note: the server rejects a note without a selected option. */
	toggle(id: string) {
		const a = this.answer();
		if (this.question().type === "single") {
			this.opened.set(new Set());
			this.changed.emit({ selected: [id], text: "", notes: {} });
		} else if (a.selected.includes(id)) {
			const notes = Object.fromEntries(Object.entries(a.notes ?? {}).filter(([key]) => key !== id));
			this.opened.update((ids) => new Set([...ids].filter((x) => x !== id)));
			this.changed.emit({ ...a, selected: a.selected.filter((x) => x !== id), notes });
		} else {
			this.changed.emit({ ...a, selected: [...a.selected, id] });
		}
	}

	setText(text: string) {
		this.changed.emit({ ...this.answer(), text });
	}

	/** On a single-choice question, typing in the "Other" field deselects the options (the two are mutually exclusive). */
	setOther(text: string) {
		const a = this.answer();
		this.changed.emit(this.question().type === "single" && text.trim() ? { selected: [], text } : { ...a, text });
	}
}
