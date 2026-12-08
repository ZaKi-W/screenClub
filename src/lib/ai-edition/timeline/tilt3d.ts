import {
	computeRotation3DContainScale,
	DEFAULT_ROTATION_3D,
	isRotation3DIdentity,
	ROTATION_3D_PERSPECTIVE_FACTOR,
	type Rotation3D,
} from "@/components/video-editor/types";
import { SCREEN_ANIMATION_SPRINGS, type ScreenAnimationStyle } from "@/lib/zoomMath/constants";
import { screenSpringProgress } from "@/lib/zoomMath/mathUtils";
import { clamp01 } from "@/utils/math";

export type Tilt3DPresetId = "left" | "right" | "up" | "down" | "iso" | "custom";

export interface Tilt3DConfig {
	preset: Tilt3DPresetId;
	rotationX: number;
	rotationY: number;
	rotationZ: number;
	/** Optional scale multiplier applied smoothly alongside the 3D tilt (1.0–2.5). */
	scale?: number;
	/** Optional horizontal translation in % of stage width (-50–50). */
	translateX?: number;
	/** Optional vertical translation in % of stage height (-50–50). */
	translateY?: number;
}

export interface Tilt3DRegion extends Tilt3DConfig {
	id: string;
	startMs: number;
	endMs: number;
	clipId?: string;
	sourceStartSec?: number;
	sourceEndSec?: number;
}

export const TILT_3D_ANGLE_BOUNDS = {
	rotationX: { min: -45, max: 45 },
	rotationY: { min: -45, max: 45 },
	rotationZ: { min: -30, max: 30 },
} as const;

export const TILT_3D_SCALE_BOUNDS = {
	min: 1.0,
	max: 2.5,
} as const;

export const TILT_3D_TRANSLATE_BOUNDS = {
	min: -50,
	max: 50,
} as const;

export function clampTilt3DScale(scale: number | undefined): number {
	const n = typeof scale === "number" && Number.isFinite(scale) ? scale : 1;
	return (
		Math.round(Math.min(TILT_3D_SCALE_BOUNDS.max, Math.max(TILT_3D_SCALE_BOUNDS.min, n)) * 100) /
		100
	);
}

export function clampTilt3DTranslate(value: number | undefined): number {
	const n = typeof value === "number" && Number.isFinite(value) ? value : 0;
	return (
		Math.round(
			Math.min(TILT_3D_TRANSLATE_BOUNDS.max, Math.max(TILT_3D_TRANSLATE_BOUNDS.min, n)) * 10,
		) / 10
	);
}

export const TILT_3D_PRESETS: Record<Exclude<Tilt3DPresetId, "custom">, Rotation3D> = {
	left: { rotationX: -6, rotationY: -18, rotationZ: -1 },
	right: { rotationX: -6, rotationY: 18, rotationZ: 1 },
	up: { rotationX: 16, rotationY: 0, rotationZ: 0 },
	down: { rotationX: -16, rotationY: 0, rotationZ: 0 },
	iso: { rotationX: -12, rotationY: -20, rotationZ: -2 },
};

export const TILT_3D_PRESET_ORDER: Array<Exclude<Tilt3DPresetId, "custom">> = [
	"left",
	"right",
	"up",
	"down",
	"iso",
];

export const DEFAULT_TILT_3D_CONFIG: Tilt3DConfig = {
	preset: "right",
	...TILT_3D_PRESETS.right,
	scale: 1,
	translateX: 0,
	translateY: 0,
};

export const ZERO_TILT_3D_CONFIG: Tilt3DConfig = {
	preset: "custom",
	rotationX: 0,
	rotationY: 0,
	rotationZ: 0,
	scale: 1,
	translateX: 0,
	translateY: 0,
};

export function clampTilt3DAngles(rot: Partial<Rotation3D>): Rotation3D {
	const clamp = (val: number | undefined, min: number, max: number) => {
		const n = typeof val === "number" && Number.isFinite(val) ? val : 0;
		return Math.round(Math.min(max, Math.max(min, n)) * 10) / 10;
	};
	return {
		rotationX: clamp(
			rot.rotationX,
			TILT_3D_ANGLE_BOUNDS.rotationX.min,
			TILT_3D_ANGLE_BOUNDS.rotationX.max,
		),
		rotationY: clamp(
			rot.rotationY,
			TILT_3D_ANGLE_BOUNDS.rotationY.min,
			TILT_3D_ANGLE_BOUNDS.rotationY.max,
		),
		rotationZ: clamp(
			rot.rotationZ,
			TILT_3D_ANGLE_BOUNDS.rotationZ.min,
			TILT_3D_ANGLE_BOUNDS.rotationZ.max,
		),
	};
}

export function normalizeTilt3DConfig(raw?: Partial<Tilt3DConfig> | null): Tilt3DConfig {
	if (!raw) return { ...DEFAULT_TILT_3D_CONFIG };
	const preset: Tilt3DPresetId =
		raw.preset === "left" ||
		raw.preset === "right" ||
		raw.preset === "up" ||
		raw.preset === "down" ||
		raw.preset === "iso" ||
		raw.preset === "custom"
			? raw.preset
			: "custom";
	const angles = clampTilt3DAngles(raw);
	return {
		preset,
		...angles,
		scale: clampTilt3DScale(raw.scale),
		translateX: clampTilt3DTranslate(raw.translateX),
		translateY: clampTilt3DTranslate(raw.translateY),
	};
}

