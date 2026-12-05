import { DatePipe } from "@angular/common";
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { MatTableModule } from "@angular/material/table";
import { RouterLink } from "@angular/router";
import type { AdminSessionSummary, Status } from "@agent-questions/shared";
import { ApiService } from "../../../core/api";
import { errorMessage } from "../../../core/errors";

const STATUS: Record<Status, string> = { pending: "Pending", answered: "Answered", declined: "Declined" };

/** Supervision: all sessions of all users, read-only (the admin does not answer in their place). */
@Component({
	selector: "app-admin-sessions",
	imports: [DatePipe, RouterLink, MatButtonModule, MatTableModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: "./sessions.html",
})
export class AdminSessionsComponent implements OnInit {
	private readonly api = inject(ApiService);
	protected readonly columns = ["title", "owner", "status", "created"];
	protected readonly sessions = signal<AdminSessionSummary[]>([]);
	protected readonly next = signal<string | null>(null);
	protected readonly error = signal<string | null>(null);
	protected readonly busy = signal(false);
	protected readonly loaded = signal(false);

	ngOnInit(): Promise<void> {
		return this.more();
	}

	protected label(status: Status): string {
		return STATUS[status];
	}

	protected async more(): Promise<void> {
		this.busy.set(true);
		this.error.set(null);
		try {
			const before = this.next() ?? undefined;
			const page = await this.api.adminSessions(before);
			this.sessions.update((current) => {
				const known = new Set(current.map((session) => session.id));
				return [...current, ...page.items.filter((session) => !known.has(session.id))];
			});
			this.next.set(page.nextBefore);
			this.loaded.set(true);
		} catch (error) {
			this.error.set(errorMessage(error));
		} finally {
			this.busy.set(false);
		}
	}
}
