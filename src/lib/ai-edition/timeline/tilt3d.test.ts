import { describe, expect, it } from "vitest";
import {
	buildTilt3DCssTransform,
	clampTilt3DAngles,
	computeTiltRegionStrength,
	evaluateTilt3DAt,
	IDENTITY_TILT_3D_EVALUATION,
	TILT_3D_PRESETS,
	type Tilt3DRegion,
} from "./tilt3d";

const region = (overrides: Partial<Tilt3DRegion> = {}): Tilt3DRegion => ({
	id: "tilt_1",
	startMs: 1_000,
	endMs: 4_000,
	preset: "right",
	...TILT_3D_PRESETS.right,
	...overrides,
});

describe("tilt3d math and animation", () => {
	it("ramps smoothly into tilt at startMs and smoothly back out after endMs", () => {
		const r = region();
		expect(computeTiltRegionStrength(r, 900)).toBe(0);
		expect(computeTiltRegionStrength(r, 1_000)).toBe(0);

		const midIn = computeTiltRegionStrength(r, 1_150);
		expect(midIn).toBeGreaterThan(0);
		expect(midIn).toBeLessThan(1);

		expect(computeTiltRegionStrength(r, 2_500)).toBeCloseTo(1, 5);

		const midOut = computeTiltRegionStrength(r, 4_150);
		expect(midOut).toBeGreaterThan(0);
		expect(midOut).toBeLessThan(1);

		expect(computeTiltRegionStrength(r, 4_600)).toBe(0);
	});

	it("returns identity outside regions and scales angles by strength inside", () => {
		const regions = [region({ rotationX: -10, rotationY: 20, rotationZ: 2 })];
		expect(evaluateTilt3DAt(regions, 500)).toEqual(IDENTITY_TILT_3D_EVALUATION);

		const full = evaluateTilt3DAt(regions, 2_500);
		expect(full.active).toBe(true);
		expect(full.strength).toBeCloseTo(1, 5);
		expect(full.rotation.rotationX).toBeCloseTo(-10, 4);
		expect(full.rotation.rotationY).toBeCloseTo(20, 4);
		expect(full.rotation.rotationZ).toBeCloseTo(2, 4);
	});

	it("clamps extreme tilt angles to safe bounds", () => {
		expect(clampTilt3DAngles({ rotationX: 120, rotationY: -99, rotationZ: 50 })).toEqual({
			rotationX: 45,
			rotationY: -45,
			rotationZ: 30,
		});
	});

	it("builds a valid perspective + contain-scale + 3D rotation CSS transform", () => {
		const css = buildTilt3DCssTransform(TILT_3D_PRESETS.iso, 1280, 720, 1.25);
		expect(css).toContain("perspective(");
		expect(css).toContain("scale(");
		expect(css).toContain("rotateX(-12.00deg)");
		expect(css).toContain("rotateY(-20.00deg)");
		expect(css).toContain("rotateZ(-2.00deg)");
	});

	it("smoothly ramps extra scale and translation alongside 3D tilt", () => {
		const regions = [
			region({
				rotationX: 0,
				rotationY: 0,
				rotationZ: 0,
				scale: 1.5,
				translateX: 12,
				translateY: -8,
			}),
		];
		const full = evaluateTilt3DAt(regions, 2_500);
		expect(full.active).toBe(true);
		expect(full.scale).toBeCloseTo(1.5, 4);
		expect(full.translateX).toBeCloseTo(12, 4);
		expect(full.translateY).toBeCloseTo(-8, 4);
		expect(
			buildTilt3DCssTransform(
				full.rotation,
				1280,
				720,
				full.scale,
				full.translateX,
				full.translateY,
			),
		).toBe("translate(12.00%, -8.00%) scale(1.5000)");
	});
});
