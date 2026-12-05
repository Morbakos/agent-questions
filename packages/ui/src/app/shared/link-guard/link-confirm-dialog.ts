import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { MAT_DIALOG_DATA, MatDialogModule } from "@angular/material/dialog";

/** Asks the user to confirm before leaving for an external address. Closes with `true` to open the link. */
@Component({
	selector: "app-link-confirm-dialog",
	imports: [MatButtonModule, MatDialogModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./link-confirm-dialog.html",
	styleUrl: "./link-confirm-dialog.scss",
})
export class LinkConfirmDialogComponent {
	protected readonly url = inject<string>(MAT_DIALOG_DATA);
}
