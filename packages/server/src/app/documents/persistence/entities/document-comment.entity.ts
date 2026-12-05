import { Entity, PrimaryKey, Property } from "@mikro-orm/decorators/legacy";
import type { CommentAuthor } from "@app/documents/domain/document.js";

/** Table `document_comments`. */
@Entity({ tableName: "document_comments" })
export class DocumentCommentEntity {
	@PrimaryKey({ type: "string" })
	id!: string;

	@Property({ type: "string", fieldName: "document_id" })
	documentId!: string;

	@Property({ type: "string", fieldName: "section_id" })
	sectionId!: string;

	@Property({ type: "string" })
	quote!: string;

	@Property({ type: "string" })
	prefix = "";

	@Property({ type: "string" })
	suffix = "";

	@Property({ type: "string" })
	text!: string;

	@Property({ type: "string" })
	author!: CommentAuthor;

	@Property({ type: "string", fieldName: "parent_id", nullable: true })
	parentId: string | null = null;

	@Property({ type: "boolean", fieldName: "mentions_agent" })
	mentionsAgent = false;

	@Property({ type: "boolean" })
	resolved = false;

	@Property({ type: "number", fieldName: "created_at" })
	createdAt!: number;
}
