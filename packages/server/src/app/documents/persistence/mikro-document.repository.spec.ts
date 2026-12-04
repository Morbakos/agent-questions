import type { MikroORM } from "@mikro-orm/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Answer } from "@agent-questions/shared";
import { memoryOrm, singleQuestion } from "@server/test-helpers.js";
import type { NewComment, NewDocument } from "./document.repository.js";
import { MikroDocumentRepository } from "./mikro-document.repository.js";

const OWNER = "u1";
const OTHER = "u2";

const sqlite: Answer = { selected: ["a"], text: "" };
const postgres: Answer = { selected: ["b"], text: "" };

const newDocument = (overrides: Partial<NewDocument> = {}): NewDocument => ({
	title: "Storage",
	sections: [{ id: "s1", title: "Storage", markdown: "Intro\n<!-- question: choice -->" }],
	questions: [singleQuestion({ id: "choice" })],
	...overrides,
});

const newComment = (overrides: Partial<NewComment> = {}): NewComment => ({
	sectionId: "s1",
	quote: "Intro",
	prefix: "",
	suffix: "\n",
	text: "Why?",
	author: "user",
	parentId: null,
	mentionsAgent: false,
	...overrides,
});

let orm: MikroORM;
let repository: MikroDocumentRepository;

beforeEach(async () => {
	orm = await memoryOrm();
	repository = new MikroDocumentRepository(orm);
});

afterEach(async () => {
	await orm.close();
});

