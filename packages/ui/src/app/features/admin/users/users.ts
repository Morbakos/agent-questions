import { DatePipe } from "@angular/common";
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from "@angular/core";
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatCardModule } from "@angular/material/card";
import { MatCheckboxModule } from "@angular/material/checkbox";
import { MatFormFieldModule } from "@angular/material/form-field";
import { MatInputModule } from "@angular/material/input";
import { MatSelectModule } from "@angular/material/select";
import { MatTableModule } from "@angular/material/table";
import type { Role, UserInvitation, UserSummary } from "@agent-questions/shared";
import { AccountsApi } from "../../../core/accounts-api";
import { AuthService } from "../../../core/auth";
import { errorMessage } from "../../../core/errors";

/** Account administration: create, invite, disable, change role. Finer permissions come later. */
@Component({
	selector: "app-users",
	imports: [
		ReactiveFormsModule,
		DatePipe,
		MatButtonModule,
		MatCardModule,
		MatCheckboxModule,
		MatFormFieldModule,
		MatInputModule,
		MatSelectModule,
		MatTableModule,
	],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./users.html",
	styleUrl: "./users.scss",
})
export class UsersComponent implements OnInit {
	private readonly api = inject(AccountsApi);
	protected readonly auth = inject(AuthService);
	protected readonly form = inject(NonNullableFormBuilder).group({
		username: [
			"",
			[
				Validators.required,
				Validators.minLength(3),
				Validators.maxLength(40),
				Validators.pattern(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
			],
		],
		role: ["member" as Role],
	});
	protected readonly columns = ["username", "role", "status", "created", "actions"];
	protected readonly users = signal<UserSummary[]>([]);
	protected readonly invitation = signal<UserInvitation | null>(null);
	protected readonly error = signal<string | null>(null);
	protected readonly busy = signal(false);
	/** Account whose disabling awaits confirmation, or `null`. */
	protected readonly confirming = signal<string | null>(null);
	/** "Also delete their API tokens" checkbox of the current confirmation. */
	protected readonly revokeTokens = signal(true);

	async ngOnInit(): Promise<void> {
		await this.refresh();
	}

	protected status(user: UserSummary): string {
		if (user.disabled) {
			return "Disabled";
		}
		return user.pending ? "Invitation pending" : "Active";
	}

	private async refresh(): Promise<void> {
		try {
			this.users.set(await this.api.users());
		} catch (error) {
			this.error.set(errorMessage(error));
		}
	}

	/** Runs an admin action, then reloads the list; any error is displayed. */
	private async act(action: () => Promise<unknown>, fallback: string): Promise<boolean> {
		this.busy.set(true);
		this.error.set(null);
		try {
			await action();
			await this.refresh();
			return true;
		} catch (error) {
			this.error.set(errorMessage(error, fallback));
			return false;
		} finally {
			this.busy.set(false);
		}
	}

	protected async create(): Promise<void> {
		if (this.form.invalid) {
			return;
		}
		const { username, role } = this.form.getRawValue();
		this.invitation.set(null);
		const done = await this.act(
			async () => this.invitation.set(await this.api.createUser(username, role)),
			"Could not create the account.",
		);
		if (done) {
			this.form.reset({ username: "", role: "member" });
		}
	}

	protected async reinvite(user: UserSummary): Promise<void> {
		this.invitation.set(null);
		await this.act(
			async () => this.invitation.set(await this.api.reinvite(user.id)),
			"Could not create the invitation.",
		);
	}

	protected async setRole(user: UserSummary, role: Role): Promise<void> {
		await this.act(() => this.api.updateUser(user.id, { role }), "Could not change the role.");
	}

	protected async setDisabled(user: UserSummary, disabled: boolean): Promise<void> {
		await this.act(() => this.api.updateUser(user.id, { disabled }), "Could not update the account.");
	}

	/** Opens the disabling confirmation for this account (token deletion is checked by default). */
	protected askDisable(user: UserSummary): void {
		this.revokeTokens.set(true);
		this.confirming.set(user.id);
	}

	protected async confirmDisable({ id }: UserSummary): Promise<void> {
		const done = await this.act(
			() => this.api.updateUser(id, { disabled: true, revokeTokens: this.revokeTokens() }),
			"Could not update the account.",
		);
		if (done) {
			this.confirming.set(null);
		}
	}
}
