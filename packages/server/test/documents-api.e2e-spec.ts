import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LOCAL_USER_ID } from "@app/auth/domain/principal.js";
import { DocumentsService } from "@app/documents/documents.service.js";
import { createTestApplication, singleQuestion, testConfig, textQuestion } from "@server/test-helpers.js";

let app: NestFastifyApplication;
let documents: DocumentsService;

const inject = (options: Record<string, unknown>) =>
	app
		.getHttpAdapter()
		.getInstance()
		.inject({ ...options, headers: { host: "127.0.0.1:4317" } });

const MARKDOWN =
	"# Storage\n\nWe keep sessions in SQLite.\n<!-- question: choix -->\n\n# Retention\n<!-- question: libre -->";
const create = () =>
	documents.create(LOCAL_USER_ID, {
		title: "Plan",
		markdown: MARKDOWN,
		questions: [singleQuestion(), textQuestion()],
	});

beforeEach(async () => {
	app = await createTestApplication({ config: testConfig() });
	documents = app.get(DocumentsService);
	await app.init();
	await app.getHttpAdapter().getInstance().ready();
});
afterEach(async () => app.close());

describe("documents API (UI)", () => {
	it("lists open documents as summaries, then closed ones", async () => {
		const { id } = await create();
		const open = (await inject({ method: "GET", url: "/api/documents" })).json();
		expect(open).toMatchObject([{ id, title: "Plan", status: "open", questionCount: 2, answeredCount: 0 }]);
		await inject({ method: "POST", url: `/api/documents/${id}/close` });
		expect((await inject({ method: "GET", url: "/api/documents" })).json()).toEqual([]);
		expect((await inject({ method: "GET", url: "/api/documents?status=closed" })).json()).toHaveLength(1);
		expect((await inject({ method: "GET", url: "/api/documents?status=nope" })).statusCode).toBe(400);
	});

	it("returns the document with its comments and no internal field", async () => {
		const { id } = await create();
		const response = await inject({ method: "GET", url: `/api/documents/${id}` });
		const body = response.json();
		expect(body).toMatchObject({ id, status: "open", revision: 0, comments: [], draft: {}, answers: {} });
		expect(body.sections.map((s: { id: string }) => s.id)).toEqual(["storage", "retention"]);
		expect(body).not.toHaveProperty("ownerId");
		expect(body).not.toHaveProperty("agentCursor");
		expect((await inject({ method: "GET", url: "/api/documents/nope" })).statusCode).toBe(404);
	});

	it("saves a draft silently and confirms it on send, once", async () => {
		const { id } = await create();
		const draft = { choix: { selected: ["b"], text: "" } };
		expect((await inject({ method: "PUT", url: `/api/documents/${id}/draft`, payload: draft })).statusCode).toBe(
			200,
		);
		expect((await documents.history(LOCAL_USER_ID, id)).length).toBe(0);
		const sent = await inject({ method: "POST", url: `/api/documents/${id}/send` });
		expect(sent.json()).toEqual({ sent: 1 });
		const body = (await inject({ method: "GET", url: `/api/documents/${id}` })).json();
		expect(body.answers).toEqual(draft);
		expect(body.draft).toEqual({});
		expect((await inject({ method: "POST", url: `/api/documents/${id}/send` })).json()).toEqual({ sent: 0 });
	});

	it("refuses an invalid draft and an invalid answer on send", async () => {
		const { id } = await create();
		expect((await inject({ method: "PUT", url: `/api/documents/${id}/draft`, payload: { x: 3 } })).statusCode).toBe(
			400,
		);
		await inject({
			method: "PUT",
			url: `/api/documents/${id}/draft`,
			payload: { choix: { selected: ["zzz"], text: "" } },
		});
		const sent = await inject({ method: "POST", url: `/api/documents/${id}/send` });
		expect(sent.statusCode).toBe(422);
	});

	it("adds a comment (and flags the mention), resolves it, and refuses a bad body", async () => {
		const { id } = await create();
		const url = `/api/documents/${id}/comments`;
		const body = { sectionId: "storage", quote: "SQLite", prefix: "in ", suffix: ".", text: "@agent really?" };
		const added = await inject({ method: "POST", url, payload: body });
		expect(added.statusCode).toBe(201);
		expect(added.json()).toMatchObject({ quote: "SQLite", mentionsAgent: true, author: "user", resolved: false });
		expect((await documents.history(LOCAL_USER_ID, id)).map((e) => e.type)).toEqual(["mention"]);
		const commentId = added.json().id;
		expect(
			(await inject({ method: "PATCH", url: `${url}/${commentId}`, payload: { resolved: true } })).statusCode,
		).toBe(200);
		expect((await inject({ method: "GET", url: `/api/documents/${id}` })).json().comments[0].resolved).toBe(true);
		expect((await inject({ method: "POST", url, payload: { ...body, text: "" } })).statusCode).toBe(400);
		expect((await inject({ method: "POST", url, payload: { ...body, sectionId: "ghost" } })).statusCode).toBe(400);
	});

	it("closes and reopens, refusing changes while closed", async () => {
		const { id } = await create();
		await inject({ method: "POST", url: `/api/documents/${id}/close` });
		expect((await inject({ method: "PUT", url: `/api/documents/${id}/draft`, payload: {} })).statusCode).toBe(409);
		await inject({ method: "POST", url: `/api/documents/${id}/reopen` });
		expect((await inject({ method: "PUT", url: `/api/documents/${id}/draft`, payload: {} })).statusCode).toBe(200);
	});

	it("exports the document as markdown with the answers in place", async () => {
		const { id } = await create();
		await inject({
			method: "PUT",
			url: `/api/documents/${id}/draft`,
			payload: { choix: { selected: ["a"], text: "" } },
		});
		await inject({ method: "POST", url: `/api/documents/${id}/send` });
		const response = await inject({ method: "GET", url: `/api/documents/${id}/export.md` });
		expect(response.statusCode).toBe(200);
		expect(response.headers["content-type"]).toContain("text/markdown");
		expect(response.body).toContain("> **Answer:** A");
		expect(response.body).not.toContain("<!--");
	});
});
