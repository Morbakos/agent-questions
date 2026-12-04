import type { Client } from "@modelcontextprotocol/client";
import { connectMcpClient } from "@nestjs/mcp/testing";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LOCAL_USER_ID } from "@app/auth/domain/principal.js";
import { DocumentsService } from "@app/documents/documents.service.js";
import { createTestApplication, singleQuestion, testConfig, textQuestion } from "@server/test-helpers.js";

let app: NestFastifyApplication;
let client: Client;
let user: DocumentsService;

/** The document tools of a full application, called through a real MCP client. The "user" is the service, as the UI API would. */
beforeEach(async () => {
	app = await createTestApplication({ config: testConfig({ defaultWaitSeconds: 0 }) });
	await app.init();
	await app.getHttpAdapter().getInstance().ready();
	user = app.get(DocumentsService);
	client = await connectMcpClient(app);
});

afterEach(async () => {
	await client.close();
	await app.close();
});

const tryParse = (text: string): ReturnType<typeof JSON.parse> => {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
};

async function call(name: string, args: Record<string, unknown>) {
	const result = await client.callTool({ name, arguments: args });
	const text = (result.content as { type: string; text: string }[])[0]?.text ?? "";
	return { isError: result.isError === true, text, json: result.isError ? undefined : tryParse(text) };
}

const MARKDOWN =
	"# Storage\n\nWe keep sessions in SQLite.\n<!-- question: choix -->\n\n# Retention\n\nHow long?\n<!-- question: libre -->";
const questions = [singleQuestion(), textQuestion()];
const create = async () => (await call("create_document", { title: "Plan", markdown: MARKDOWN, questions })).json;
const answer = async (id: string, draft: Record<string, unknown>) => {
	await user.saveDraft(LOCAL_USER_ID, id, draft as never);
	return user.send(LOCAL_USER_ID, id);
};

describe("tools/list", () => {
	it("exposes the document tools with the right hints", async () => {
		const { tools } = await client.listTools();
		const names = tools.map((tool) => tool.name);
		for (const name of [
			"create_document",
			"update_document",
			"remove_sections",
			"wait_for_changes",
			"get_document",
			"reply_to_comment",
			"close_document",
			"reopen_document",
		]) {
			expect(names).toContain(name);
		}
		const hints = Object.fromEntries(tools.map(({ name, annotations }) => [name, annotations]));
		expect(hints.remove_sections?.destructiveHint).toBe(true);
		expect(hints.get_document?.readOnlyHint).toBe(true);
		expect(hints.update_document?.destructiveHint).toBe(false);
	});

	it("tells the agent about the markers, and never to ask for approval of a plan", async () => {
		const { tools } = await client.listTools();
		const created = tools.find((tool) => tool.name === "create_document")?.description ?? "";
		expect(created).toContain("<!-- question: <id> -->");
		expect(created).toContain("NOT for asking the user to approve your plan");
		expect(tools.find((tool) => tool.name === "wait_for_changes")?.description).toContain("@agent");
	});
});

describe("create_document", () => {
	it("returns the document id, its address and the sections cut from the headings", async () => {
		const result = await create();
		expect(result).toMatchObject({
			status: "open",
			revision: 0,
			url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:4317\/d\/[0-9a-f-]{36}$/),
			sections: [
				{ id: "storage", title: "Storage" },
				{ id: "retention", title: "Retention" },
			],
			question_ids: ["choix", "libre"],
		});
	});

	it("refuses markers and questions that differ and says so", async () => {
		const result = await call("create_document", { title: "Plan", markdown: MARKDOWN, questions: [questions[0]] });
		expect(result.isError).toBe(true);
		expect(result.text).toContain("do not match");
	});

	it("refuses sections and markdown together", async () => {
		const result = await call("create_document", { title: "Plan", markdown: "x", sections: [{ markdown: "y" }] });
		expect(result.isError).toBe(true);
	});
});

