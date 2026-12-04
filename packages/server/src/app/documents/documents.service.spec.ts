import { MikroORM } from "@mikro-orm/core";
import { Test, type TestingModule } from "@nestjs/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Answer } from "@agent-questions/shared";
import { DocumentRepository } from "@app/documents/persistence/document.repository.js";
import { MikroDocumentRepository } from "@app/documents/persistence/mikro-document.repository.js";
import { HttpError } from "@app/http/http-error.js";
import { memoryOrm, singleQuestion, textQuestion } from "@server/test-helpers.js";
import { DocumentsService, MAX_OPEN_PER_OWNER } from "./documents.service.js";

const OWNER = "u1";
const OTHER = "u2";

const TEXT =
	"# Storage\n\nWe keep sessions in SQLite.\n<!-- question: choix -->\n\n# Retention\n\nHow long?\n<!-- question: libre -->";
const choice = (id: string): Answer => ({ selected: [id], text: "" });

let orm: MikroORM;
let moduleRef: TestingModule;
let service: DocumentsService;

beforeEach(async () => {
	orm = await memoryOrm();
	moduleRef = await Test.createTestingModule({
		providers: [
			DocumentsService,
			{ provide: DocumentRepository, useClass: MikroDocumentRepository },
			{ provide: MikroORM, useValue: orm },
		],
	}).compile();
	service = moduleRef.get(DocumentsService);
});

afterEach(async () => {
	await moduleRef.close();
	await orm.close();
});

const createDoc = (overrides: Record<string, unknown> = {}) =>
	service.create(OWNER, {
		title: "Plan",
		markdown: TEXT,
		questions: [singleQuestion(), textQuestion()],
		...overrides,
	});

const rejection = async (promise: Promise<unknown>): Promise<HttpError> => {
	const error = await promise.then(
		() => undefined,
		(e: unknown) => e,
	);
	expect(error).toBeInstanceOf(HttpError);
	return error as HttpError;
};

describe("create", () => {
	it("cuts a markdown text into sections with ids derived from the titles", async () => {
		const doc = await createDoc();
		expect(doc.sections.map(({ id, title }) => [id, title])).toEqual([
			["storage", "Storage"],
			["retention", "Retention"],
		]);
		expect(doc.status).toBe("open");
	});

	it("accepts explicit sections, and numbers the ones without title or id", async () => {
		const doc = await service.create(OWNER, {
			title: "Plan",
			sections: [{ markdown: "one" }, { markdown: "two" }, { id: "named", markdown: "three" }],
		});
		expect(doc.sections.map((s) => s.id)).toEqual(["section_1", "section_2", "named"]);
	});

	it("makes derived ids unique", async () => {
		const doc = await service.create(OWNER, { title: "P", markdown: "# A\n\nx\n\n# A\n\ny" });
		expect(doc.sections.map((s) => s.id)).toEqual(["a", "a_2"]);
	});

	it("requires exactly one of sections and markdown", async () => {
		expect((await rejection(service.create(OWNER, { title: "P" }))).status).toBe(400);
		expect(
			(await rejection(service.create(OWNER, { title: "P", markdown: "x", sections: [{ markdown: "y" }] })))
				.status,
		).toBe(400);
	});

	it("refuses markers and questions that do not match, listing the ids, and stores nothing", async () => {
		const error = await rejection(createDoc({ questions: [singleQuestion()] }));
		expect(error).toMatchObject({ status: 422, details: ["Marker without a question: libre"] });
		expect(await service.list(OWNER, "open")).toEqual([]);
	});

	it("refuses an empty document and too many open documents", async () => {
		expect((await rejection(service.create(OWNER, { title: "P", sections: [{ markdown: "  " }] }))).status).toBe(
			400,
		);
		for (let i = 0; i < MAX_OPEN_PER_OWNER; i++) {
			await service.create(OWNER, { title: "P", markdown: "x" });
		}
		expect((await rejection(service.create(OWNER, { title: "P", markdown: "x" }))).status).toBe(409);
	});
});

