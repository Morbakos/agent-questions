import { Entity, PrimaryKey, Property } from "@mikro-orm/decorators/legacy";
import type { Answers, Question } from "@agent-questions/shared";
import type { DocumentSection, DocumentStatus } from "@app/documents/domain/document.js";

/** Table `documents`. The schema lives in `storage/migrations/`. */
@Entity({ tableName: "documents" })
export class DocumentEntity {
	@PrimaryKey({ type: "string" })
	id!: string;

	@Property({ type: "string", fieldName: "owner_user_id" })
	ownerId!: string;

	@Property({ type: "string" })
	title!: string;

	@Property({ type: "json" })
	sections!: DocumentSection[];

	@Property({ type: "json" })
	questions!: Question[];

	@Property({ type: "json" })
	answers: Answers = {};

	@Property({ type: "json" })
	draft: Answers = {};

	@Property({ type: "number" })
	revision = 0;

	@Property({ type: "string" })
	status: DocumentStatus = "open";

	@Property({ type: "number", fieldName: "agent_cursor" })
	agentCursor = 0;

	@Property({ type: "number", fieldName: "created_at" })
	createdAt!: number;

	@Property({ type: "number", fieldName: "updated_at" })
	updatedAt!: number;

	@Property({ type: "number", fieldName: "closed_at", nullable: true })
	closedAt: number | null = null;
}