describe("MikroDocumentRepository", () => {
	describe("documents", () => {
		it("creates an open document and reads it back", async () => {
			const created = await repository.create(OWNER, newDocument());
			expect(created).toMatchObject({
				ownerId: OWNER,
				status: "open",
				revision: 0,
				agentCursor: 0,
				answers: {},
				draft: {},
			});
			expect(await repository.get(OWNER, created.id)).toEqual(created);
		});

		it("does not show a document to another user, for any method", async () => {
			const { id } = await repository.create(OWNER, newDocument());
			expect(await repository.get(OTHER, id)).toBeUndefined();
			expect(await repository.list(OTHER, "open")).toEqual([]);
			expect(await repository.addComment(OTHER, id, newComment())).toBeUndefined();
			expect(await repository.setStatus(OTHER, id, "closed", { type: "closed" })).toBeUndefined();
			expect(
				await repository.commitAnswers(OTHER, id, { answers: { choice: sqlite }, draft: {}, events: [] }),
			).toEqual([]);
			await repository.saveDraft(OTHER, id, { choice: sqlite });
			await repository.replaceContent(OTHER, id, {
				...newDocument({ title: "Hijacked" }),
				answers: {},
				draft: {},
			});
			expect(await repository.get(OWNER, id)).toMatchObject({ title: "Storage", draft: {}, status: "open" });
		});

		it("lets the admin read any document without owner, and lists them newest first", async () => {
			const first = await repository.create(OWNER, newDocument({ title: "first" }));
			const second = await repository.create(OTHER, newDocument({ title: "second" }));
			expect((await repository.findAnyById(first.id))?.ownerId).toBe(OWNER);
			const page = await repository.listAll(10);
			expect(page.map((d) => d.id).sort()).toEqual([first.id, second.id].sort());
			const [head] = await repository.listAll(1);
			const next = await repository.listAll(10, { at: head!.createdAt, id: head!.id });
			expect(next.map((d) => d.id)).not.toContain(head!.id);
		});

		it("replaces the content and increments the revision", async () => {
			const { id } = await repository.create(OWNER, newDocument());
			await repository.replaceContent(OWNER, id, {
				...newDocument({
					title: "Storage v2",
					sections: [{ id: "s1", title: "Storage", markdown: "Rewritten" }],
					questions: [],
				}),
				answers: {},
				draft: {},
			});
			expect(await repository.get(OWNER, id)).toMatchObject({ title: "Storage v2", revision: 1, questions: [] });
		});

		it("keeps the draft apart from the confirmed answers", async () => {
			const { id } = await repository.create(OWNER, newDocument());
			await repository.saveDraft(OWNER, id, { choice: sqlite });
			expect(await repository.get(OWNER, id)).toMatchObject({ draft: { choice: sqlite }, answers: {} });
		});

		it("lists by status, and closing sets and reopening clears `closedAt`", async () => {
			const { id } = await repository.create(OWNER, newDocument());
			await repository.setStatus(OWNER, id, "closed", { type: "closed" });
			expect((await repository.get(OWNER, id))?.closedAt).toEqual(expect.any(Number));
			expect(await repository.list(OWNER, "open")).toEqual([]);
			expect(await repository.list(OWNER, "closed")).toHaveLength(1);
			await repository.setStatus(OWNER, id, "open", { type: "reopened" });
			expect(await repository.get(OWNER, id)).toMatchObject({ status: "open", closedAt: null });
		});

		it("reassigns the documents of a user to another", async () => {
			const { id } = await repository.create("local", newDocument());
			expect(await repository.reassignOwner("local", OWNER)).toBe(1);
			expect(await repository.get(OWNER, id)).toBeDefined();
		});
	});

	describe("events", () => {
		it("commits answers, draft and events in one step, with a seq per document", async () => {
			const { id } = await repository.create(OWNER, newDocument());
			const events = await repository.commitAnswers(OWNER, id, {
				answers: { choice: sqlite },
				draft: {},
				events: [{ type: "answered", questionId: "choice", after: sqlite }],
			});
			expect(events).toEqual([
				{
					type: "answered",
					questionId: "choice",
					after: sqlite,
					documentId: id,
					seq: 1,
					createdAt: expect.any(Number),
				},
			]);
			expect((await repository.get(OWNER, id))?.answers).toEqual({ choice: sqlite });
		});

		it("records the change with its before and after, and keeps the whole history", async () => {
			const { id } = await repository.create(OWNER, newDocument());
			await repository.commitAnswers(OWNER, id, {
				answers: { choice: sqlite },
				draft: {},
				events: [{ type: "answered", questionId: "choice", after: sqlite }],
			});
			await repository.commitAnswers(OWNER, id, {
				answers: { choice: postgres },
				draft: {},
				events: [{ type: "answer_changed", questionId: "choice", before: sqlite, after: postgres }],
			});
			const history = await repository.listEvents(OWNER, id, 0);
			expect(history.map(({ type, seq }) => [type, seq])).toEqual([
				["answered", 1],
				["answer_changed", 2],
			]);
			expect(history[1]).toMatchObject({ questionId: "choice", before: sqlite, after: postgres });
			expect((await repository.listEvents(OWNER, id, 1)).map((e) => e.seq)).toEqual([2]);
		});

		it("numbers several events of one commit in order, then continues after them", async () => {
			const { id } = await repository.create(OWNER, newDocument());
			const events = await repository.commitAnswers(OWNER, id, {
				answers: {},
				draft: {},
				events: [
					{ type: "answered", questionId: "a", after: sqlite },
					{ type: "answered", questionId: "b", after: postgres },
				],
			});
			expect(events.map((e) => e.seq)).toEqual([1, 2]);
			const closed = await repository.setStatus(OWNER, id, "closed", { type: "closed" });
			expect(closed?.seq).toBe(3);
		});

		it("keeps the sequences of two documents independent", async () => {
			const a = await repository.create(OWNER, newDocument());
			const b = await repository.create(OWNER, newDocument());
			await repository.setStatus(OWNER, a.id, "closed", { type: "closed" });
			const event = await repository.setStatus(OWNER, b.id, "closed", { type: "closed" });
			expect(event?.seq).toBe(1);
		});

		it("never moves the agent cursor back", async () => {
			const { id } = await repository.create(OWNER, newDocument());
			await repository.advanceAgentCursor(OWNER, id, 5);
			await repository.advanceAgentCursor(OWNER, id, 3);
			expect((await repository.get(OWNER, id))?.agentCursor).toBe(5);
		});

		it("does not give the events of a document to another user", async () => {
			const { id } = await repository.create(OWNER, newDocument());
			await repository.setStatus(OWNER, id, "closed", { type: "closed" });
			expect(await repository.listEvents(OTHER, id, 0)).toEqual([]);
		});
	});

	describe("comments", () => {
		it("stores a comment without any event when the agent is not mentioned", async () => {
			const { id } = await repository.create(OWNER, newDocument());
			const added = await repository.addComment(OWNER, id, newComment());
			expect(added?.event).toBeNull();
			expect(added?.comment).toMatchObject({
				documentId: id,
				quote: "Intro",
				mentionsAgent: false,
				resolved: false,
			});
			expect(await repository.listEvents(OWNER, id, 0)).toEqual([]);
			expect(await repository.listComments(OWNER, id)).toHaveLength(1);
		});

		it("writes a mention event in the same step when the agent is mentioned", async () => {
			const { id } = await repository.create(OWNER, newDocument());
			const added = await repository.addComment(
				OWNER,
				id,
				newComment({ text: "@agent why?", mentionsAgent: true }),
			);
			expect(added?.event).toMatchObject({ type: "mention", commentId: added?.comment.id, seq: 1 });
			expect(await repository.listEvents(OWNER, id, 0)).toHaveLength(1);
		});

		it("keeps replies in a thread and resolves a comment", async () => {
			const { id } = await repository.create(OWNER, newDocument());
			const root = (await repository.addComment(OWNER, id, newComment()))!.comment;
			const reply = (await repository.addComment(
				OWNER,
				id,
				newComment({ author: "agent", parentId: root.id, text: "Because" }),
			))!.comment;
			expect(reply.parentId).toBe(root.id);
			await repository.setResolved(OWNER, id, root.id, true);
			expect((await repository.listComments(OWNER, id)).map((c) => [c.id === root.id, c.resolved])).toEqual([
				[true, true],
				[false, false],
			]);
		});

		it("does not resolve a comment through another user", async () => {
			const { id } = await repository.create(OWNER, newDocument());
			const { comment } = (await repository.addComment(OWNER, id, newComment()))!;
			await repository.setResolved(OTHER, id, comment.id, true);
			expect((await repository.listComments(OWNER, id))[0]?.resolved).toBe(false);
		});
	});
});
