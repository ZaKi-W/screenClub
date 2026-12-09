import { describe, expect, it } from "vitest";
import { collectSnapTargets, snapPoint, snapSpanMove } from "./snapping";

describe("timeline snapping", () => {
	it("collects and deduplicates timeline ends, clip edges, other pills, and playhead", () => {
		const targets = collectSnapTargets({
			totalSec: 60,
			clips: [
				{ timelineStartSec: 0, timelineEndSec: 25 },
				{ timelineStartSec: 25, timelineEndSec: 60 },
			],
			pills: [
				{ id: "self", start: 5, end: 8 },
				{ id: "z2", start: 10, end: 14 },
				{ id: "t1", start: 14, end: 18 },
			],
			playheadSec: 30,
			excludePillId: "self",
		});

		expect(targets).toEqual([0, 10, 14, 18, 25, 30, 60]);
	});

	it("omits playhead when includePlayhead is false", () => {
		const targets = collectSnapTargets({
			totalSec: 60,
			clips: [{ timelineStartSec: 0, timelineEndSec: 60 }],
			pills: [{ id: "z1", start: 12, end: 15 }],
			playheadSec: 30,
			includePlayhead: false,
		});

		expect(targets).toEqual([0, 12, 15, 60]);
	});

	it("snaps a single edge only when strictly inside thresholdSec", () => {
		const targets = [0, 10, 20];
		expect(snapPoint(9.7, targets, 0.5)).toEqual({ value: 10, snappedTo: 10 });
		expect(snapPoint(9.5, targets, 0.5)).toEqual({ value: 9.5, snappedTo: null });
	});

	it("snaps a moving span by whichever edge (leading or trailing) is closer", () => {
		const targets = [0, 10, 25, 60];

		// Trailing edge (24.8) is 0.2s away from 25; leading edge (19.8) is far from any anchor.
		expect(snapSpanMove(19.8, 5, 60, targets, 0.5)).toEqual({
			start: 20,
			end: 25,
			snappedTo: 25,
		});

		// Leading edge (10.1) is closer to 10 than trailing edge (15.1) is to anything.
		expect(snapSpanMove(10.1, 5, 60, targets, 0.5)).toEqual({
			start: 10,
			end: 15,
			snappedTo: 10,
		});
	});
});
