import type { AxcutDocument, AxcutTranscript } from "../schema";
import { createId } from "./ids";

/**
 * Split edited subtitle text into display tokens: CJK text splits into compact
 * chunks/characters or whitespace-delimited tokens, while Latin text splits on
 * whitespace so word-based caption wrapping keeps working cleanly.
 */
function tokenizeSubtitleText(text: string): string[] {
	const trimmed = text.trim();
	if (!trimmed) return [];
	if (/\s/.test(trimmed)) {
		return trimmed.split(/\s+/).filter(Boolean);
	}
	return [trimmed];
}

/**
 * Replace the text of a contiguous group of transcript words in-place while
 * preserving their combined [startSec, endSec] time span. Updating
 * `document.transcripts` immediately propagates to both live `CaptionsOverlay`
 * and export `sceneDescription`.
 */
export function replaceTranscriptWordsText(
	document: AxcutDocument,
	assetId: string,
	wordIds: readonly string[],
	nextText: string,
): AxcutDocument {
	if (wordIds.length === 0) return document;
	const targetIds = new Set(wordIds);
	const transcriptIdx = document.transcripts.findIndex((t) => t.assetId === assetId);
	if (transcriptIdx < 0) return document;

	const transcript = document.transcripts[transcriptIdx];
	const matchingIndices: number[] = [];
	for (let i = 0; i < transcript.words.length; i++) {
		if (targetIds.has(transcript.words[i].id)) matchingIndices.push(i);
	}
	if (matchingIndices.length === 0) return document;

	const firstIdx = matchingIndices[0];
	const lastIdx = matchingIndices[matchingIndices.length - 1];
	const matchedWords = matchingIndices.map((i) => transcript.words[i]);
	const spanStart = Math.min(...matchedWords.map((w) => w.startSec));
	const spanEnd = Math.max(...matchedWords.map((w) => w.endSec));
	const spanDur = Math.max(0.05, spanEnd - spanStart);
	const baseSegmentId = matchedWords[0].segmentId;

	const tokens = tokenizeSubtitleText(nextText);
	const replacementWords: AxcutTranscript["words"] =
		tokens.length === 0
			? []
			: (() => {
					const totalWeight = tokens.reduce((sum, tok) => sum + Math.max(1, tok.length), 0);
					let cursor = spanStart;
					return tokens.map((tok, i) => {
						const weight = Math.max(1, tok.length);
						const startSec = cursor;
						const endSec =
							i === tokens.length - 1 ? spanEnd : cursor + (spanDur * weight) / totalWeight;
						cursor = endSec;
						return {
							id: i < matchedWords.length ? matchedWords[i].id : createId("word"),
							segmentId: baseSegmentId,
							startSec,
							endSec,
							text: tok,
						};
					});
				})();

	const nextWords = [
		...transcript.words.slice(0, firstIdx),
		...replacementWords,
		...transcript.words.slice(lastIdx + 1),
	];

	const nextSegments = transcript.segments.map((seg) => {
		const touches = seg.wordIds.some((id) => targetIds.has(id));
		if (!touches) return seg;
		const remaining = seg.wordIds.filter((id) => !targetIds.has(id));
		const mergedWordIds =
			seg.id === baseSegmentId ? [...remaining, ...replacementWords.map((w) => w.id)] : remaining;
		const byId = new Map(nextWords.map((w) => [w.id, w]));
		const ordered = mergedWordIds
			.map((id) => byId.get(id))
			.filter((w): w is NonNullable<typeof w> => w !== undefined)
			.sort((a, b) => a.startSec - b.startSec);
		return {
			...seg,
			wordIds: ordered.map((w) => w.id),
			text: ordered.map((w) => w.text).join(" "),
		};
	});

	const nextTranscript: AxcutTranscript = {
		...transcript,
		words: nextWords,
		segments: nextSegments,
	};

	const nextTranscripts = [...document.transcripts];
	nextTranscripts[transcriptIdx] = nextTranscript;

	return {
		...document,
		transcripts: nextTranscripts,
	};
}