describe("wait_for_changes", () => {
	it("answers 'pending' with advice when nothing happened", async () => {
		const { document_id } = await create();
		const { json } = await call("wait_for_changes", { document_id, wait_seconds: 0 });
		expect(json).toMatchObject({ status: "pending", events: [] });
		expect(json.message).toContain("wait_for_changes");
	});

	it("reports an answer once, with option labels, then nothing", async () => {
		const { document_id } = await create();
		await answer(document_id, { choix: { selected: ["b"], text: "" } });
		const { json } = await call("wait_for_changes", { document_id, wait_seconds: 0 });
		expect(json.status).toBe("changes");
		expect(json.events).toMatchObject([
			{ seq: 1, type: "answered", question_id: "choix", after: { selected: [{ id: "b", label: "B" }] } },
		]);
		expect((await call("wait_for_changes", { document_id, wait_seconds: 0 })).json.status).toBe("pending");
	});

	it("reports a changed answer with the value before and after", async () => {
		const { document_id } = await create();
		await answer(document_id, { choix: { selected: ["a"], text: "" } });
		await call("wait_for_changes", { document_id, wait_seconds: 0 });
		await answer(document_id, { choix: { selected: ["b"], text: "" } });
		const { json } = await call("wait_for_changes", { document_id, wait_seconds: 0 });
		expect(json.events).toMatchObject([
			{
				type: "answer_changed",
				question_id: "choix",
				before: { selected: [{ id: "a", label: "A" }] },
				after: { selected: [{ id: "b", label: "B" }] },
			},
		]);
	});

	it("returns as soon as the user answers while it waits", async () => {
		const { document_id } = await create();
		const waiting = call("wait_for_changes", { document_id, wait_seconds: 30 });
		await new Promise((resolve) => setTimeout(resolve, 50));
		await answer(document_id, { libre: { selected: [], text: "6 months" } });
		const { json } = await waiting;
		expect(json.events).toMatchObject([{ type: "answered", question_id: "libre", after: { text: "6 months" } }]);
	});

	it("wakes up on a mention with the quote and the thread, not on a comment without one", async () => {
		const { document_id } = await create();
		const input = { sectionId: "storage", quote: "SQLite", prefix: "in ", suffix: "." };
		await user.addComment(LOCAL_USER_ID, document_id, { ...input, text: "just a note" });
		expect((await call("wait_for_changes", { document_id, wait_seconds: 0 })).json.status).toBe("pending");
		await user.addComment(LOCAL_USER_ID, document_id, { ...input, text: "@agent is this safe?" });
		const { json } = await call("wait_for_changes", { document_id, wait_seconds: 0 });
		expect(json.events).toMatchObject([
			{
				type: "mention",
				comment: {
					section_id: "storage",
					quote: "SQLite",
					text: "@agent is this safe?",
					thread: [{ author: "user" }],
				},
			},
		]);
	});

	it("tells the agent the document is closed instead of waiting", async () => {
		const { document_id } = await create();
		await user.close(LOCAL_USER_ID, document_id);
		const first = (await call("wait_for_changes", { document_id, wait_seconds: 30 })).json;
		expect(first.events).toMatchObject([{ type: "closed" }]);
		const second = (await call("wait_for_changes", { document_id, wait_seconds: 30 })).json;
		expect(second).toMatchObject({ status: "closed", document_status: "closed" });
	});

	it("reports an unknown document as an error the agent can read", async () => {
		const result = await call("wait_for_changes", { document_id: "00000000-0000-4000-8000-000000000000" });
		expect(result.isError).toBe(true);
		expect(result.text).toContain("not found");
	});
});

describe("get_document", () => {
	it("renders the decisions where the questions were, and lists what is still open", async () => {
		const { document_id } = await create();
		await answer(document_id, { choix: { selected: ["b"], text: "", notes: { b: "safer" } } });
		const { text } = await call("get_document", { document_id });
		expect(text).toContain(
			"We keep sessions in SQLite.\n\n> **Question:** Lequel ?\n> **Answer:** B (note: safer)",
		);
		expect(text).toContain("## Unanswered required questions\n- libre");
		expect(text).not.toContain("<!--");
	});

	it("returns json with option labels, and comments and history on request", async () => {
		const { document_id } = await create();
		await answer(document_id, { choix: { selected: ["a"], text: "" } });
		await answer(document_id, { choix: { selected: ["b"], text: "" } });
		await user.addComment(LOCAL_USER_ID, document_id, {
			sectionId: "storage",
			quote: "SQLite",
			prefix: "",
			suffix: "",
			text: "note",
		});
		const plain = (await call("get_document", { document_id, format: "json" })).json;
		expect(plain.answers.choix.selected).toEqual([{ id: "b", label: "B" }]);
		expect(plain.comments).toBeUndefined();
		const full = (
			await call("get_document", { document_id, format: "json", include_comments: true, include_history: true })
		).json;
		expect(full.comments).toHaveLength(1);
		expect(full.history.map((e: { type: string }) => e.type)).toEqual(["answered", "answer_changed"]);
	});

	it("does not consume the events of wait_for_changes", async () => {
		const { document_id } = await create();
		await answer(document_id, { choix: { selected: ["a"], text: "" } });
		await call("get_document", { document_id, include_history: true });
		expect((await call("wait_for_changes", { document_id, wait_seconds: 0 })).json.status).toBe("changes");
	});
});

