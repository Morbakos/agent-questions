import { HttpErrorResponse } from "@angular/common/http";
import { DatePipe } from "@angular/common";
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, signal } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { MatListModule } from "@angular/material/list";
import { MatProgressBarModule } from "@angular/material/progress-bar";
import { RouterLink } from "@angular/router";
import type { DocumentSummary, SessionSummary } from "@agent-questions/shared";
import { ApiService } from "../../core/api";

/** Refresh interval of the pending questions list. */
export const REFRESH_MS = 5000;

/** Home page: pending sessions (polled every `REFRESH_MS`) and the paginated history of closed ones. */
@Component({
	selector: "app-home",
	imports: [RouterLink, DatePipe, MatButtonModule, MatListModule, MatProgressBarModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	styleUrl: "./home.scss",
	templateUrl: "./home.html",
})
export class HomeComponent implements OnInit {
	private api = inject(ApiService);
	private destroyRef = inject(DestroyRef);
	readonly sessions = signal<SessionSummary[]>([]);
	/** Open documents (the agent shared a text with questions inside it). */
	readonly documents = signal<DocumentSummary[]>([]);
	readonly history = signal<SessionSummary[]>([]);
	/** Cursor of the next history page; `null` when there are no more. */
	readonly nextBefore = signal<string | null>(null);
	/** True as soon as the list has been loaded once: before that, "no question" would be wrong. */
	readonly loaded = signal(false);
	readonly error = signal<string | null>(null);
	private loading = false;

	/** Ids of the pending questions at the last tick: a change signals a closure to reload. */
	private pendingKey: string | null = null;

	ngOnInit() {
		const load = () => {
			// No new request while the previous one has not come back, nor for a hidden tab.
			if (this.loading || (this.loaded() && document.visibilityState === "hidden")) {
				return Promise.resolve();
			}
			this.loading = true;
			// Documents are a bonus on this page: a failure there never hides the questions.
			void this.api.listDocuments().then(
				(d) => this.documents.set(d),
				() => undefined,
			);
			return this.api
				.list()
				.then(
					(l) => {
						this.sessions.set(l);
						this.loaded.set(true);
						this.error.set(null);
						const key = l.map((s) => s.id).join(",");
						if (key === this.pendingKey) {
							return;
						}
						const first = this.pendingKey === null;
						// Remembered after loading: on failure, the next tick retries (silently: the list
						// of pending questions, for its part, is already up to date).
						return this.refreshHistory(first)
							.then(() => {
								this.pendingKey = key;
							})
							.catch(() => undefined);
					},
					(error: unknown) => {
						// Retry on the next tick; meanwhile, say so rather than display an empty list.
						this.error.set(
							error instanceof HttpErrorResponse && error.status
								? `HTTP ${error.status}`
								: "serveur injoignable",
						);
					},
				)
				.finally(() => (this.loading = false));
		};
		void load();
		const timer = setInterval(load, REFRESH_MS);
		this.destroyRef.onDestroy(() => clearInterval(timer));
	}

	/** Reloads the first page. Pages already loaded are kept: only the new entries are added at the top. */
	private async refreshHistory(first: boolean): Promise<void> {
		const page = await this.api.history();
		const known = new Set(this.history().map((s) => s.id));
		this.history.update((cur) => [...page.items.filter((s) => !known.has(s.id)), ...cur]);
		if (first) {
			this.nextBefore.set(page.nextBefore);
		}
	}

	async loadMore(): Promise<void> {
		const before = this.nextBefore();
		if (before === null) {
			return;
		}
		try {
			const page = await this.api.history(before);
			const known = new Set(this.history().map((s) => s.id));
			this.history.update((cur) => [...cur, ...page.items.filter((s) => !known.has(s.id))]);
			this.nextBefore.set(page.nextBefore);
		} catch {
			/* the button stays displayed: the user can retry */
		}
	}
}
