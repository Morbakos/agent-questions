import { DatePipe } from "@angular/common";
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from "@angular/core";
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatCardModule } from "@angular/material/card";
import { MatFormFieldModule } from "@angular/material/form-field";
import { MatInputModule } from "@angular/material/input";
import { MatListModule } from "@angular/material/list";
import {
	PASSWORD_MAX_LENGTH,
	PASSWORD_MIN_LENGTH,
	type ApiTokenSummary,
	type CreatedApiToken,
} from "@agent-questions/shared";
import { AccountsApi } from "../../core/accounts-api";
import { AuthService } from "../../core/auth";
import { errorMessage } from "../../core/errors";
import { passwordsMatch } from "../../core/validators";

/** Account of the signed-in user: password, and personal tokens to connect an MCP client. */
@Component({
	selector: "app-account",
	imports: [
		ReactiveFormsModule,
		DatePipe,
		MatButtonModule,
		MatCardModule,
		MatFormFieldModule,
		MatInputModule,
		MatListModule,
	],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./account.html",
	styleUrl: "./account.scss",
})
export class AccountComponent implements OnInit {
	private readonly api = inject(AccountsApi);
	protected readonly auth = inject(AuthService);
	private readonly fb = inject(NonNullableFormBuilder);
	protected readonly minLength = PASSWORD_MIN_LENGTH;
	protected readonly passwordForm = this.fb.group(
		{
			current: ["", Validators.required],
			next: [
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
	protected readonly tokenForm = this.fb.group({ name: ["", [Validators.required, Validators.maxLength(60)]] });
	protected readonly tokens = signal<ApiTokenSummary[]>([]);
	protected readonly created = signal<CreatedApiToken | null>(null);
	protected readonly passwordMessage = signal<string | null>(null);
	protected readonly passwordFailed = signal(false);
	protected readonly tokenError = signal<string | null>(null);
	protected readonly busy = signal(false);

	async ngOnInit(): Promise<void> {
		await this.refresh();
	}

	private async refresh(): Promise<void> {
		try {
			this.tokens.set(await this.api.tokens());
		} catch (error) {
			this.tokenError.set(errorMessage(error));
		}
	}

	/** Ready-to-paste command; the token is never stored in the browser. */
	protected command(token: string): string {
		return `claude mcp add --transport http agent-questions ${location.origin}/api/mcp --header "Authorization: Bearer ${token}"`;
	}

	protected async changePassword(): Promise<void> {
		if (this.passwordForm.invalid || this.busy()) {
			return;
		}
		this.busy.set(true);
		this.passwordMessage.set(null);
		try {
			const { current, next } = this.passwordForm.getRawValue();
			await this.api.changePassword(current, next);
			this.passwordForm.reset();
			this.passwordFailed.set(false);
			this.passwordMessage.set("Password changed.");
		} catch (error) {
			this.passwordFailed.set(true);
			this.passwordMessage.set(errorMessage(error, "Could not change the password."));
		} finally {
			this.busy.set(false);
		}
	}

	protected async createToken(): Promise<void> {
		if (this.tokenForm.invalid || this.busy()) {
			return;
		}
		this.busy.set(true);
		this.tokenError.set(null);
		try {
			this.created.set(await this.api.createToken(this.tokenForm.getRawValue().name));
			this.tokenForm.reset();
			await this.refresh();
		} catch (error) {
			this.tokenError.set(errorMessage(error, "Could not create the token."));
		} finally {
			this.busy.set(false);
		}
	}

	protected async revoke(token: ApiTokenSummary): Promise<void> {
		this.tokenError.set(null);
		try {
			await this.api.revokeToken(token.id);
			if (this.created()?.id === token.id) {
				this.created.set(null);
			}
			await this.refresh();
		} catch (error) {
			this.tokenError.set(errorMessage(error, "Could not revoke the token."));
		}
	}
}