describe("update", () => {
	it("replaces a section by id, adds a new one after another, and bumps the revision", async () => {
		const doc = await createDoc();
		const { document } = await service.update(OWNER, doc.id, {
			sections: [
				{ id: "storage", markdown: "# Storage\n\nRewritten.\n<!-- question: choix -->" },
				{ id: "extra", markdown: "# Extra" },
			],
			afterSectionId: "storage",
		});
		expect(document.revision).toBe(1);
		expect(document.sections.map((s) => s.id)).toEqual(["storage", "extra", "retention"]);
		expect(document.sections[0]?.markdown).toContain("Rewritten");
	});

	it("adds a question only together with its marker, and refuses it alone", async () => {
		const doc = await createDoc();
		const extra = textQuestion({ id: "extra_q" });
		expect((await rejection(service.update(OWNER, doc.id, { questions: [extra] }))).details).toEqual([
			"Question without a marker: extra_q",
		]);
		const { document } = await service.update(OWNER, doc.id, {
			sections: [
				{
					id: "retention",
					markdown: "# Retention\n\nHow long?\n<!-- question: libre -->\n<!-- question: extra_q -->",
				},
			],
			questions: [extra],
		});
		expect(document.questions.map((q) => q.id)).toEqual(["choix", "libre", "extra_q"]);
	});

	it("removes a question only together with its marker", async () => {
		const doc = await createDoc();
		expect((await rejection(service.update(OWNER, doc.id, { removeQuestionIds: ["libre"] }))).details).toEqual([
			"Marker without a question: libre",
		]);
		const { document } = await service.update(OWNER, doc.id, {
			sections: [{ id: "retention", markdown: "# Retention\n\nHow long?" }],
			removeQuestionIds: ["libre"],
		});
		expect(document.questions.map((q) => q.id)).toEqual(["choix"]);
	});

	it("keeps answers when the agent only rewords the text, and records a pruned answer as a change", async () => {
		const doc = await createDoc();
		await service.saveDraft(OWNER, doc.id, { choix: choice("b") });
		await service.send(OWNER, doc.id);
		const reworded = await service.update(OWNER, doc.id, {
			sections: [{ id: "storage", markdown: "# Storage\n\nReworded.\n<!-- question: choix -->" }],
		});
		expect(reworded.document.answers.choix).toEqual(choice("b"));
		expect(reworded.events).toEqual([]);

		const pruned = await service.update(OWNER, doc.id, {
			questions: [singleQuestion({ options: [{ id: "a", label: "A" }] })],
		});
		expect(pruned.document.answers.choix?.selected).toEqual([]);
		expect(pruned.events).toMatchObject([
			{ type: "answer_changed", questionId: "choix", before: choice("b"), after: { selected: [] } },
		]);
	});

	it("refuses a stale revision, an unknown id, nothing to do, and a closed document", async () => {
		const doc = await createDoc();
		await service.update(OWNER, doc.id, { title: "New" });
		expect((await rejection(service.update(OWNER, doc.id, { title: "X", expectedRevision: 0 }))).status).toBe(409);
		expect(
			(await rejection(service.update(OWNER, doc.id, { sections: [{ markdown: "n" }], afterSectionId: "nope" })))
				.status,
		).toBe(400);
		expect((await rejection(service.update(OWNER, doc.id, {}))).status).toBe(400);
		await service.close(OWNER, doc.id);
		expect((await rejection(service.update(OWNER, doc.id, { title: "Y" }))).status).toBe(409);
	});

	it("is invisible to another user", async () => {
		const doc = await createDoc();
		expect((await rejection(service.update(OTHER, doc.id, { title: "X" }))).status).toBe(404);
	});
});

describe("removeSections", () => {
	it("removes a section and the questions whose markers it holds", async () => {
		const doc = await createDoc();
		const { document } = await service.removeSections(OWNER, doc.id, { ids: ["retention"] });
		expect(document.sections.map((s) => s.id)).toEqual(["storage"]);
		expect(document.questions.map((q) => q.id)).toEqual(["choix"]);
	});

	it("refuses to empty the document and unknown ids", async () => {
		const doc = await createDoc();
		expect((await rejection(service.removeSections(OWNER, doc.id, { ids: ["storage", "retention"] }))).status).toBe(
			400,
		);
		expect((await rejection(service.removeSections(OWNER, doc.id, { ids: ["nope"] }))).status).toBe(400);
	});
});

