import { TextFieldModule } from "@angular/cdk/text-field";
import { ChangeDetectionStrategy, Component, input, output, signal } from "@angular/core";
import { MatFormFieldModule } from "@angular/material/form-field";
import { MatInputModule } from "@angular/material/input";
import { MatSlideToggleModule } from "@angular/material/slide-toggle";
import { MarkdownPipe } from "../../../shared/markdown.pipe";

/** Free-text field whose content is markdown: a Material textarea plus a toggle that shows the rendered result. */
@Component({
	selector: "app-markdown-field",
	imports: [MarkdownPipe, MatFormFieldModule, MatInputModule, MatSlideToggleModule, TextFieldModule],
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

	protected readonly preview = signal(false);

	protected onInput(event: Event): void {
		this.changed.emit((event.target as HTMLTextAreaElement).value);
	}
}
