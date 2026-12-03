import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { MatProgressBarModule } from "@angular/material/progress-bar";
import { MatSidenavModule } from "@angular/material/sidenav";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { MarkdownPipe } from "../../shared/markdown.pipe";
import { ActionsComponent } from "./actions/actions";
import { ClosedSessionComponent } from "./closed-session/closed-session";
import { OutlineComponent } from "./outline/outline";
import { QuestionComponent } from "./question/question";
import { SessionState } from "./session-state";

/** Page `/s/:id`: the form (or the read-only view of a closed session). All the logic lives in `SessionState`. */
@Component({
	selector: "app-session",
	imports: [
		ActionsComponent,
		ClosedSessionComponent,
		OutlineComponent,
		QuestionComponent,
		RouterLink,
		MatButtonModule,
		MatProgressBarModule,
		MatSidenavModule,
	],
	providers: [SessionState, MarkdownPipe],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./session.html",
	styleUrl: "./session.scss",
})
export class SessionComponent implements OnInit {
	private readonly route = inject(ActivatedRoute);
	protected readonly session = inject(SessionState);

	/** The outline drawer is closed by default so the questions get the whole width. */
	protected readonly outlineOpen = signal(false);

	private readonly markdownPipe = inject(MarkdownPipe);
	protected readonly answerSentToAgent = computed(() =>
		this.markdownPipe.transform(
			`In case the agent did not receive your answers, ask him to get your answers with the following \`session_id\` : \`${this.session.session()!.id}\``,
		),
	);

	ngOnInit(): void {
		void this.session.init(this.route.snapshot.paramMap.get("id") ?? "");
	}
}