export function computeTiltRegionStrength(
	region: Pick<Tilt3DRegion, "startMs" | "endMs">,
	timeMs: number,
	playbackRate = 1,
	screenAnimationStyle: ScreenAnimationStyle = "focused",
): number {
	const transitionWindow = SCREEN_ANIMATION_SPRINGS[screenAnimationStyle].durationMs;
	const rampWindow = Math.max(1, transitionWindow * playbackRate);
	const leadOutEnd = region.endMs + rampWindow;

	if (timeMs <= region.startMs || timeMs >= leadOutEnd) {
		return 0;
	}

	if (timeMs <= region.endMs) {
		const progress = clamp01((timeMs - region.startMs) / rampWindow);
		return screenSpringProgress(progress, screenAnimationStyle);
	}

	const strengthAtEnd = screenSpringProgress(
		clamp01((region.endMs - region.startMs) / rampWindow),
		screenAnimationStyle,
	);
	const outProgress = clamp01((timeMs - region.endMs) / rampWindow);
	return strengthAtEnd * (1 - screenSpringProgress(outProgress, screenAnimationStyle));
}

export interface Tilt3DEvaluation {
	active: boolean;
	strength: number;
	rotation: Rotation3D;
	scale: number;
	translateX: number;
	translateY: number;
	region: Tilt3DRegion | null;
}

export const IDENTITY_TILT_3D_EVALUATION: Tilt3DEvaluation = {
	active: false,
	strength: 0,
	rotation: DEFAULT_ROTATION_3D,
	scale: 1,
	translateX: 0,
	translateY: 0,
	region: null,
};

export function evaluateTilt3DAt(
	regions: readonly Tilt3DRegion[],
	timeMs: number,
	playbackRate = 1,
	screenAnimationStyle: ScreenAnimationStyle = "focused",
): Tilt3DEvaluation {
	if (regions.length === 0) return IDENTITY_TILT_3D_EVALUATION;

	let bestRegion: Tilt3DRegion | null = null;
	let bestStrength = 0;

	for (const region of regions) {
		const strength = computeTiltRegionStrength(region, timeMs, playbackRate, screenAnimationStyle);
		if (strength <= 0) continue;
		if (
			strength > bestStrength ||
			(strength === bestStrength && bestRegion && region.startMs > bestRegion.startMs)
		) {
			bestStrength = strength;
			bestRegion = region;
		}
	}

	if (!bestRegion || bestStrength <= 0) return IDENTITY_TILT_3D_EVALUATION;

	const rotation: Rotation3D = {
		rotationX: bestRegion.rotationX * bestStrength,
		rotationY: bestRegion.rotationY * bestStrength,
		rotationZ: bestRegion.rotationZ * bestStrength,
	};
	const targetScale = clampTilt3DScale(bestRegion.scale);
	const scale = 1 + (targetScale - 1) * bestStrength;
	const translateX = clampTilt3DTranslate(bestRegion.translateX) * bestStrength;
	const translateY = clampTilt3DTranslate(bestRegion.translateY) * bestStrength;

	if (
		isRotation3DIdentity(rotation) &&
		Math.abs(scale - 1) < 0.001 &&
		Math.abs(translateX) < 0.01 &&
		Math.abs(translateY) < 0.01
	) {
		return IDENTITY_TILT_3D_EVALUATION;
	}

	return {
		active: true,
		strength: bestStrength,
		rotation,
		scale,
		translateX,
		translateY,
		region: bestRegion,
	};
}

/** Build the CSS transform string for a 3D-tilted screen stage of (width x height). */
export function buildTilt3DCssTransform(
	rotation: Rotation3D,
	width: number,
	height: number,
	extraScale = 1,
	translateX = 0,
	translateY = 0,
): string {
	const safeExtraScale = clampTilt3DScale(extraScale);
	const safeTx = clampTilt3DTranslate(translateX);
	const safeTy = clampTilt3DTranslate(translateY);
	const isIdentityRot = isRotation3DIdentity(rotation);
	const isIdentityScale = Math.abs(safeExtraScale - 1) < 0.001;
	const isIdentityTranslate = Math.abs(safeTx) < 0.01 && Math.abs(safeTy) < 0.01;
	if ((isIdentityRot && isIdentityScale && isIdentityTranslate) || width <= 0 || height <= 0) {
		return "";
	}
	const translatePrefix = isIdentityTranslate
		? ""
		: `translate(${safeTx.toFixed(2)}%, ${safeTy.toFixed(2)}%) `;
	if (isIdentityRot) {
		return `${translatePrefix}scale(${safeExtraScale.toFixed(4)})`.trim();
	}
	const perspective = Math.max(240, Math.min(width, height) * ROTATION_3D_PERSPECTIVE_FACTOR);
	const containScale = computeRotation3DContainScale(rotation, width, height, perspective);
	const totalScale = containScale * safeExtraScale;
	return `${translatePrefix}perspective(${perspective.toFixed(1)}px) scale(${totalScale.toFixed(4)}) rotateX(${rotation.rotationX.toFixed(2)}deg) rotateY(${rotation.rotationY.toFixed(2)}deg) rotateZ(${rotation.rotationZ.toFixed(2)}deg)`;
}
