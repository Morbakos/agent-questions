import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";
import { MatExpansionModule } from "@angular/material/expansion";
import type { Answer, Question } from "@agent-questions/shared";
import { MarkdownPipe } from "../markdown.pipe";

/**
 * Read-only card for one question and the answer given to it: same look as the form, with the chosen options (and
 * their notes) and the free text rendered as markdown. Used by closed sessions and by the admin supervision.
 */
@Component({
	selector: "app-answered-question",
	imports: [MarkdownPipe, MatExpansionModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./answered-question.html",
	styleUrl: "./answered-question.scss",
})
export class AnsweredQuestionComponent {
	readonly question = input.required<Question>();
	readonly answer = input<Answer | undefined>(undefined);
	/** False to show the question alone (no answer yet, nothing to display). */
	readonly showAnswer = input(true);

	/** Selected options with their note (the id if the option has disappeared since a modification of the questions). */
	protected readonly chosen = computed(() => {
		const { options } = this.question();
		const answer = this.answer();
		return (answer?.selected ?? []).map((id) => ({
			id,
			label: options?.find((option) => option.id === id)?.label ?? id,
			note: answer?.notes?.[id] ?? "",
		}));
	});
}
