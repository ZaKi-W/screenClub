/**
 * Magnetic snapping utilities for the editor timeline.
 *
 * All thresholds are passed in seconds (derived by the caller from a fixed
 * screen-pixel radius divided by `pxPerSec`), so snapping feels identical
 * whether zoomed out to an hour or zoomed in to a single frame.
 */

export interface SnapClipSpan {
	timelineStartSec: number;
	timelineEndSec: number;
}

export interface SnapPillSpan {
	id: string;
	start: number;
	end: number;
}

export interface CollectSnapTargetsInput {
	totalSec: number;
	clips: readonly SnapClipSpan[];
	pills: readonly SnapPillSpan[];
	playheadSec?: number;
	includePlayhead?: boolean;
	excludePillId?: string;
}

export interface SnapPointResult {
	value: number;
	snappedTo: number | null;
}

export interface SnapSpanMoveResult {
	start: number;
	end: number;
	snappedTo: number | null;
}

const DEDUPE_EPSILON_SEC = 1e-4;

/**
 * Collect sorted, deduplicated snap anchors across the timeline:
 * timeline ends, clip boundaries, other effect pill edges, and optionally the playhead.
 */
export function collectSnapTargets({
	totalSec,
	clips,
	pills,
	playheadSec,
	includePlayhead = true,
	excludePillId,
}: CollectSnapTargetsInput): number[] {
	const raw: number[] = [0, Math.max(0, totalSec)];

	for (const clip of clips) {
		raw.push(clip.timelineStartSec, clip.timelineEndSec);
	}

	for (const pill of pills) {
		if (excludePillId && pill.id === excludePillId) continue;
		raw.push(pill.start, pill.end);
	}

	if (includePlayhead && playheadSec !== undefined && Number.isFinite(playheadSec)) {
		raw.push(Math.max(0, Math.min(totalSec, playheadSec)));
	}

	raw.sort((a, b) => a - b);

	const deduped: number[] = [];
	for (const value of raw) {
		if (!Number.isFinite(value)) continue;
		if (
			deduped.length === 0 ||
			Math.abs(value - deduped[deduped.length - 1]) > DEDUPE_EPSILON_SEC
		) {
			deduped.push(value);
		}
	}
	return deduped;
}

/**
 * Snap a single time coordinate to the nearest anchor strictly within `thresholdSec`.
 */
export function snapPoint(
	rawSec: number,
	targets: readonly number[],
	thresholdSec: number,
): SnapPointResult {
	if (thresholdSec <= 0 || targets.length === 0) {
		return { value: rawSec, snappedTo: null };
	}
	let best = rawSec;
	let bestDist = thresholdSec;
	let snappedTo: number | null = null;

	for (const target of targets) {
		const dist = Math.abs(target - rawSec);
		if (dist < bestDist) {
			bestDist = dist;
			best = target;
			snappedTo = target;
		}
	}
	return { value: best, snappedTo };
}

/**
 * Snap a moving span (`[rawStartSec, rawStartSec + durationSec]`) by testing
 * BOTH its leading edge and trailing edge against all anchors, choosing the
 * closer magnetic alignment while keeping the span within `[0, totalSec]`.
 */
export function snapSpanMove(
	rawStartSec: number,
	durationSec: number,
	totalSec: number,
	targets: readonly number[],
	thresholdSec: number,
): SnapSpanMoveResult {
	const maxStart = Math.max(0, totalSec - durationSec);
	const clampedStart = Math.max(0, Math.min(maxStart, rawStartSec));

	if (thresholdSec <= 0 || targets.length === 0) {
		return { start: clampedStart, end: clampedStart + durationSec, snappedTo: null };
	}

	const startSnap = snapPoint(clampedStart, targets, thresholdSec);
	const endSnap = snapPoint(clampedStart + durationSec, targets, thresholdSec);

	const startDist =
		startSnap.snappedTo !== null
			? Math.abs(startSnap.snappedTo - clampedStart)
			: Number.POSITIVE_INFINITY;
	const endDist =
		endSnap.snappedTo !== null
			? Math.abs(endSnap.snappedTo - (clampedStart + durationSec))
			: Number.POSITIVE_INFINITY;

	if (startDist === Number.POSITIVE_INFINITY && endDist === Number.POSITIVE_INFINITY) {
		return { start: clampedStart, end: clampedStart + durationSec, snappedTo: null };
	}

	if (startDist <= endDist && startSnap.snappedTo !== null) {
		const start = Math.max(0, Math.min(maxStart, startSnap.snappedTo));
		return { start, end: start + durationSec, snappedTo: startSnap.snappedTo };
	}

	if (endSnap.snappedTo !== null) {
		const start = Math.max(0, Math.min(maxStart, endSnap.snappedTo - durationSec));
		return { start, end: start + durationSec, snappedTo: endSnap.snappedTo };
	}

	return { start: clampedStart, end: clampedStart + durationSec, snappedTo: null };
}
