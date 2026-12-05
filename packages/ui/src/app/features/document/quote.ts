export interface QuoteSelector {
	exact: string;
	prefix: string;
	suffix: string;
}

const CONTEXT = 32;

/** Concatenated text nodes of an element: the "document text" on which quotes are matched. */
export function textOf(container: Node): string {
	const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
	let text = "";
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		text += node.nodeValue;
	}
	return text;
}

/** Offset of a DOM position inside the text of `container`. */
export function offsetOf(container: Node, node: Node, offset: number): number {
	const before = document.createRange();
	before.setStart(container, 0);
	before.setEnd(node, offset);
	return before.toString().length;
}

export function rangeFromOffsets(container: Node, start: number, end: number): Range | null {
	const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
	const range = document.createRange();
	let position = 0;
	let startSet = false;
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const length = (node.nodeValue ?? "").length;
		if (!startSet && start < position + length) {
			range.setStart(node, start - position);
			startSet = true;
		}
		if (startSet && end <= position + length) {
			range.setEnd(node, end - position);
			return range;
		}
		position += length;
	}
	return null;
}

/** The scope (one markdown chunk) holding a range, or null when it leaves a chunk (question block, between chunks). */
export function scopeOf(range: Range, scopes: readonly HTMLElement[]): HTMLElement | null {
	return scopes.find((scope) => scope.contains(range.startContainer) && scope.contains(range.endContainer)) ?? null;
}

/** W3C text quote of a range: the quoted text and up to 32 characters on each side, taken inside its scope. */
export function describeQuote(range: Range, scope: HTMLElement): QuoteSelector {
	const text = textOf(scope);
	const exact = range.toString();
	const start = offsetOf(scope, range.startContainer, range.startOffset);
	return {
		exact,
		prefix: text.slice(Math.max(0, start - CONTEXT), start),
		suffix: text.slice(start + exact.length, start + exact.length + CONTEXT),
	};
}

/**
 * Finds a quote again. A unique occurrence is accepted even if its neighbours changed; with several occurrences both
 * sides of the context must agree for at least a quarter of their length, otherwise null (the comment is "outdated").
 * Never guesses: a wrong anchor is worse than none.
 */
export function findQuote({ exact, prefix, suffix }: QuoteSelector, scopes: readonly HTMLElement[]): Range | null {
	const found: { scope: HTMLElement; index: number; before: number; after: number }[] = [];
	for (const scope of scopes) {
		const text = textOf(scope);
		for (let i = text.indexOf(exact); exact !== "" && i !== -1; i = text.indexOf(exact, i + 1)) {
			let before = 0;
			let after = 0;
			while (before < prefix.length && text[i - 1 - before] === prefix[prefix.length - 1 - before]) {
				before++;
			}
			while (after < suffix.length && text[i + exact.length + after] === suffix[after]) {
				after++;
			}
			found.push({ scope, index: i, before, after });
		}
	}
	if (found.length === 0) {
		return null;
	}
	const best = found.reduce((a, b) => (b.before + b.after > a.before + a.after ? b : a));
	if (found.length > 1 && (best.before < prefix.length / 4 || best.after < suffix.length / 4)) {
		return null;
	}
	return rangeFromOffsets(best.scope, best.index, best.index + exact.length);
}
