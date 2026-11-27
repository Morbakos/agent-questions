import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from "@angular/core";
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatFormFieldModule } from "@angular/material/form-field";
import { MatInputModule } from "@angular/material/input";
import { ActivatedRoute, Router } from "@angular/router";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@agent-questions/shared";
import { AccountsApi } from "../../../core/accounts-api";
import { AuthService } from "../../../core/auth";
import { errorMessage } from "../../../core/errors";
import { passwordsMatch } from "../../../core/validators";

/** Page opened from the invitation link: the invitee chooses a password and ends up signed in. */
@Component({
	selector: "app-invite",
	imports: [ReactiveFormsModule, MatButtonModule, MatFormFieldModule, MatInputModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./invite.html",
})
export class InviteComponent implements OnInit {
	private readonly api = inject(AccountsApi);
	private readonly auth = inject(AuthService);
	private readonly router = inject(Router);
	private readonly token = inject(ActivatedRoute).snapshot.paramMap.get("token") ?? "";
	protected readonly minLength = PASSWORD_MIN_LENGTH;
	protected readonly form = inject(NonNullableFormBuilder).group(
		{
			password: [
				"",
				[
					Validators.required,
					Validators.minLength(PASSWORD_MIN_LENGTH),
					Validators.maxLength(PASSWORD_MAX_LENGTH),
				],
			],
			confirm: ["", Validators.required],
		},
		{ validators: passwordsMatch },
	);
	protected readonly username = signal<string | null>(null);
	protected readonly invalid = signal(false);
	protected readonly error = signal<string | null>(null);
	protected readonly busy = signal(false);

	async ngOnInit(): Promise<void> {
		try {
			this.username.set((await this.api.invitation(this.token)).username);
		} catch {
			this.invalid.set(true);
		}
	}

	protected async submit(): Promise<void> {
		if (this.form.invalid || this.busy()) {
			return;
		}
		this.busy.set(true);
		this.error.set(null);
		try {
			await this.auth.acceptInvitation(this.token, this.form.getRawValue().password);
			await this.router.navigateByUrl("/");
		} catch (error) {
			this.error.set(errorMessage(error, "Could not activate the account."));
		} finally {
			this.busy.set(false);
		}
	}
}