describe("update_document and remove_sections", () => {
	it("rewrites a section by id and keeps the answer attached to the question", async () => {
		const { document_id } = await create();
		await answer(document_id, { choix: { selected: ["a"], text: "" } });
		const { json } = await call("update_document", {
			document_id,
			sections: [{ id: "storage", markdown: "# Storage\n\nReworded.\n<!-- question: choix -->" }],
			expected_revision: 0,
		});
		expect(json.revision).toBe(1);
		const { text } = await call("get_document", { document_id });
		expect(text).toContain("Reworded.");
		expect(text).toContain("**Answer:** A");
	});

	it("refuses a stale revision and a marker without its question", async () => {
		const { document_id } = await create();
		await call("update_document", { document_id, title: "Plan 2" });
		const stale = await call("update_document", { document_id, title: "x", expected_revision: 0 });
		expect(stale.isError).toBe(true);
		expect(stale.text).toContain("get_document");
		const orphan = await call("update_document", {
			document_id,
			sections: [
				{ id: "retention", markdown: "# Retention\n<!-- question: libre -->\n<!-- question: ghost -->" },
			],
		});
		expect(orphan.isError).toBe(true);
	});

	it("removes a section with its questions", async () => {
		const { document_id } = await create();
		const { json } = await call("remove_sections", { document_id, section_ids: ["retention"] });
		expect(json).toMatchObject({ sections: [{ id: "storage" }], question_ids: ["choix"] });
		expect((await call("remove_sections", { document_id, section_ids: ["storage"] })).isError).toBe(true);
	});

	it("refuses edits once the user closed the document, until it is reopened", async () => {
		const { document_id } = await create();
		await user.close(LOCAL_USER_ID, document_id);
		const refused = await call("update_document", { document_id, title: "x" });
		expect(refused.isError).toBe(true);
		expect(refused.text).toContain("closed");
		await call("reopen_document", { document_id });
		expect((await call("update_document", { document_id, title: "x" })).isError).toBe(false);
	});
});

describe("reply_to_comment", () => {
	it("answers in the thread of a mention and resolves it, without waking anyone", async () => {
		const { document_id } = await create();
		const comment = await user.addComment(LOCAL_USER_ID, document_id, {
			sectionId: "storage",
			quote: "SQLite",
			prefix: "",
			suffix: "",
			text: "@agent why SQLite?",
		});
		await call("wait_for_changes", { document_id, wait_seconds: 0 });
		const reply = await call("reply_to_comment", {
			document_id,
			comment_id: comment.id,
			text: "Single file.",
			resolve: true,
		});
		expect(reply.json).toMatchObject({ thread_id: comment.id, resolved: true });
		const thread = await user.listComments(LOCAL_USER_ID, document_id);
		expect(thread.map((c) => [c.author, c.resolved])).toEqual([
			["user", true],
			["agent", false],
		]);
		expect((await call("wait_for_changes", { document_id, wait_seconds: 0 })).json.status).toBe("pending");
	});
});

describe("close_document / reopen_document", () => {
	it("closes and reopens, and the agent can see it as events", async () => {
		const { document_id } = await create();
		expect((await call("close_document", { document_id })).json.status).toBe("closed");
		expect((await call("reopen_document", { document_id })).json.status).toBe("open");
		const { json } = await call("wait_for_changes", { document_id, wait_seconds: 0 });
		expect(json.events.map((e: { type: string }) => e.type)).toEqual(["closed", "reopened"]);
	});
});
