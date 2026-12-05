import { DOCUMENT } from "@angular/common";
import { DestroyRef, Injectable, inject } from "@angular/core";
import { MatDialog } from "@angular/material/dialog";
import { LinkConfirmDialogComponent } from "./link-confirm-dialog";

/**
 * Nothing leaves the app without the user's confirmation: a click on a link to another origin (in the current tab or
 * a new one, with the mouse or the keyboard) is cancelled and a dialog shows the address first. Same-origin links (the
 * router's) are untouched. The links come from agent-written markdown, so they are untrusted.
 */
@Injectable({ providedIn: "root" })
export class LinkGuard {
	private readonly document = inject(DOCUMENT);
	private readonly dialog = inject(MatDialog);
	private readonly destroyRef = inject(DestroyRef);
	private started = false;

	/** Starts listening, once. Capture phase, so nothing else (target="_blank", routers) can act first. */
	start(): void {
		if (this.started) {
			return;
		}
		this.started = true;
		const listeners = new AbortController();
		this.destroyRef.onDestroy(() => listeners.abort());
		const options = { capture: true, signal: listeners.signal };
		this.document.addEventListener("click", (event) => this.guard(event), options);
		// Middle click does not fire `click`.
		this.document.addEventListener("auxclick", (event) => this.guard(event), options);
	}

	private guard(event: MouseEvent): void {
		const anchor = (event.target as Element | null)?.closest?.("a[href]");
		if (!anchor || event.defaultPrevented) {
			return;
		}
		const url = this.externalUrl(anchor.getAttribute("href") ?? "");
		if (url === null) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		this.dialog
			.open<LinkConfirmDialogComponent, string, boolean>(LinkConfirmDialogComponent, {
				data: url,
				width: "32rem",
				maxWidth: "calc(100vw - 2rem)",
			})
			.afterClosed()
			.subscribe((confirmed) => {
				if (confirmed) {
					this.document.defaultView?.open(url, "_blank", "noopener,noreferrer");
				}
			});
	}

	/** The absolute address when the link leaves this origin (including `mailto:` and the like), otherwise null. */
	private externalUrl(href: string): string | null {
		const { location } = this.document.defaultView!;
		try {
			const url = new URL(href, location.href);
			return url.origin === location.origin ? null : url.href;
		} catch {
			return null;
		}
	}
}
