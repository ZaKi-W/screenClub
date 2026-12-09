import { describe, expect, it } from "vitest";
import { packEffectRows } from "./effect-lane-packing";

interface TestPill {
	id: string;
	kind: "zoom" | "tilt3d" | "mosaic";
	start: number;
	end: number;
}

describe("packEffectRows", () => {
	it("returns a single empty row when there are no effects", () => {
		expect(packEffectRows([])).toEqual([[]]);
	});

	it("places non-overlapping effects of different kinds on the same row", () => {
		const pills: TestPill[] = [
			{ id: "m1", kind: "mosaic", start: 10, end: 12 },
			{ id: "z1", kind: "zoom", start: 1, end: 3 },
			{ id: "t1", kind: "tilt3d", start: 3, end: 6 },
		];
		const rows = packEffectRows(pills);
		expect(rows).toHaveLength(1);
		expect(rows[0].map((p) => p.id)).toEqual(["z1", "t1", "m1"]);
	});

	it("stacks overlapping effects into additional rows and reuses freed rows", () => {
		const pills: TestPill[] = [
			{ id: "z1", kind: "zoom", start: 0, end: 5 },
			{ id: "t1", kind: "tilt3d", start: 2, end: 4 },
			{ id: "m1", kind: "mosaic", start: 3, end: 7 },
			{ id: "z2", kind: "zoom", start: 5, end: 8 },
		];
		const rows = packEffectRows(pills);
		expect(rows).toHaveLength(3);
		expect(rows[0].map((p) => p.id)).toEqual(["z1", "z2"]);
		expect(rows[1].map((p) => p.id)).toEqual(["t1"]);
		expect(rows[2].map((p) => p.id)).toEqual(["m1"]);
	});

	it("orders simultaneous starts deterministically by kind priority", () => {
		const pills: TestPill[] = [
			{ id: "m1", kind: "mosaic", start: 2, end: 4 },
			{ id: "t1", kind: "tilt3d", start: 2, end: 4 },
			{ id: "z1", kind: "zoom", start: 2, end: 4 },
		];
		const rows = packEffectRows(pills);
		expect(rows).toHaveLength(3);
		expect(rows.map((r) => r[0].id)).toEqual(["z1", "t1", "m1"]);
	});
});
