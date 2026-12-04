import { randomUUID } from "node:crypto";
import { type EntityManager, MikroORM } from "@mikro-orm/core";
import { Inject, Injectable } from "@nestjs/common";
import type { Answers } from "@agent-questions/shared";
import type {
	Document,
	DocumentComment,
	DocumentCursor,
	DocumentEvent,
	DocumentEventPayload,
	DocumentStatus,
} from "@app/documents/domain/document.js";
import { DocumentRepository, type DocumentContent, type NewComment, type NewDocument } from "./document.repository.js";
import { DocumentCommentEntity } from "./entities/document-comment.entity.js";
import { DocumentEventEntity } from "./entities/document-event.entity.js";
import { DocumentEntity } from "./entities/document.entity.js";

const toDocument = ({
	id,
	ownerId,
	title,
	sections,
	questions,
	answers,
	draft,
	revision,
	status,
	agentCursor,
	createdAt,
	updatedAt,
	closedAt,
}: DocumentEntity): Document => ({
	id,
	ownerId,
	title,
	sections,
	questions,
	answers,
	draft,
	revision,
	status,
	agentCursor,
	createdAt,
	updatedAt,
	closedAt,
});

const toComment = ({
	id,
	documentId,
	sectionId,
	quote,
	prefix,
	suffix,
	text,
	author,
	parentId,
	mentionsAgent,
	resolved,
	createdAt,
}: DocumentCommentEntity): DocumentComment => ({
	id,
	documentId,
	sectionId,
	quote,
	prefix,
	suffix,
	text,
	author,
	parentId,
	mentionsAgent,
	resolved,
	createdAt,
});

/** The stored `payload` is the event without its `type` (a column of its own). */
const toEvent = ({ documentId, seq, type, payload, createdAt }: DocumentEventEntity): DocumentEvent =>
	({ ...payload, type, documentId, seq, createdAt }) as DocumentEvent;

/**
 * MikroORM implementation. Each operation works in a **forked** `EntityManager` and always filters on the owner. The
 * SQLite dialect has a single connection, so a transaction that reads the last `seq` then inserts cannot interleave
 * with another one: `seq` stays gapless and unique.
 */
@Injectable()
export class MikroDocumentRepository extends DocumentRepository {
	constructor(@Inject(MikroORM) private readonly orm: MikroORM) {
		super();
	}

	/** A new fork on every access: each repository operation gets its own `EntityManager`. */
	private get em() {
		return this.orm.em.fork();
	}

	/** Appends events to a document inside the caller's transaction and returns them with their `seq`. */
	private async appendEvents(
		em: EntityManager,
		documentId: string,
		events: DocumentEventPayload[],
		at: number,
	): Promise<DocumentEvent[]> {
		const [latest] = await em.find(DocumentEventEntity, { documentId }, { orderBy: { seq: "desc" }, limit: 1 });
		let seq = latest?.seq ?? 0;
		return events.map(({ type, ...payload }) => {
			seq += 1;
			return toEvent(em.create(DocumentEventEntity, { documentId, seq, type, payload, createdAt: at }));
		});
	}

	async create(owner: string, input: NewDocument): Promise<Document> {
		const em = this.em;
		const now = Date.now();
		const entity = em.create(DocumentEntity, {
			id: randomUUID(),
			ownerId: owner,
			title: input.title,
			sections: input.sections,
			questions: input.questions,
			answers: {},
			draft: {},
			revision: 0,
			status: "open",
			agentCursor: 0,
			createdAt: now,
			updatedAt: now,
		});
		await em.flush();
		return toDocument(entity);
	}

	async get(owner: string, id: string): Promise<Document | undefined> {
		const entity = await this.em.findOne(DocumentEntity, { id, ownerId: owner });
		return entity ? toDocument(entity) : undefined;
	}

	async list(owner: string, status: DocumentStatus): Promise<Document[]> {
		const rows = await this.em.find(DocumentEntity, { ownerId: owner, status }, { orderBy: { updatedAt: "desc" } });
		return rows.map(toDocument);
	}

	async replaceContent(owner: string, id: string, input: DocumentContent): Promise<DocumentEvent[]> {
		return this.em.transactional(async (em) => {
			const entity = await em.findOne(DocumentEntity, { id, ownerId: owner });
			if (!entity) {
				return [];
			}
			const now = Date.now();
			entity.title = input.title;
			entity.sections = input.sections;
			entity.questions = input.questions;
			entity.answers = input.answers;
			entity.draft = input.draft;
			entity.revision += 1;
			entity.updatedAt = now;
			return this.appendEvents(em, id, input.events ?? [], now);
		});
	}

