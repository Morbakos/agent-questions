import type { DocumentView, Question, SessionSummary, SessionView } from "@agent-questions/shared";
import { ApiService } from "../app/core/api";

export const singleQuestion = (overrides: Partial<Question> = {}): Question => ({
	id: "choice",
	header: "Choice",
	prompt: "Which one to **choose**?",
	type: "single",
	options: [
		{ id: "a", label: "Option A", description: "The first", recommended: true },
		{ id: "b", label: "Option B" },
	],
	...overrides,
});

export const multiQuestion = (overrides: Partial<Question> = {}): Question => ({
	id: "multi",
	prompt: "Which ones?",
	type: "multi",
	options: [
		{ id: "x", label: "X" },
		{ id: "y", label: "Y" },
	],
	...overrides,
});

export const textQuestion = (overrides: Partial<Question> = {}): Question => ({
	id: "free",
	header: "Free",
	prompt: "Why?",
	type: "text",
	...overrides,
});

export const sessionView = (overrides: Partial<SessionView> = {}): SessionView => ({
	id: "s1",
	title: "My session",
	status: "pending",
	revision: 0,
	questions: [singleQuestion(), textQuestion()],
	draft: {},
	answers: null,
	declineReason: null,
	...overrides,
});

export const sessionSummary = (overrides: Partial<SessionSummary> = {}): SessionSummary => ({
	id: "s1",
	title: "My session",
	status: "pending",
	createdAt: new Date(2026, 9, 28, 14, 30).getTime(),
	answeredAt: null,
	questionCount: 2,
	...overrides,
});

/** A document with two sections: "Storage" (holding the `choice` question) and "Retention" (holding `free`). */
export const documentView = (overrides: Partial<DocumentView> = {}): DocumentView => ({
	id: "d1",
	title: "My document",
	status: "open",
	revision: 0,
	sections: [
		{ id: "storage", title: "Storage", markdown: "# Storage\n\nWe use SQLite.\n<!-- question: choice -->" },
		{ id: "retention", title: "Retention", markdown: "# Retention\n\nHow long?\n<!-- question: free -->" },
	],
	questions: [singleQuestion(), textQuestion()],
	answers: {},
	draft: {},
	comments: [],
	createdAt: 1,
	updatedAt: 1,
	...overrides,
});

/** Test double of `ApiService`: each method is a `vi.fn()` configurable per test. */
export function apiMock() {
	return {
		list: vi.fn<ApiService["list"]>(),
		history: vi.fn<ApiService["history"]>().mockResolvedValue({ items: [], nextBefore: null }),
		get: vi.fn<ApiService["get"]>(),
		saveDraft: vi.fn<ApiService["saveDraft"]>().mockResolvedValue({}),
		submit: vi.fn<ApiService["submit"]>().mockResolvedValue({}),
		decline: vi.fn<ApiService["decline"]>().mockResolvedValue({}),
		listDocuments: vi.fn<ApiService["listDocuments"]>().mockResolvedValue([]),
		getDocument: vi.fn<ApiService["getDocument"]>(),
		saveDocumentDraft: vi.fn<ApiService["saveDocumentDraft"]>().mockResolvedValue({}),
		sendDocument: vi.fn<ApiService["sendDocument"]>().mockResolvedValue({ sent: 1 }),
		addComment: vi.fn<ApiService["addComment"]>(),
		setCommentResolved: vi.fn<ApiService["setCommentResolved"]>().mockResolvedValue({}),
		closeDocument: vi.fn<ApiService["closeDocument"]>().mockResolvedValue({}),
		reopenDocument: vi.fn<ApiService["reopenDocument"]>().mockResolvedValue({}),
		exportDocument: vi.fn<ApiService["exportDocument"]>().mockResolvedValue("# md"),
	};
}

export type ApiMock = ReturnType<typeof apiMock>;
