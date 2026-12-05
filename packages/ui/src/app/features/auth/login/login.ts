import { ChangeDetectionStrategy, Component, inject, signal } from "@angular/core";
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatFormFieldModule } from "@angular/material/form-field";
import { MatInputModule } from "@angular/material/input";
import { Router } from "@angular/router";
import { AuthService, safeReturnUrl } from "../../../core/auth";
import { errorMessage } from "../../../core/errors";

@Component({
	selector: "app-login",
	imports: [ReactiveFormsModule, MatButtonModule, MatFormFieldModule, MatInputModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./login.html",
})
export class LoginComponent {
	private readonly auth = inject(AuthService);
	private readonly router = inject(Router);
	protected readonly form = inject(NonNullableFormBuilder).group({
		username: ["", Validators.required],
		password: ["", Validators.required],
	});
	protected readonly error = signal<string | null>(null);
	protected readonly busy = signal(false);

	protected async submit(): Promise<void> {
		if (this.form.invalid || this.busy()) {
			return;
		}
		this.busy.set(true);
		this.error.set(null);
		try {
			const { username, password } = this.form.getRawValue();
			await this.auth.login(username, password);
			await this.router.navigateByUrl(
				safeReturnUrl(this.router.parseUrl(this.router.url).queryParams["returnUrl"]),
			);
		} catch (error) {
			this.error.set(errorMessage(error, "Could not sign in."));
		} finally {
			this.busy.set(false);
		}
	}
}
