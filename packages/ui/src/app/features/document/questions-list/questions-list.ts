import { ChangeDetectionStrategy, Component, input, output } from "@angular/core";
import { MatListModule } from "@angular/material/list";

export type QuestionStatus = "new" | "todo" | "unsent" | "sent";

export interface QuestionEntry {
	id: string;
	label: string;
	status: QuestionStatus;
}

const STATUS_LABEL: Record<QuestionStatus, string> = {
	new: "New: added by the agent",
	todo: "To answer",
	unsent: "Not sent yet",
	sent: "Answered",
};

/** Every question of the document, in reading order, with where it stands: a way back to one the agent just added. */
@Component({
	selector: "app-questions-list",
	imports: [MatListModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	styleUrl: "./questions-list.scss",
	templateUrl: "./questions-list.html",
})
export class QuestionsListComponent {
	readonly entries = input.required<QuestionEntry[]>();
	readonly go = output<string>();

	protected statusLabel(status: QuestionStatus): string {
		return STATUS_LABEL[status];
	}
}
