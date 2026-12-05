import { Body, Controller, Get, Header, HttpCode, Inject, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { z } from "zod";
import {
	AnswersSchema,
	CommentInputSchema,
	type DocumentCommentView,
	type DocumentSendResult,
	type DocumentSummary,
	type DocumentView,
} from "@agent-questions/shared";
import { CurrentPrincipal } from "@app/auth/api/current-principal.js";
import { SessionOnly } from "@app/auth/api/session-only.decorator.js";
import type { Principal } from "@app/auth/domain/principal.js";
import { DocumentsService } from "@app/documents/documents.service.js";
import { renderDocument } from "@app/documents/domain/render-document.js";
import { HttpError } from "@app/http/http-error.js";
import { commentView, documentSummary, documentView } from "./views.js";

const ResolvedSchema = z.object({ resolved: z.boolean() });

/** A user's UI sees only their own documents: the owner comes from the authenticated principal. */
@SessionOnly()
@Controller("documents")
export class DocumentsController {
	constructor(@Inject(DocumentsService) private readonly documents: DocumentsService) {}

	/** The user's documents with this status (`open` by default), most recently updated first. */
	@Get()
	async list(@CurrentPrincipal() principal: Principal, @Query("status") status?: string): Promise<DocumentSummary[]> {
		if (status !== undefined && status !== "open" && status !== "closed") {
			throw new HttpError(400, "status must be open or closed");
		}
		return (await this.documents.list(principal.userId, status ?? "open")).map(documentSummary);
	}

	@Get(":id")
	async get(@CurrentPrincipal() principal: Principal, @Param("id") id: string): Promise<DocumentView> {
		const document = await this.documents.get(principal.userId, id);
		if (!document) {
			throw new HttpError(404, "Document not found");
		}
		return documentView(document, await this.documents.listComments(principal.userId, id));
	}

	/** The document as markdown with the confirmed answers in place: the user's copy to paste anywhere. */
	@Get(":id/export.md")
	@Header("Content-Type", "text/markdown; charset=utf-8")
	async exportMarkdown(@CurrentPrincipal() principal: Principal, @Param("id") id: string): Promise<string> {
		const document = await this.documents.get(principal.userId, id);
		if (!document) {
			throw new HttpError(404, "Document not found");
		}
		return renderDocument(document);
	}

	@Put(":id/draft")
	async saveDraft(@CurrentPrincipal() principal: Principal, @Param("id") id: string, @Body() body: unknown) {
		const parsed = AnswersSchema.safeParse(body);
		if (!parsed.success) {
			throw new HttpError(400, "Invalid draft");
		}
		await this.documents.saveDraft(principal.userId, id, parsed.data);
		return { ok: true };
	}

	/** "Send to agent": confirms every changed draft at once. */
	@HttpCode(200)
	@Post(":id/send")
	async send(@CurrentPrincipal() principal: Principal, @Param("id") id: string): Promise<DocumentSendResult> {
		const { events } = await this.documents.send(principal.userId, id);
		return { sent: events.length };
	}

	@Post(":id/comments")
	async addComment(
		@CurrentPrincipal() principal: Principal,
		@Param("id") id: string,
		@Body() body: unknown,
	): Promise<DocumentCommentView> {
		const parsed = CommentInputSchema.safeParse(body);
		if (!parsed.success) {
			throw new HttpError(400, "Invalid comment");
		}
		return commentView(await this.documents.addComment(principal.userId, id, parsed.data));
	}

	@Patch(":id/comments/:commentId")
	async setResolved(
		@CurrentPrincipal() principal: Principal,
		@Param("id") id: string,
		@Param("commentId") commentId: string,
		@Body() body: unknown,
	) {
		const parsed = ResolvedSchema.safeParse(body);
		if (!parsed.success) {
			throw new HttpError(400, "Invalid body");
		}
		await this.documents.setResolved(principal.userId, id, commentId, parsed.data.resolved);
		return { ok: true };
	}

	@HttpCode(200)
	@Post(":id/close")
	async close(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
		await this.documents.close(principal.userId, id);
		return { ok: true };
	}

	@HttpCode(200)
	@Post(":id/reopen")
	async reopen(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
		await this.documents.reopen(principal.userId, id);
		return { ok: true };
	}
}
