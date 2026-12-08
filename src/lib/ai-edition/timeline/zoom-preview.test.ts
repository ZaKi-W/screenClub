import { describe, expect, it } from "vitest";
import type { ZoomRegion } from "@/components/video-editor/types";
import { getZoomScale } from "@/components/video-editor/types";
import type { AxcutZoomRegion } from "@/lib/ai-edition/schema";
import type { ScreenAnimationStyle } from "@/lib/zoomMath/constants";
import { findDominantRegion } from "@/lib/zoomMath/zoomRegionUtils";
import { computeZoomTransform } from "@/lib/zoomMath/zoomTransform";
import {
	computePreparedZoomPreviewTransform,
	createZoomPreviewFollowState,
	IDENTITY_ZOOM_TRANSFORM,
	prepareZoomPreviewRegions,
} from "./zoom-preview";

const regions: AxcutZoomRegion[] = [
	{
		id: "late",
		startMs: 3_000,
		endMs: 5_000,
		depth: 2,
		customScale: 2,
		focus: { cx: 0.7, cy: 0.4 },
		source: "manual",
	},
	{
		id: "early",
		startMs: 0,
		endMs: 4_000,
		depth: 1,
		customScale: 1.5,
		focus: { cx: 0.2, cy: 0.8 },
		source: "manual",
	},
];

function reference(timeMs: number, playbackRate: number, style: ScreenAnimationStyle) {
	const legacy = regions as ZoomRegion[];
	const dominant = findDominantRegion(legacy, timeMs, {
		playbackRate,
		screenAnimationStyle: style,
	});
	if (!dominant.region || dominant.strength <= 0) return IDENTITY_ZOOM_TRANSFORM;
	const scale = dominant.blendedScale ?? getZoomScale(dominant.region);
	const transform = computeZoomTransform({
		stageSize: { width: 1, height: 1 },
		baseMask: { x: 0, y: 0, width: 1, height: 1 },
		zoomScale: scale,
		zoomProgress: dominant.strength,
		focusX: dominant.region.focus.cx,
		focusY: dominant.region.focus.cy,
	});
	return {
		scale: transform.scale,
		translateXPercent: transform.x * 100,
		translateYPercent: transform.y * 100,
	};
}

describe("prepared zoom-preview lookup", () => {
	it.each([
		["focused", 1],
		["smooth", 2],
	] as const)("keeps the full-scan result for %s at %sx", (style, playbackRate) => {
		const prepared = prepareZoomPreviewRegions(regions);
		for (const timeMs of [-1, 0, 200, 1_000, 3_000, 3_500, 4_100, 5_000, 5_500, 6_500]) {
			expect(
				computePreparedZoomPreviewTransform(prepared, timeMs, undefined, playbackRate, style),
			).toEqual(reference(timeMs, playbackRate, style));
		}
	});

	it("follows cursor telemetry using source time when auto-focus is active", () => {
		const manualRegion: AxcutZoomRegion[] = [
			{
				id: "z1",
				startMs: 1_000,
				endMs: 5_000,
				depth: 3,
				customScale: 2,
				focus: { cx: 0.5, cy: 0.5 },
				focusMode: "manual",
				source: "manual",
			},
		];
		const telemetry = [
			{ timeMs: 0, cx: 0.2, cy: 0.2 },
			{ timeMs: 10_000, cx: 0.8, cy: 0.8 },
		];
		const prepared = prepareZoomPreviewRegions(manualRegion, true);
		const followState = createZoomPreviewFollowState();

		// Virtual time is 2_000ms (inside zoom region, fully zoomed in at 2x),
		// while source time is 10_000ms (cursor at 0.8, 0.8 -> clamped to 0.75, 0.75 at 2x).
		const atCorner = computePreparedZoomPreviewTransform(
			prepared,
			2_000,
			telemetry,
			1,
			"focused",
			10_000,
			followState,
		);
		expect(atCorner.scale).toBe(2);
		expect(atCorner.translateXPercent).toBeCloseTo(-100, 4);
		expect(atCorner.translateYPercent).toBeCloseTo(-100, 4);

		// A small forward step smoothly follows toward the new cursor position instead of snapping.
		const telemetryMoved = [
			{ timeMs: 0, cx: 0.2, cy: 0.2 },
			{ timeMs: 10_000, cx: 0.8, cy: 0.8 },
			{ timeMs: 10_016, cx: 0.2, cy: 0.2 },
		];
		const smoothed = computePreparedZoomPreviewTransform(
			prepared,
			2_016,
			telemetryMoved,
			1,
			"focused",
			10_016,
			followState,
		);
		expect(smoothed.translateXPercent).toBeGreaterThan(-100);
		expect(smoothed.translateXPercent).toBeLessThan(0);
	});
});
