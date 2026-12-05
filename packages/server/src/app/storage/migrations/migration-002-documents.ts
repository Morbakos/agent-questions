import { Migration } from "@mikro-orm/migrations";

/**
 * Documents with inline questions: a markdown document cut into sections, the questions it holds (placed by markers in
 * the text), the user's comments on passages, and the append-only event log.
 *
 * Like sessions, a document belongs to a user (`owner_user_id`, no foreign key: the local profile's fixed user is not a
 * row of `users`). `document_events` is what wakes the agent **and** the permanent answer history: it is never purged
 * (it only goes away with its document). `agent_cursor` is the last `seq` returned to the agent.
 */
export class Migration002Documents extends Migration {
	override up(): void {
		this.addSql(`
			CREATE TABLE documents (
				id            TEXT PRIMARY KEY,
				owner_user_id TEXT NOT NULL,
				title         TEXT NOT NULL,
				sections      TEXT NOT NULL,
				questions     TEXT NOT NULL,
				answers       TEXT NOT NULL DEFAULT '{}',
				draft         TEXT NOT NULL DEFAULT '{}',
				revision      INTEGER NOT NULL DEFAULT 0,
				status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
				agent_cursor  INTEGER NOT NULL DEFAULT 0,
				created_at    INTEGER NOT NULL,
				updated_at    INTEGER NOT NULL,
				closed_at     INTEGER
			)`);
		this.addSql("CREATE INDEX idx_documents_owner ON documents(owner_user_id, status, updated_at)");
		// Supervision (all documents, most recent first) and history (closed ones, by closing date).
		this.addSql("CREATE INDEX idx_documents_created ON documents(created_at)");
		this.addSql("CREATE INDEX idx_documents_closed ON documents(owner_user_id, closed_at) WHERE status = 'closed'");

		this.addSql(`
			CREATE TABLE document_comments (
				id             TEXT PRIMARY KEY,
				document_id    TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
				section_id     TEXT NOT NULL,
				quote          TEXT NOT NULL,
				prefix         TEXT NOT NULL DEFAULT '',
				suffix         TEXT NOT NULL DEFAULT '',
				text           TEXT NOT NULL,
				author         TEXT NOT NULL CHECK (author IN ('user', 'agent')),
				parent_id      TEXT REFERENCES document_comments(id) ON DELETE CASCADE,
				mentions_agent INTEGER NOT NULL DEFAULT 0,
				resolved       INTEGER NOT NULL DEFAULT 0,
				created_at     INTEGER NOT NULL
			)`);
		this.addSql("CREATE INDEX idx_document_comments_document ON document_comments(document_id, created_at)");

		this.addSql(`
			CREATE TABLE document_events (
				document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
				seq         INTEGER NOT NULL,
				type        TEXT NOT NULL CHECK (type IN ('answered', 'answer_changed', 'mention', 'closed', 'reopened')),
				payload     TEXT NOT NULL DEFAULT '{}',
				created_at  INTEGER NOT NULL,
				PRIMARY KEY (document_id, seq)
			)`);
	}
}
