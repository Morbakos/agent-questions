import { Entity, PrimaryKey, Property } from "@mikro-orm/decorators/legacy";
import type { DocumentEventType } from "@app/documents/domain/document.js";

/** Table `document_events`: append-only, one row per `(document, seq)`. `payload` is the event without its `type`. */
@Entity({ tableName: "document_events" })
export class DocumentEventEntity {
	@PrimaryKey({ type: "string", fieldName: "document_id" })
	documentId!: string;

	@PrimaryKey({ type: "number" })
	seq!: number;

	@Property({ type: "string" })
	type!: DocumentEventType;

	@Property({ type: "json" })
	payload: Record<string, unknown> = {};

	@Property({ type: "number", fieldName: "created_at" })
	createdAt!: number;
}
