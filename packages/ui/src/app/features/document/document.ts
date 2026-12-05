import {
	ChangeDetectionStrategy,
	Component,
	DestroyRef,
	ElementRef,
	HostListener,
	Injector,
	afterNextRender,
	OnInit,
	computed,
	effect,
	inject,
	signal,
	untracked,
	viewChild,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatCardModule } from "@angular/material/card";
import { MatChipsModule } from "@angular/material/chips";
import { MatFormFieldModule } from "@angular/material/form-field";
import { MatInputModule } from "@angular/material/input";
import { MatProgressBarModule } from "@angular/material/progress-bar";
import { MatListModule } from "@angular/material/list";
import { MatSnackBar } from "@angular/material/snack-bar";
import { MatTabsModule } from "@angular/material/tabs";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { type TextAnnotation, type TextAnnotator, createTextAnnotator } from "@recogito/text-annotator";
import { type Answer, type Question, parseBlocks, sameAnswer } from "@agent-questions/shared";
import { AnsweredQuestionComponent } from "../../shared/answered-question/answered-question";
import { MarkdownPipe } from "../../shared/markdown.pipe";
import { QuestionComponent } from "../session/question/question";
import { CommentsComponent } from "./comments/comments";
import { type QuestionEntry, QuestionsListComponent } from "./questions-list/questions-list";
import { DocumentState } from "./document-state";
import { type QuoteSelector, describeQuote, findQuote, scopeOf } from "./quote";

interface Draft {
	sectionId: string;
	annotationId: string;
	quote: QuoteSelector;
	/** Position of the popover inside the layout (px). */
	x: number;
	y: number;
	/** Position of the comment button: just above the end of the highlight, under the pointer's reach and never over the selected text. */
	buttonX: number;
	buttonY: number;
}

/**
 * A document with questions inside it. Text is the agent's markdown (rendered as everywhere else); each question sits
 * where its marker is. Comments are anchored on a selected passage: Recogito does the selection and the highlights, and
 * `findQuote` re-finds the passage after the agent rewrites the text (a lost passage shows as "outdated").
 */
@Component({
	selector: "app-document",
	imports: [
		AnsweredQuestionComponent,
		CommentsComponent,
		FormsModule,
		MarkdownPipe,
		MatButtonModule,
		MatCardModule,
		MatChipsModule,
		MatFormFieldModule,
		MatInputModule,
		MatListModule,
		MatProgressBarModule,
		MatTabsModule,
		QuestionComponent,
		QuestionsListComponent,
		RouterLink,
	],
	providers: [DocumentState],
	changeDetection: ChangeDetectionStrategy.OnPush,
	styleUrl: "./document.scss",
	templateUrl: "./document.html",
})
export class DocumentComponent implements OnInit {
	private readonly route = inject(ActivatedRoute);
	protected readonly state = inject(DocumentState);
	private readonly injector = inject(Injector);
	private readonly snack = inject(MatSnackBar);
	private readonly root = viewChild<ElementRef<HTMLElement>>("root");
	private readonly layout = viewChild<ElementRef<HTMLElement>>("layout");

	protected readonly draft = signal<Draft | null>(null);
	/** Passage just highlighted, waiting for the user to choose "Comment". */
	protected readonly picked = signal<Draft | null>(null);
	protected readonly draftText = signal("");
	protected readonly commenting = signal(false);
	/** Root comments whose passage was not found after the last render. */
	protected readonly outdated = signal<ReadonlySet<string>>(new Set());

	/** Sections cut at the question markers: markdown chunks and questions, in order. */
	protected readonly sections = computed(() =>
		(this.state.doc()?.sections ?? []).map(({ id, title, markdown }) => ({
			id,
			title,
			blocks: parseBlocks(markdown),
		})),
	);
	private readonly questionById = computed(
		() => new Map((this.state.doc()?.questions ?? []).map((q) => [q.id, q] as const)),
	);

