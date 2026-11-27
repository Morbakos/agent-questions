import { TextFieldModule } from "@angular/cdk/text-field";
import { ChangeDetectionStrategy, Component, TemplateRef, inject, viewChild } from "@angular/core";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatDialog, MatDialogModule } from "@angular/material/dialog";
import { MatFormFieldModule } from "@angular/material/form-field";
import { MatInputModule } from "@angular/material/input";
import { SessionState } from "../session-state";

/** "Decline" button that opens a dialog asking for an optional reason, then confirms. */
@Component({
	selector: "app-decline",
	imports: [
		MatButtonModule,
		MatDialogModule,
		MatFormFieldModule,
		MatInputModule,
		ReactiveFormsModule,
		TextFieldModule,
	],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./decline.html",
	styleUrl: "./decline.scss",
})
export class DeclineComponent {
	protected readonly session = inject(SessionState);
	private readonly dialog = inject(MatDialog);

	private readonly dialogTemplate = viewChild.required<TemplateRef<unknown>>("confirmDialog");
	protected readonly reason = new FormControl("", { nonNullable: true });

	protected open(): void {
		this.dialog.open(this.dialogTemplate(), { width: "32rem", maxWidth: "calc(100vw - 2rem)" });
	}

	/** The dialog closes either way: a failure is shown by the page, and the typed reason is kept for the next try. */
	protected async confirm(): Promise<void> {
		this.dialog.closeAll();
		await this.session.decline(this.reason.value);
	}
}
