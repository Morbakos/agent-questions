import { HttpClient, HttpParams } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type {
	AdminSessionPage,
	AdminSessionView,
	Answers,
	CommentInput,
	DocumentCommentView,
	DocumentSendResult,
	DocumentSummary,
	DocumentView,
	SessionHistory,
	SessionSummary,
	SessionView,
} from "@agent-questions/shared";

/**
 * Client of the session API (`/api/sessions`), typed with the contract of `@agent-questions/shared/views`. Methods
 * return promises and reject with `HttpErrorResponse` (see `errorMessage`); the server only returns the signed-in
 * user's own sessions, except for the `admin*` calls (read-only supervision).
 */
@Injectable({ providedIn: "root" })
export class ApiService {
	private http = inject(HttpClient);

	/** Pending sessions of the user, most recent first. */
	list() {
		return firstValueFrom(this.http.get<SessionSummary[]>("/api/sessions"));
	}
	/** History page; `before` is the `nextBefore` cursor of the previous page. */
	history(before?: string) {
		let params = new HttpParams();
		if (before !== undefined) {
			params = params.set("before", before);
		}
		return firstValueFrom(this.http.get<SessionHistory>("/api/sessions/history", { params }));
	}
	/** Supervision (admin): all sessions, read-only. */
	adminSessions(before?: string) {
		let params = new HttpParams();
		if (before !== undefined) {
			params = params.set("before", before);
		}
		return firstValueFrom(this.http.get<AdminSessionPage>("/api/admin/sessions", { params }));
	}
	adminSession(id: string) {
		return firstValueFrom(this.http.get<AdminSessionView>(`/api/admin/sessions/${id}`));
	}
	get(id: string) {
		return firstValueFrom(this.http.get<SessionView>(`/api/sessions/${id}`));
	}
	/** Stores the unsent form state; rejected with 409 once the session is closed. */
	saveDraft(id: string, draft: Answers) {
		return firstValueFrom(this.http.put(`/api/sessions/${id}/draft`, draft));
	}
	/** Sends the final answers; rejected with 422 (error list in `details`) if they do not validate, 409 if closed. */
	submit(id: string, answers: Answers) {
		return firstValueFrom(this.http.post(`/api/sessions/${id}/answers`, answers));
	}
	decline(id: string, reason: string) {
		return firstValueFrom(this.http.post(`/api/sessions/${id}/decline`, { reason }));
	}

	/** Open documents of the user (or the closed ones), most recently updated first. */
	listDocuments(status: "open" | "closed" = "open") {
		return firstValueFrom(this.http.get<DocumentSummary[]>("/api/documents", { params: { status } }));
	}
	getDocument(id: string) {
		return firstValueFrom(this.http.get<DocumentView>(`/api/documents/${id}`));
	}
	/** Stores the unsent form state; no event for the agent. Rejected with 409 once the document is closed. */
	saveDocumentDraft(id: string, draft: Answers) {
		return firstValueFrom(this.http.put(`/api/documents/${id}/draft`, draft));
	}
	/** "Send to agent": confirms every changed draft at once. 422 (error list in `details`) if one is invalid. */
	sendDocument(id: string) {
		return firstValueFrom(this.http.post<DocumentSendResult>(`/api/documents/${id}/send`, {}));
	}
	addComment(id: string, comment: CommentInput) {
		return firstValueFrom(this.http.post<DocumentCommentView>(`/api/documents/${id}/comments`, comment));
	}
	setCommentResolved(id: string, commentId: string, resolved: boolean) {
		return firstValueFrom(this.http.patch(`/api/documents/${id}/comments/${commentId}`, { resolved }));
	}
	closeDocument(id: string) {
		return firstValueFrom(this.http.post(`/api/documents/${id}/close`, {}));
	}
	reopenDocument(id: string) {
		return firstValueFrom(this.http.post(`/api/documents/${id}/reopen`, {}));
	}
	/** The document as markdown with the confirmed answers in place. */
	exportDocument(id: string) {
		return firstValueFrom(this.http.get(`/api/documents/${id}/export.md`, { responseType: "text" }));
	}
}
