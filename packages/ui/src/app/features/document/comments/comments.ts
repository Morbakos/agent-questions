import { DatePipe } from "@angular/common";
import { ChangeDetectionStrategy, Component, computed, input, output } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import type { DocumentCommentView } from "@agent-questions/shared";
import { MarkdownPipe } from "../../../shared/markdown.pipe";

interface Thread {
	root: DocumentCommentView;
	replies: DocumentCommentView[];
}

/** The comments of a document, grouped in threads (a user comment and the agent's replies). Read-only except resolving. */
@Component({
	selector: "app-comments",
	imports: [DatePipe, MarkdownPipe, MatButtonModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	styleUrl: "./comments.scss",
	templateUrl: "./comments.html",
})
export class CommentsComponent {
	readonly comments = input.required<DocumentCommentView[]>();
	/** Ids of the root comments whose quoted passage can no longer be found in the text. */
	readonly outdated = input<ReadonlySet<string>>(new Set());
	readonly disabled = input(false);
	readonly resolve = output<{ id: string; resolved: boolean }>();

	protected readonly threads = computed<Thread[]>(() =>
		this.comments()
			.filter((comment) => comment.parentId === null)
			.map((root) => ({ root, replies: this.comments().filter((comment) => comment.parentId === root.id) })),
	);
}
