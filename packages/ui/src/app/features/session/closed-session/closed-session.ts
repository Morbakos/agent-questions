import { ChangeDetectionStrategy, Component, input } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { RouterLink } from "@angular/router";
import type { SessionView } from "@agent-questions/shared";
import { AnsweredQuestionComponent } from "../../../shared/answered-question/answered-question";

/** Read-only view of a session that is already closed (answered or declined). */
@Component({
	selector: "app-closed-session",
	imports: [RouterLink, AnsweredQuestionComponent, MatButtonModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./closed-session.html",
	styleUrl: "./closed-session.scss",
})
export class ClosedSessionComponent {
	readonly session = input.required<SessionView>();
}
