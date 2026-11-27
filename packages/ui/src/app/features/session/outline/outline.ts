import { ChangeDetectionStrategy, Component, computed, inject } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { MatMenuModule } from "@angular/material/menu";
import { MatProgressBarModule } from "@angular/material/progress-bar";
import { SessionState } from "../session-state";

/**
 * Question outline, as a bar stuck to the top of the page (so the questions can use the whole width) with a Material
 * menu: one item per question, ticked once answered, scrolling to it.
 */
@Component({
	selector: "app-outline",
	imports: [MatButtonModule, MatMenuModule, MatProgressBarModule],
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
