export type MosaicStyle = "pixelate" | "blur" | "solid";

export type MosaicShape = "rectangle" | "rounded" | "ellipse";

export interface MosaicConfig {
	/** Normalized box in % of screen stage (0–100). */
	x: number;
	y: number;
	width: number;
	height: number;
	style: MosaicStyle;
	shape: MosaicShape;
	/** Block size in px (pixelate) or blur radius in px (blur), 4–48. */
	intensity: number;
	/** Border radius in px when shape is "rounded" (0–48). */
	borderRadius: number;
	/** Fill color when style is "solid". */
	color: string;
	/** Whether the mosaic stays anchored to the video content during zoom (default true). */
	followZoom: boolean;
}

export interface MosaicRegion extends MosaicConfig {
	id: string;
	startMs: number;
	endMs: number;
	clipId?: string;
	sourceStartSec?: number;
	sourceEndSec?: number;
}

export const MOSAIC_STYLES: readonly MosaicStyle[] = ["pixelate", "blur", "solid"];

export const MOSAIC_SHAPES: readonly MosaicShape[] = ["rectangle", "rounded", "ellipse"];

export const MOSAIC_INTENSITY_BOUNDS = {
	min: 4,
	max: 48,
} as const;

export const MOSAIC_BORDER_RADIUS_BOUNDS = {
	min: 0,
	max: 48,
} as const;

export const MOSAIC_MIN_SIZE_PCT = 3;

export const DEFAULT_MOSAIC_CONFIG: MosaicConfig = {
	x: 35,
	y: 35,
	width: 30,
	height: 20,
	style: "pixelate",
	shape: "rounded",
	intensity: 14,
	borderRadius: 10,
	color: "#111827",
	followZoom: true,
};

/** MIME type used when dragging a mosaic style preset card onto the timeline lane. */
export const MOSAIC_DRAG_MIME = "application/x-zakistudio-mosaic-style";

function clampNum(val: number | undefined, min: number, max: number, fallback: number): number {
	const n = typeof val === "number" && Number.isFinite(val) ? val : fallback;
	return Math.round(Math.min(max, Math.max(min, n)) * 10) / 10;
}

export function normalizeMosaicConfig(raw?: Partial<MosaicConfig> | null): MosaicConfig {
	if (!raw) return { ...DEFAULT_MOSAIC_CONFIG };
	const style: MosaicStyle =
		raw.style === "pixelate" || raw.style === "blur" || raw.style === "solid"
			? raw.style
			: DEFAULT_MOSAIC_CONFIG.style;
	const shape: MosaicShape =
		raw.shape === "rectangle" || raw.shape === "rounded" || raw.shape === "ellipse"
			? raw.shape
			: DEFAULT_MOSAIC_CONFIG.shape;
	const width = clampNum(raw.width, MOSAIC_MIN_SIZE_PCT, 100, DEFAULT_MOSAIC_CONFIG.width);
	const height = clampNum(raw.height, MOSAIC_MIN_SIZE_PCT, 100, DEFAULT_MOSAIC_CONFIG.height);
	const x = clampNum(raw.x, 0, Math.max(0, 100 - width), DEFAULT_MOSAIC_CONFIG.x);
	const y = clampNum(raw.y, 0, Math.max(0, 100 - height), DEFAULT_MOSAIC_CONFIG.y);
	const intensity = Math.round(
		clampNum(
			raw.intensity,
			MOSAIC_INTENSITY_BOUNDS.min,
			MOSAIC_INTENSITY_BOUNDS.max,
			DEFAULT_MOSAIC_CONFIG.intensity,
		),
	);
	const borderRadius = Math.round(
		clampNum(
			raw.borderRadius,
			MOSAIC_BORDER_RADIUS_BOUNDS.min,
			MOSAIC_BORDER_RADIUS_BOUNDS.max,
			DEFAULT_MOSAIC_CONFIG.borderRadius,
		),
	);
	const color =
		typeof raw.color === "string" && raw.color.trim().length > 0
			? raw.color.trim()
			: DEFAULT_MOSAIC_CONFIG.color;
	const followZoom =
		typeof raw.followZoom === "boolean" ? raw.followZoom : DEFAULT_MOSAIC_CONFIG.followZoom;

	return {
		x,
		y,
		width,
		height,
		style,
		shape,
		intensity,
		borderRadius,
		color,
		followZoom,
	};
}

export function isMosaicActiveAt(
	region: Pick<MosaicRegion, "startMs" | "endMs">,
	timeMs: number,
): boolean {
	return timeMs >= region.startMs && timeMs <= region.endMs;
}
