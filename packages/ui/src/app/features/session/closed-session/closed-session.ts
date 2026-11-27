import { ChangeDetectionStrategy, Component, input } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { RouterLink } from "@angular/router";
import type { Answer, Question, SessionView } from "@agent-questions/shared";
import { MarkdownPipe } from "../../../shared/markdown.pipe";

/** Read-only view of a session that is already closed (answered or declined). */
@Component({
	selector: "app-closed-session",
	imports: [RouterLink, MarkdownPipe, MatButtonModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./closed-session.html",
	styleUrl: "./closed-session.scss",
})
export class ClosedSessionComponent {
	readonly session = input.required<SessionView>();

	/** Selected options with their note (the id if the option has disappeared since a modification of the questions). */
	protected chosenOptions(q: Question, a: Answer | undefined): { id: string; label: string; note: string }[] {
		return (a?.selected ?? []).map((id) => ({
			id,
			label: q.options?.find((o) => o.id === id)?.label ?? id,
			note: a?.notes?.[id] ?? "",
		}));
	}
}
