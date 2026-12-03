import { ChangeDetectionStrategy, Component, computed, inject } from "@angular/core";
import { MatListModule } from "@angular/material/list";
import { MatProgressBarModule } from "@angular/material/progress-bar";
import { SessionState } from "../session-state";

/**
 * Question outline, shown in the side drawer of the session page: progress, then one entry per question (ticked once
 * answered) that scrolls to it.
 */
@Component({
	selector: "app-outline",
	imports: [MatListModule, MatProgressBarModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./outline.html",
	styleUrl: "./outline.scss",
})
export class OutlineComponent {
	protected readonly session = inject(SessionState);

	protected readonly percent = computed(() => {
		const total = this.session.session()?.questions.length ?? 0;
		return total === 0 ? 0 : (this.session.doneCount() / total) * 100;
	});

	protected scrollTo(questionId: string): void {
		const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
		document
			.getElementById("q-" + questionId)
			?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
	}
}
