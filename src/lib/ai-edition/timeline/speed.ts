// Port of `findActiveSpeedRegion` from
// `src/components/video-editor/videoPlayback/videoEventHandlers.ts` — main
// applies speed by literally setting `<video>.playbackRate` every frame from
// whichever region contains the current time (first match wins on overlap),
// leaving the browser to do the actual time-warping. No virtual-timeline
// remap: a sped-up region still occupies its original span on the ruler,
// it's just played through faster — same behavior ported here.

import { findFirstMatchSpan, prepareFirstMatchSpans } from "./interval-index";

export interface SpeedRegion {
	id: string;
	startMs: number;
	endMs: number;
	speed: number;
}

export interface PreparedSpeedRegions {
	regions: SpeedRegion[];
	preparedSpans: ReturnType<typeof prepareFirstMatchSpans>;
}

export function prepareSpeedRegions(regions: SpeedRegion[]): PreparedSpeedRegions {
	return {
		regions,
		preparedSpans: prepareFirstMatchSpans(
			regions.map((region) => ({ start: region.startMs, end: region.endMs })),
		),
	};
}

export function findActivePreparedSpeedRegion(
	prepared: PreparedSpeedRegions,
	timeMs: number,
): SpeedRegion | null {
	const span = findFirstMatchSpan(prepared.preparedSpans, timeMs);
	return span ? prepared.regions[span.itemIndex] : null;
}

export function findActiveSpeedRegion(regions: SpeedRegion[], timeMs: number): SpeedRegion | null {
	return regions.find((region) => timeMs >= region.startMs && timeMs < region.endMs) ?? null;
}

/**
 * Compute the real output duration (in seconds) of a set of visible clips once
 * speed regions are applied. Matches the compositor's first-match-wins overlap
 * rule so export progress percentages and estimated file size stay accurate
 * when clips contain sped-up or slowed-down segments.
 */
export function calculateSpeedAdjustedDurationSec(
	clips: readonly { sourceStartSec: number; sourceEndSec: number; clipIndex?: number }[],
	speedRegions: readonly {
		startSec: number;
		endSec: number;
		speed: number;
		clipIndex?: number;
	}[],
): number {
	let totalSec = 0;
	for (let i = 0; i < clips.length; i++) {
		const clip = clips[i];
		const clipStart = clip.sourceStartSec;
		const clipEnd = Math.max(clipStart, clip.sourceEndSec);
		if (clipEnd <= clipStart) continue;

		const relevant = speedRegions.filter(
			(r) =>
				(r.clipIndex === undefined || r.clipIndex === i) &&
				r.endSec > clipStart &&
				r.startSec < clipEnd &&
				Number.isFinite(r.speed) &&
				r.speed > 0,
		);
		if (relevant.length === 0) {
			totalSec += clipEnd - clipStart;
			continue;
		}

		const cuts = new Set<number>([clipStart, clipEnd]);
		for (const r of relevant) {
			cuts.add(Math.max(clipStart, r.startSec));
			cuts.add(Math.min(clipEnd, r.endSec));
		}
		const sorted = [...cuts].sort((a, b) => a - b);
		for (let j = 0; j < sorted.length - 1; j++) {
			const segStart = sorted[j];
			const segEnd = sorted[j + 1];
			if (segEnd <= segStart) continue;
			const mid = (segStart + segEnd) / 2;
			const active = relevant.find((r) => mid >= r.startSec && mid < r.endSec);
			const rate = active ? active.speed : 1;
			totalSec += (segEnd - segStart) / rate;
		}
	}
	return totalSec;
}
