import { ChangeDetectionStrategy, Component, effect, inject } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { MatCardModule } from "@angular/material/card";
import { MatToolbarModule } from "@angular/material/toolbar";
import { RouterLink, RouterOutlet } from "@angular/router";
import { AuthService } from "./core/auth";
import { LiveService } from "./core/live";
import { ThemeService } from "./core/theme";
import { LinkGuard } from "./shared/link-guard/link-guard";

@Component({
	selector: "app-root",
	imports: [RouterOutlet, RouterLink, MatToolbarModule, MatButtonModule, MatCardModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	styleUrl: "./app.scss",
	templateUrl: "./app.html",
})
export class App {
	protected readonly live = inject(LiveService);
	protected readonly auth = inject(AuthService);
	protected readonly theme = inject(ThemeService);

	constructor() {
		inject(LinkGuard).start();
		void this.auth.load();
		// The event stream requires an identified user: it follows the identity (opened on sign-in, closed on sign-out).
		effect(() => {
			if (this.auth.me()) {
				this.live.start();
			} else {
				this.live.stop();
			}
		});
	}
}