	/** Every question in reading order, with its status, for the list in the side column. */
	protected readonly entries = computed<QuestionEntry[]>(() => {
		const questions = this.state.doc()?.questions ?? [];
		return questions.map((question) => {
			const first = (question.header ?? question.prompt).split("\n")[0] ?? "";
			const label = first.replace(/[#*_`>]/g, "").trim() || question.id;
			const status = this.state.fresh().has(question.id) ? "new" : (this.sendState(question) ?? "todo");
			return { id: question.id, label, status };
		});
	});

	/** Tab of the side column: 0 lists the questions, 1 the comments. */
	protected readonly sideTab = signal(0);
	protected readonly commentCount = computed(
		() => (this.state.doc()?.comments ?? []).filter(({ parentId }) => parentId === null).length,
	);

	/** Headings of the rendered text, for the outline tab (read from the DOM, so it always matches what is on screen). */
	protected readonly outline = signal<{ level: number; text: string }[]>([]);
	private headings: HTMLElement[] = [];

	private annotator: TextAnnotator | null = null;

	constructor() {
		inject(DestroyRef).onDestroy(() => this.annotator?.destroy());
		effect(() => {
			const root = this.root();
			if (root && !this.annotator) {
				untracked(() => this.start(root.nativeElement));
			}
		});
		// Any change of the rendered text or of the comments re-anchors them once Angular has patched the DOM.
		effect(() => {
			this.state.doc();
			afterNextRender(
				() => {
					this.sync();
					this.readOutline();
				},
				{ injector: this.injector },
			);
		});
	}

	ngOnInit(): void {
		void this.state.init(this.route.snapshot.paramMap.get("id") ?? "");
	}

	protected question(id: string): Question | undefined {
		return this.questionById().get(id);
	}

	protected confirmed(question: Question): Answer | undefined {
		return this.state.doc()?.answers[question.id];
	}

	/** What to tell the user about a question: sent to the agent, or typed but not sent yet. */
	protected sendState(question: Question): "sent" | "unsent" | null {
		const typed = this.state.answers()[question.id];
		const confirmed = this.confirmed(question);
		if (this.state.unsent().some((q) => q.id === question.id)) {
			return "unsent";
		}
		return confirmed && typed && sameAnswer(typed, confirmed) ? "sent" : null;
	}

	private readOutline() {
		this.headings = Array.from(
			this.root()?.nativeElement.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6") ?? [],
		);
		this.outline.set(
			this.headings.map((heading) => ({
				level: Number(heading.tagName.slice(1)),
				text: heading.textContent?.trim() ?? "",
			})),
		);
	}

	protected goToHeading(index: number) {
		this.headings[index]?.scrollIntoView({ behavior: "smooth", block: "start" });
	}

	/** Brings a question into view and flags it as seen. */
	protected goTo(id: string) {
		this.root()
			?.nativeElement.querySelector(`[data-question="${CSS.escape(id)}"]`)
			?.scrollIntoView({
				behavior: "smooth",
				block: "center",
			});
		this.state.seen(id);
	}

	private chunks(): HTMLElement[] {
		return Array.from(this.root()?.nativeElement.querySelectorAll<HTMLElement>(".chunk") ?? []);
	}

	private start(element: HTMLElement) {
		this.annotator = createTextAnnotator(element, {
			renderer: "CSS_HIGHLIGHTS",
			annotatingEnabled: true,
			// Recogito anchors by character positions and drifts silently: resolve the stored quote ourselves.
			selectorReviveFn: (selector: { quote: string; prefix?: string; suffix?: string; range?: Range }) => {
				if (selector.range) {
					return selector;
				}
				const range = findQuote(
					{ exact: selector.quote, prefix: selector.prefix ?? "", suffix: selector.suffix ?? "" },
					this.chunks(),
				);
				return range ? { ...selector, range } : [];
			},
		} as never);
		this.annotator.on("createAnnotation", (annotation) => this.onSelected(annotation));
	}

	private onSelected(annotation: TextAnnotation) {
		const range = (annotation.target.selector[0] as { range?: Range } | undefined)?.range;
		const scope = range ? scopeOf(range, this.chunks()) : null;
		if (this.state.closed() || !range || !scope) {
			this.annotator?.removeAnnotation(annotation.id);
			if (range && !scope && !this.state.closed()) {
				this.snack.open("Select text inside a single block (not across a question).", "OK", { duration: 4000 });
			}
			return;
		}
		// Readers highlight as they read: only offer a button, the comment box opens when they ask for it.
		this.dropPicked();
		const rect = range.getBoundingClientRect();
		const end = Array.from(range.getClientRects()).at(-1) ?? rect;
		const layout = this.layout()?.nativeElement.getBoundingClientRect();
		this.picked.set({
			sectionId: scope.dataset["section"] ?? "",
			annotationId: annotation.id,
			quote: describeQuote(range, scope),
			x: Math.max(0, Math.min(rect.left - (layout?.left ?? 0), (layout?.width ?? 0) - 340)),
			y: rect.bottom - (layout?.top ?? 0) + 8,
			buttonX: Math.min(end.right - (layout?.left ?? 0) - 20, (layout?.width ?? 0) - 48),
			buttonY: end.top - (layout?.top ?? 0) - 48,
		});
	}

	/** Forgets the picked passage and its temporary highlight. */
	private dropPicked() {
		const picked = this.picked();
		if (picked) {
			this.annotator?.removeAnnotation(picked.annotationId);
			this.picked.set(null);
		}
	}

	/** Opens the comment box on the picked passage (replacing a box left open on another one). */
	protected comment() {
		const picked = this.picked();
		if (!picked) {
			return;
		}
		const previous = this.draft();
		if (previous) {
			this.annotator?.removeAnnotation(previous.annotationId);
		}
		this.draftText.set("");
		this.draft.set(picked);
		this.picked.set(null);
	}

	/** A click elsewhere collapses the selection: the button goes away with it. */
	@HostListener("document:selectionchange")
	protected onSelectionChange() {
		if (this.picked() && window.getSelection()?.isCollapsed) {
			this.dropPicked();
		}
	}

	/** Pushes the open comments to Recogito (which calls `selectorReviveFn`) and records which ones were not found. */
	private sync() {
		const annotator = this.annotator;
		const doc = this.state.doc();
		if (!annotator || !doc) {
			return;
		}
		const now = new Date().toISOString();
		const roots = doc.comments.filter((comment) => comment.parentId === null);
		const open = roots.filter((comment) => !comment.resolved);
		annotator.setAnnotations(
			open.map(({ id, quote, prefix, suffix }) => ({
				id,
				bodies: [],
				target: {
					annotation: id,
					created: now as never,
					updated: now as never,
					selector: [{ quote, prefix, suffix, start: 0, end: 0 }],
				},
			})) as never,
		);
		const chunks = this.chunks();
		this.outdated.set(
			new Set(
				roots
					.filter(({ quote, prefix, suffix }) => findQuote({ exact: quote, prefix, suffix }, chunks) === null)
					.map(({ id }) => id),
			),
		);
	}

	protected async saveComment() {
		const draft = this.draft();
		const text = this.draftText().trim();
		if (!draft || text === "" || this.commenting()) {
			return;
		}
		this.commenting.set(true);
		const ok = await this.state.addComment({
			sectionId: draft.sectionId,
			quote: draft.quote.exact,
			prefix: draft.quote.prefix,
			suffix: draft.quote.suffix,
			text,
		});
		this.commenting.set(false);
		if (ok) {
			this.annotator?.removeAnnotation(draft.annotationId);
			this.draft.set(null);
			this.sideTab.set(1);
		}
	}

	protected cancelComment() {
		const draft = this.draft();
		if (draft) {
			this.annotator?.removeAnnotation(draft.annotationId);
		}
		this.draft.set(null);
	}

	protected async send() {
		const sent = await this.state.send();
		if (sent !== null) {
			this.snack.open(
				sent === 0 ? "Nothing new to send." : `Sent ${sent} ${sent === 1 ? "answer" : "answers"} to the agent.`,
				"OK",
				{ duration: 4000 },
			);
		}
	}

	protected async copy() {
		try {
			await navigator.clipboard.writeText(await this.state.exportMarkdown());
			this.snack.open("Markdown copied.", "OK", { duration: 3000 });
		} catch {
			this.snack.open("Could not copy: use Download instead.", "OK", { duration: 4000 });
		}
	}
}