describe("answers", () => {
	it("keeps a draft silent, then confirms it as `answered`", async () => {
		const doc = await createDoc();
		await service.saveDraft(OWNER, doc.id, { choix: choice("a") });
		expect(await service.history(OWNER, doc.id)).toEqual([]);
		const { document, events } = await service.send(OWNER, doc.id);
		expect(events).toMatchObject([{ type: "answered", questionId: "choix", after: choice("a"), seq: 1 }]);
		expect(document.answers).toEqual({ choix: choice("a") });
		expect(document.draft).toEqual({});
	});

	it("reports a changed answer with the value before and after", async () => {
		const doc = await createDoc();
		await service.saveDraft(OWNER, doc.id, { choix: choice("a") });
		await service.send(OWNER, doc.id);
		await service.saveDraft(OWNER, doc.id, { choix: choice("b") });
		const { events } = await service.send(OWNER, doc.id);
		expect(events).toMatchObject([{ type: "answer_changed", before: choice("a"), after: choice("b"), seq: 2 }]);
		expect((await service.history(OWNER, doc.id)).map((e) => e.type)).toEqual(["answered", "answer_changed"]);
	});

	it("sends several questions as one batch and ignores unchanged or cleared drafts", async () => {
		const doc = await createDoc();
		await service.saveDraft(OWNER, doc.id, { choix: choice("a"), libre: { selected: [], text: "6 months" } });
		expect((await service.send(OWNER, doc.id)).events.map((e) => e.seq)).toEqual([1, 2]);
		await service.saveDraft(OWNER, doc.id, { choix: choice("a"), libre: { selected: [], text: "  " } });
		const again = await service.send(OWNER, doc.id);
		expect(again.events).toEqual([]);
		expect(again.document.answers.libre?.text).toBe("6 months");
	});

	it("refuses an answer that is not valid for its question, and sends nothing", async () => {
		const doc = await createDoc();
		await service.saveDraft(OWNER, doc.id, { choix: choice("zzz") });
		expect((await rejection(service.send(OWNER, doc.id))).status).toBe(422);
		expect(await service.history(OWNER, doc.id)).toEqual([]);
	});
});

describe("comments", () => {
	const input = { sectionId: "storage", quote: "SQLite", prefix: "in ", suffix: "." };

	it("stores a comment silently, and wakes the agent only when it mentions @agent", async () => {
		const doc = await createDoc();
		await service.addComment(OWNER, doc.id, { ...input, text: "ask me later" });
		await service.addComment(OWNER, doc.id, { ...input, text: "mail me@agent.example" });
		expect(await service.history(OWNER, doc.id)).toEqual([]);
		const mention = await service.addComment(OWNER, doc.id, { ...input, text: "Hey @agent, check" });
		expect(mention.mentionsAgent).toBe(true);
		expect((await service.history(OWNER, doc.id)).map((e) => e.type)).toEqual(["mention"]);
	});

	it("refuses an unknown section and an empty comment", async () => {
		const doc = await createDoc();
		expect(
			(await rejection(service.addComment(OWNER, doc.id, { ...input, sectionId: "x", text: "t" }))).status,
		).toBe(400);
		expect((await rejection(service.addComment(OWNER, doc.id, { ...input, text: " " }))).status).toBe(400);
	});

	it("lets the agent reply in the thread, also to a reply, and resolve it", async () => {
		const doc = await createDoc();
		const root = await service.addComment(OWNER, doc.id, { ...input, text: "@agent why?" });
		const reply = await service.reply(OWNER, doc.id, { commentId: root.id, text: "Because" });
		const second = await service.reply(OWNER, doc.id, { commentId: reply.id, text: "Really", resolve: true });
		expect([reply.parentId, second.parentId]).toEqual([root.id, root.id]);
		expect(second).toMatchObject({ author: "agent", quote: "SQLite", mentionsAgent: false });
		const all = await service.listComments(OWNER, doc.id);
		expect(all.find((c) => c.id === root.id)?.resolved).toBe(true);
		expect((await service.history(OWNER, doc.id)).map((e) => e.type)).toEqual(["mention"]);
	});

	it("refuses a reply to an unknown comment", async () => {
		const doc = await createDoc();
		expect((await rejection(service.reply(OWNER, doc.id, { commentId: "nope", text: "t" }))).status).toBe(404);
	});
});

