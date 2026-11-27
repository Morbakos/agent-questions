import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { MatCardModule } from "@angular/material/card";
import { ActivatedRoute, RouterLink } from "@angular/router";
import type { AdminSessionView, Answer, Question } from "@agent-questions/shared";
import { ApiService } from "../../../core/api";
import { errorMessage } from "../../../core/errors";
import { MarkdownPipe } from "../../../shared/markdown.pipe";

/** A user's session as seen by an admin: questions and answers, with no way to act. */
@Component({
	selector: "app-admin-session-detail",
	imports: [MarkdownPipe, RouterLink, MatButtonModule, MatCardModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./session-detail.html",
})
export class AdminSessionDetailComponent implements OnInit {
	private readonly api = inject(ApiService);
	private readonly route = inject(ActivatedRoute);
	protected readonly session = signal<AdminSessionView | null>(null);
	protected readonly error = signal<string | null>(null);

	async ngOnInit(): Promise<void> {
		try {
			this.session.set(await this.api.adminSession(this.route.snapshot.paramMap.get("id") ?? ""));
		} catch (error) {
			this.error.set(errorMessage(error, "Session not found."));
		}
	}

	protected stateText(session: AdminSessionView): string {
		if (session.status === "declined") {
			return session.declineReason ? `: declined ("${session.declineReason}").` : ": declined.";
		}
		return session.status === "answered" ? ": answered." : ": awaiting an answer.";
	}

	/** Answer given, or failing that the draft the owner is currently typing. */
	protected answerOf(session: AdminSessionView, question: Question): Answer | undefined {
		return (session.answers ?? session.draft)[question.id];
	}

	protected chosen(question: Question, answer: Answer): { id: string; label: string; note: string }[] {
		return answer.selected.map((id) => ({
			id,
			label: question.options?.find((option) => option.id === id)?.label ?? id,
			note: answer.notes?.[id] ?? "",
		}));
	}
}
