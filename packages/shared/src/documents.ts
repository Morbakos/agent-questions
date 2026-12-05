// Pure logic on documents (markdown with question markers), without zod: the UI imports it at runtime.

/** A question marker: `<!-- question: id -->`, alone on its line. Ids follow the question id rule (snake_case). */
const MARKER = /^\s{0,3}<!--\s*question:\s*([a-z0-9_]{1,64})\s*-->\s*$/;
const FENCE = /^\s{0,3}(```|~~~)/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;

export type DocumentBlock = { type: "markdown"; markdown: string } | { type: "question"; id: string };

export interface DocumentSection {
	/** Heading text without the `#`, or "" for the text before the first heading. */
	title: string;
	markdown: string;
}

/** Visits the lines of a markdown text with a flag telling whether the line is inside a fenced code block. */
function* scan(markdown: string): Generator<{ line: string; fenced: boolean }> {
	let fence: string | null = null;
	for (const line of markdown.split("\n")) {
		const opening = FENCE.exec(line)?.[1];
		if (fence === null && opening) {
			fence = opening;
			yield { line, fenced: true };
		} else if (fence !== null && opening === fence) {
			fence = null;
			yield { line, fenced: true };
		} else {
			yield { line, fenced: fence !== null };
		}
	}
}

/** Ids of the question markers found in a markdown text, in order (duplicates kept). Markers inside code are ignored. */
export function markerIds(markdown: string): string[] {
	const ids: string[] = [];
	for (const { line, fenced } of scan(markdown)) {
		const id = fenced ? undefined : MARKER.exec(line)?.[1];
		if (id) {
			ids.push(id);
		}
	}
	return ids;
}

/** Cuts a markdown text at each marker: markdown chunks and questions, in order. Blank chunks are dropped. */
export function parseBlocks(markdown: string): DocumentBlock[] {
	const blocks: DocumentBlock[] = [];
	let chunk: string[] = [];
	const flush = () => {
		const text = chunk.join("\n").trim();
		if (text !== "") {
			blocks.push({ type: "markdown", markdown: text });
		}
		chunk = [];
	};
	for (const { line, fenced } of scan(markdown)) {
		const id = fenced ? undefined : MARKER.exec(line)?.[1];
		if (id) {
			flush();
			blocks.push({ type: "question", id });
		} else {
			chunk.push(line);
		}
	}
	flush();
	return blocks;
}

/**
 * Cuts a markdown text into sections at the shallowest heading level present, or at `splitLevel` when given. A heading
 * inside a fenced code block does not cut. Text before the first heading is a section with an empty title.
 */
export function splitSections(markdown: string, splitLevel?: number): DocumentSection[] {
	const headings: { level: number; index: number }[] = [];
	const lines = Array.from(scan(markdown));
	lines.forEach(({ line, fenced }, index) => {
		const level = fenced ? undefined : HEADING.exec(line)?.[1]?.length;
		if (level) {
			headings.push({ level, index });
		}
	});
	const level = splitLevel ?? Math.min(...headings.map((h) => h.level));
	const cuts = headings.filter((h) => h.level === level).map((h) => h.index);
	const starts = cuts[0] === 0 ? cuts : [0, ...cuts];
	const sections = starts.map((start, i) => {
		const body = lines
			.slice(start, starts[i + 1] ?? lines.length)
			.map((l) => l.line)
			.join("\n")
			.trim();
		const title = HEADING.exec(body.split("\n")[0] ?? "")?.[2] ?? "";
		return { title: cuts.includes(start) ? title : "", markdown: body };
	});
	return sections.filter((s) => s.markdown !== "");
}

/**
 * Checks the one invariant of a document: markers and questions match exactly, one to one. Returns the list of errors
 * (empty if valid), each naming the offending ids. Runs on the whole resulting state, so a write is atomic.
 */
export function validateDocument(sections: readonly { markdown: string }[], questionIds: readonly string[]): string[] {
	const errors: string[] = [];
	const duplicateQuestions = questionIds.filter((id, i) => questionIds.indexOf(id) !== i);
	if (duplicateQuestions.length > 0) {
		errors.push(`Duplicate question id: ${[...new Set(duplicateQuestions)].join(", ")}`);
	}
	const markers = sections.flatMap(({ markdown }) => markerIds(markdown));
	const known = new Set(questionIds);
	const unknown = [...new Set(markers.filter((id) => !known.has(id)))];
	if (unknown.length > 0) {
		errors.push(`Marker without a question: ${unknown.join(", ")}`);
	}
	const placed = new Set(markers);
	const unplaced = questionIds.filter((id, i) => !placed.has(id) && questionIds.indexOf(id) === i);
	if (unplaced.length > 0) {
		errors.push(`Question without a marker: ${unplaced.join(", ")}`);
	}
	const repeated = [...new Set(markers.filter((id, i) => markers.indexOf(id) !== i))];
	if (repeated.length > 0) {
		errors.push(`Marker used more than once: ${repeated.join(", ")}`);
	}
	return errors;
}