	async saveDraft(owner: string, id: string, draft: Answers): Promise<void> {
		await this.em.nativeUpdate(DocumentEntity, { id, ownerId: owner }, { draft });
	}

	async commitAnswers(
		owner: string,
		id: string,
		{ answers, draft, events }: { answers: Answers; draft: Answers; events: DocumentEventPayload[] },
	): Promise<DocumentEvent[]> {
		return this.em.transactional(async (em) => {
			const entity = await em.findOne(DocumentEntity, { id, ownerId: owner });
			if (!entity) {
				return [];
			}
			const now = Date.now();
			entity.answers = answers;
			entity.draft = draft;
			entity.updatedAt = now;
			return this.appendEvents(em, id, events, now);
		});
	}

	async setStatus(
		owner: string,
		id: string,
		status: DocumentStatus,
		event: Extract<DocumentEventPayload, { type: "closed" | "reopened" }>,
	): Promise<DocumentEvent | undefined> {
		return this.em.transactional(async (em) => {
			const entity = await em.findOne(DocumentEntity, { id, ownerId: owner });
			if (!entity) {
				return undefined;
			}
			const now = Date.now();
			entity.status = status;
			entity.closedAt = status === "closed" ? now : null;
			entity.updatedAt = now;
			const [stored] = await this.appendEvents(em, id, [event], now);
			return stored;
		});
	}

	async listComments(owner: string, documentId: string): Promise<DocumentComment[]> {
		const em = this.em;
		if (!(await em.count(DocumentEntity, { id: documentId, ownerId: owner }))) {
			return [];
		}
		const rows = await em.find(DocumentCommentEntity, { documentId }, { orderBy: { createdAt: "asc", id: "asc" } });
		return rows.map(toComment);
	}

	async addComment(
		owner: string,
		documentId: string,
		input: NewComment,
	): Promise<{ comment: DocumentComment; event: DocumentEvent | null } | undefined> {
		return this.em.transactional(async (em) => {
			if (!(await em.count(DocumentEntity, { id: documentId, ownerId: owner }))) {
				return undefined;
			}
			const now = Date.now();
			const entity = em.create(DocumentCommentEntity, {
				...input,
				id: randomUUID(),
				documentId,
				resolved: false,
				createdAt: now,
			});
			const [event = null] = input.mentionsAgent
				? await this.appendEvents(em, documentId, [{ type: "mention", commentId: entity.id }], now)
				: [];
			return { comment: toComment(entity), event };
		});
	}

	async setResolved(owner: string, documentId: string, commentId: string, resolved: boolean): Promise<void> {
		const em = this.em;
		if (await em.count(DocumentEntity, { id: documentId, ownerId: owner })) {
			await em.nativeUpdate(DocumentCommentEntity, { id: commentId, documentId }, { resolved });
		}
	}

	async listEvents(owner: string, documentId: string, afterSeq: number, limit = 500): Promise<DocumentEvent[]> {
		const em = this.em;
		if (!(await em.count(DocumentEntity, { id: documentId, ownerId: owner }))) {
			return [];
		}
		const rows = await em.find(
			DocumentEventEntity,
			{ documentId, seq: { $gt: afterSeq } },
			{ orderBy: { seq: "asc" }, limit },
		);
		return rows.map(toEvent);
	}

	async advanceAgentCursor(owner: string, id: string, seq: number): Promise<void> {
		await this.em.nativeUpdate(
			DocumentEntity,
			{ id, ownerId: owner, agentCursor: { $lt: seq } },
			{ agentCursor: seq },
		);
	}

	async findAnyById(id: string): Promise<Document | undefined> {
		const entity = await this.em.findOne(DocumentEntity, { id });
		return entity ? toDocument(entity) : undefined;
	}

	async listAll(limit: number, before?: DocumentCursor): Promise<Document[]> {
		const rows = await this.em.find(
			DocumentEntity,
			before
				? { $or: [{ createdAt: { $lt: before.at } }, { createdAt: before.at, id: { $lt: before.id } }] }
				: {},
			{ orderBy: { createdAt: "desc", id: "desc" }, limit },
		);
		return rows.map(toDocument);
	}

	async reassignOwner(from: string, to: string): Promise<number> {
		return this.em.nativeUpdate(DocumentEntity, { ownerId: from }, { ownerId: to });
	}
}
