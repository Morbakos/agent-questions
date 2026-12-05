import { HttpErrorResponse } from "@angular/common/http";
import { TestBed } from "@angular/core/testing";
import { Title } from "@angular/platform-browser";
import { type ApiMock, apiMock, documentView, singleQuestion, textQuestion } from "../../../testing/fixtures";
import { ApiService } from "../../core/api";
import { DRAFT_DELAY_MS, POLL_MS } from "../session/session-state";
import { DocumentState } from "./document-state";

describe("DocumentState", () => {
	let api: ApiMock;
	let state: DocumentState;

	beforeEach(() => {
		vi.useFakeTimers();
		api = apiMock();
		TestBed.configureTestingModule({ providers: [DocumentState, { provide: ApiService, useValue: api }] });
		state = TestBed.inject(DocumentState);
	});

	afterEach(() => vi.useRealTimers());

	const ready = async (view = documentView()) => {
		api.getDocument.mockResolvedValue(view);
		await state.init(view.id);
	};

	it("shows the document title in the browser tab, and a placeholder while loading", async () => {
		const title = TestBed.inject(Title);
		TestBed.tick();
		expect(title.getTitle()).toBe("Loading…");
		await ready(documentView({ title: "Storage design" }));
		TestBed.tick();
		expect(title.getTitle()).toBe("Storage design");
	});

	it("follows a title the agent changed, even before the new text is reloaded", async () => {
		await ready();
		api.getDocument.mockResolvedValue(documentView({ revision: 1, title: "Renamed" }));
		await vi.advanceTimersByTimeAsync(POLL_MS);
		TestBed.tick();
		expect(TestBed.inject(Title).getTitle()).toBe("Renamed");
	});

	it("is missing when the document cannot be loaded", async () => {
		api.getDocument.mockRejectedValue(new HttpErrorResponse({ status: 404 }));
		await state.init("x");
		expect(state.state()).toBe("missing");
		TestBed.tick();
		expect(TestBed.inject(Title).getTitle()).toBe("Document not found");
	});

	it("starts each question from the draft, else the confirmed answer, else empty", async () => {
		await ready(
			documentView({
				draft: { choice: { selected: ["b"], text: "" } },
				answers: { free: { selected: [], text: "6" } },
			}),
		);
		expect(state.answers()).toEqual({
			choice: { selected: ["b"], text: "" },
			free: { selected: [], text: "6" },
		});
	});

	it("saves the draft silently after a delay, once for several edits", async () => {
		await ready();
		state.onAnswer("choice", { selected: ["a"], text: "" });
		state.onAnswer("choice", { selected: ["b"], text: "" });
		expect(api.saveDocumentDraft).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS);
		expect(api.saveDocumentDraft).toHaveBeenCalledTimes(1);
		expect(api.saveDocumentDraft.mock.calls[0]?.[1]["choice"]).toEqual({ selected: ["b"], text: "" });
		expect(state.draftFailed()).toBe(false);
	});

	it("flags a draft that could not be saved", async () => {
		await ready();
		api.saveDocumentDraft.mockRejectedValue(new HttpErrorResponse({ status: 500 }));
		state.onAnswer("choice", { selected: ["a"], text: "" });
		await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS);
		expect(state.draftFailed()).toBe(true);
	});

	describe("unsent answers", () => {
		it("counts the complete answers that differ from the confirmed ones", async () => {
			await ready(documentView({ answers: { choice: { selected: ["a"], text: "" } } }));
			expect(state.unsent()).toEqual([]);
			state.onAnswer("choice", { selected: ["b"], text: "" });
			state.onAnswer("free", { selected: [], text: "  " });
			expect(state.unsent().map((q) => q.id)).toEqual(["choice"]);
		});

		it("does not count an answer that goes back to the confirmed value", async () => {
			await ready(documentView({ answers: { choice: { selected: ["a"], text: "" } } }));
			state.onAnswer("choice", { selected: ["b"], text: "" });
			state.onAnswer("choice", { selected: ["a"], text: "" });
			expect(state.unsent()).toEqual([]);
		});
	});

	describe("send", () => {
		it("stores the draft, sends, reloads, and returns how many were confirmed", async () => {
			await ready();
			state.onAnswer("choice", { selected: ["a"], text: "" });
			api.getDocument.mockResolvedValue(
				documentView({ answers: { choice: { selected: ["a"], text: "" } }, updatedAt: 2 }),
			);
			expect(await state.send()).toBe(1);
			expect(api.saveDocumentDraft.mock.invocationCallOrder[0]).toBeLessThan(
				api.sendDocument.mock.invocationCallOrder[0] ?? 0,
			);
			expect(state.unsent()).toEqual([]);
			expect(state.doc()?.answers["choice"]).toEqual({ selected: ["a"], text: "" });
		});

		it("shows the server's message and returns null on failure", async () => {
			await ready();
			api.sendDocument.mockRejectedValue(
				new HttpErrorResponse({ status: 422, error: { error: "Invalid answers" } }),
			);
			expect(await state.send()).toBeNull();
			expect(state.error()).toContain("Invalid answers");
			expect(state.sending()).toBe(false);
		});
	});

	describe("polling", () => {
		it("offers an agent rewrite instead of applying it, and keeps what the user typed", async () => {
			await ready();
			state.onAnswer("choice", { selected: ["b"], text: "" });
			api.getDocument.mockResolvedValue(documentView({ revision: 1, title: "x" }));
			await vi.advanceTimersByTimeAsync(POLL_MS);
			expect(state.doc()?.revision).toBe(0);
			expect(state.available()?.revision).toBe(1);
			state.applyAvailable();
			expect(state.doc()?.revision).toBe(1);
			expect(state.available()).toBeNull();
			expect(state.answers()["choice"]).toEqual({ selected: ["b"], text: "" });
		});

		it("keeps the text on screen while a new version waits, but follows the comments", async () => {
			await ready();
			const sections = [
				{ id: "storage", title: "Storage", markdown: "# Storage\n\nRewritten.\n<!-- question: choice -->" },
			];
			api.getDocument.mockResolvedValue(documentView({ revision: 1, sections, status: "closed" }));
			await vi.advanceTimersByTimeAsync(POLL_MS);
			expect(state.doc()?.sections).toHaveLength(2);
			expect(state.closed()).toBe(true);
			expect(state.available()?.sections).toEqual(sections);
		});

		it("drops the typed options that the agent removed", async () => {
			await ready();
			state.onAnswer("choice", { selected: ["b"], text: "" });
			api.getDocument.mockResolvedValue(
				documentView({ revision: 1, questions: [singleQuestion({ options: [{ id: "a", label: "A" }] })] }),
			);
			await vi.advanceTimersByTimeAsync(POLL_MS);
			state.applyAvailable();
			expect(state.answers()["choice"]?.selected).toEqual([]);
		});

		it("does not flag its own draft saves as a change", async () => {
			await ready();
			api.getDocument.mockResolvedValue(
				documentView({ draft: { choice: { selected: ["a"], text: "" } }, updatedAt: 9 }),
			);
			await vi.advanceTimersByTimeAsync(POLL_MS);
			expect(state.available()).toBeNull();
		});

		it("flags the questions the agent added until the user answers or opens them", async () => {
			await ready();
			api.getDocument.mockResolvedValue(
				documentView({
					revision: 1,
					questions: [
						singleQuestion(),
						textQuestion(),
						singleQuestion({ id: "n1" }),
						singleQuestion({ id: "n2" }),
					],
				}),
			);
			await vi.advanceTimersByTimeAsync(POLL_MS);
			expect(state.fresh().size).toBe(0);
			state.applyAvailable();
			expect([...state.fresh()]).toEqual(["n1", "n2"]);
			state.onAnswer("n1", { selected: ["a"], text: "" });
			state.seen("n2");
			expect(state.fresh().size).toBe(0);
		});

		it("does not flag the questions of the first load", async () => {
			await ready();
			expect(state.fresh().size).toBe(0);
		});

		it("picks up a reply of the agent in a thread", async () => {
			await ready();
			const reply = {
				id: "c2",
				sectionId: "storage",
				quote: "SQLite",
				prefix: "",
				suffix: "",
				text: "Because",
				author: "agent" as const,
				parentId: "c1",
				mentionsAgent: false,
				resolved: false,
				createdAt: 2,
			};
			api.getDocument.mockResolvedValue(documentView({ comments: [reply] }));
			await vi.advanceTimersByTimeAsync(POLL_MS);
			expect(state.doc()?.comments).toHaveLength(1);
			expect(state.available()).toBeNull();
		});
	});

	it("closes and reopens, then reloads", async () => {
		await ready();
		api.getDocument.mockResolvedValue(documentView({ status: "closed" }));
		await state.setClosed(true);
		expect(api.closeDocument).toHaveBeenCalledWith("d1");
		expect(state.closed()).toBe(true);
		api.getDocument.mockResolvedValue(documentView({ status: "open" }));
		await state.setClosed(false);
		expect(api.reopenDocument).toHaveBeenCalledWith("d1");
		expect(state.closed()).toBe(false);
	});

	it("adds a comment and resolves a thread", async () => {
		await ready();
		const comment = { sectionId: "storage", quote: "SQLite", prefix: "", suffix: "", text: "@agent hi" };
		expect(await state.addComment(comment)).toBe(true);
		expect(api.addComment).toHaveBeenCalledWith("d1", comment);
		await state.setResolved("c1", true);
		expect(api.setCommentResolved).toHaveBeenCalledWith("d1", "c1", true);
	});
});
