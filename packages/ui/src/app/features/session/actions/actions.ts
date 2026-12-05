import { DatePipe } from "@angular/common";
import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { DeclineComponent } from "../decline/decline";
import { SessionState } from "../session-state";

/** Sticky footer of the form: send, draft status, decline and errors. */
@Component({
	selector: "app-actions",
	imports: [DeclineComponent, DatePipe, MatButtonModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./actions.html",
	styleUrl: "./actions.scss",
})
export class ActionsComponent {
	protected readonly session = inject(SessionState);
}