describe("close and reopen", () => {
	it("is reversible, writes one event per real change, and blocks answers while closed", async () => {
		const doc = await createDoc();
		await service.close(OWNER, doc.id);
		await service.close(OWNER, doc.id);
		expect((await rejection(service.saveDraft(OWNER, doc.id, {}))).status).toBe(409);
		expect(
			(
				await rejection(
					service.addComment(OWNER, doc.id, {
						sectionId: "storage",
						quote: "a",
						prefix: "",
						suffix: "",
						text: "t",
					}),
				)
			).status,
		).toBe(409);
		const reopened = await service.reopen(OWNER, doc.id);
		expect(reopened).toMatchObject({ status: "open", closedAt: null });
		expect((await service.history(OWNER, doc.id)).map((e) => e.type)).toEqual(["closed", "reopened"]);
	});
});

describe("waitForChanges", () => {
	it("returns at once what is already there, and each event only once", async () => {
		const doc = await createDoc();
		await service.saveDraft(OWNER, doc.id, { choix: choice("a") });
		await service.send(OWNER, doc.id);
		const first = await service.waitForChanges(OWNER, doc.id, { ms: 5000 });
		expect(first.events.map((e) => e.type)).toEqual(["answered"]);
		const second = await service.waitForChanges(OWNER, doc.id, { ms: 0 });
		expect(second.events).toEqual([]);
	});

	it("replays from after_seq without moving the cursor", async () => {
		const doc = await createDoc();
		await service.saveDraft(OWNER, doc.id, { choix: choice("a") });
		await service.send(OWNER, doc.id);
		expect((await service.waitForChanges(OWNER, doc.id, { ms: 0, afterSeq: 0 })).events).toHaveLength(1);
		expect((await service.waitForChanges(OWNER, doc.id, { ms: 0 })).events).toHaveLength(1);
	});

	it("wakes up when the user sends an answer while the agent waits", async () => {
		const doc = await createDoc();
		const waiting = service.waitForChanges(OWNER, doc.id, { ms: 10_000 });
		await new Promise((resolve) => setTimeout(resolve, 20));
		await service.saveDraft(OWNER, doc.id, { choix: choice("b") });
		await service.send(OWNER, doc.id);
		expect((await waiting).events.map((e) => e.type)).toEqual(["answered"]);
	});

	it("wakes up on a mention but not on an unmentioned comment", async () => {
		const doc = await createDoc();
		const input = { sectionId: "storage", quote: "SQLite", prefix: "", suffix: "" };
		const waiting = service.waitForChanges(OWNER, doc.id, { ms: 150 });
		await service.addComment(OWNER, doc.id, { ...input, text: "no mention" });
		expect((await waiting).events).toEqual([]);
		const again = service.waitForChanges(OWNER, doc.id, { ms: 10_000 });
		await new Promise((resolve) => setTimeout(resolve, 20));
		await service.addComment(OWNER, doc.id, { ...input, text: "@agent look" });
		expect((await again).events.map((e) => e.type)).toEqual(["mention"]);
	});

	it("times out with no events, returns at once when aborted, and never waits on a closed document", async () => {
		const doc = await createDoc();
		expect((await service.waitForChanges(OWNER, doc.id, { ms: 30 })).events).toEqual([]);
		const controller = new AbortController();
		const aborted = service.waitForChanges(OWNER, doc.id, { ms: 10_000, signal: controller.signal });
		setTimeout(() => controller.abort(), 20);
		expect((await aborted).events).toEqual([]);
		await service.close(OWNER, doc.id);
		await service.waitForChanges(OWNER, doc.id, { ms: 0 });
		const start = Date.now();
		expect((await service.waitForChanges(OWNER, doc.id, { ms: 10_000 })).events).toEqual([]);
		expect(Date.now() - start).toBeLessThan(1000);
	});

	it("does not give another user's document", async () => {
		const doc = await createDoc();
		expect((await rejection(service.waitForChanges(OTHER, doc.id, { ms: 0 }))).status).toBe(404);
	});
});
