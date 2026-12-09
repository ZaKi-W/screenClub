/**
 * Interval-packing for stacked timeline effect lanes.
 *
 * Non-overlapping effect pills (Zoom, 3D Tilt, Mosaic, etc.) share a single
 * compact row so empty tracks don't consume vertical space; overlapping spans
 * automatically spill into additional rows beneath.
 */

export interface PackableInterval {
	start: number;
	end: number;
	kind?: string;
}

const TOUCH_EPSILON_SEC = 1e-4;

const KIND_ORDER: Record<string, number> = {
	zoom: 0,
	tilt3d: 1,
	mosaic: 2,
};

function kindRank(kind?: string): number {
	if (!kind) return 99;
	return KIND_ORDER[kind] ?? 50;
}

/**
 * Pack effect pills into the minimum number of non-overlapping rows.
 *
 * Always returns at least one row (possibly empty) so the timeline keeps a
 * clickable effect lane even when the project has no effects yet. Every row
 * is guaranteed to be sorted by `start` ascending, matching the invariant
 * expected by binary-search viewport culling (`visibleLanePills`).
 */
export function packEffectRows<T extends PackableInterval>(items: readonly T[]): T[][] {
	if (items.length === 0) return [[]];

	const sorted = [...items].sort((a, b) => {
		if (a.start !== b.start) return a.start - b.start;
		const rankDiff = kindRank(a.kind) - kindRank(b.kind);
		if (rankDiff !== 0) return rankDiff;
		return a.end - b.end;
	});

	const rows: T[][] = [];
	const rowEnds: number[] = [];

	for (const item of sorted) {
		let placed = false;
		for (let i = 0; i < rows.length; i++) {
			if (rowEnds[i] <= item.start + TOUCH_EPSILON_SEC) {
				rows[i].push(item);
				rowEnds[i] = item.end;
				placed = true;
				break;
			}
		}
		if (!placed) {
			rows.push([item]);
			rowEnds.push(item.end);
		}
	}

	return rows;
}
