import { describe, expect, it } from "vitest";
import { type BaselineMetadata, PerformanceBaseline } from "./performanceBaseline";

const metadata: BaselineMetadata = {
	appVersion: "1.9.0",
	commit: "test",
	build: "packaged",
	device: "M1",
	os: "macOS 14",
	memoryGB: 16,
	material: "fixture-sha256",
	previewWidth: 1280,
	previewHeight: 720,
	previewMode: "performance",
	power: "AC",
	scenario: "playback",
};

describe("performance baseline recorder", () => {
	it("does no clock work or recording until explicitly started", () => {
		const recorder = new PerformanceBaseline(() => {
			throw new Error("unexpected clock access");
		});
		recorder.record("seek.ms", 12);
		recorder.measure("seek.ms")();
		expect(recorder.stop().metrics).toEqual({});
	});

	it("requires complete metadata and copies it for reproducible reports", () => {
		const recorder = new PerformanceBaseline(() => 0);
		expect(() => recorder.start({ ...metadata, device: "" })).toThrow();
		expect(() => recorder.start({ ...metadata, previewWidth: Number.NaN })).toThrow();
		const input = { ...metadata };
		recorder.start(input);
		input.device = "changed";
		const report = recorder.snapshot();
		if (report.metadata) report.metadata.device = "mutated report";
		expect(recorder.snapshot().metadata?.device).toBe("M1");
	});

	it("bounds retained metrics and samples while preserving whole-run totals", () => {
		const recorder = new PerformanceBaseline(() => 0);
		recorder.start(metadata);
		for (let i = 0; i < 2050; i++) recorder.record("seek.ms", i);
		for (let i = 0; i < 80; i++) recorder.record(`metric.${i}`, 1);
		recorder.record("invalid", Number.NaN);
		recorder.record("negative", -1);
		const report = recorder.snapshot();
		expect(Object.keys(report.metrics)).toHaveLength(64);
		expect(report.metricLimitRejectedSamples).toBe(17);
		expect(report.metrics["seek.ms"]).toMatchObject({
			count: 2050,
			retainedSamples: 2048,
			overwrittenSamples: 2,
			min: 0,
			max: 2049,
			mean: 1024.5,
			p50: 1025,
			p95: 1947,
		});
	});

	it("records spans once, rejects stale spans and freezes stopped duration", () => {
		let now = 0;
		const recorder = new PerformanceBaseline(() => now);
		recorder.start(metadata);
		const end = recorder.measure("seek.ms");
		now = 20;
		end();
		end();
		expect(recorder.stop().metrics["seek.ms"].count).toBe(1);
		now = 30;
		expect(recorder.snapshot().elapsedMs).toBe(20);
		recorder.start(metadata);
		const stale = recorder.measure("stale.ms");
		recorder.start(metadata);
		now = 50;
		stale();
		expect(recorder.snapshot().metrics).toEqual({});
	});

	it("notifies activation subscribers and releases subscriptions", () => {
		const recorder = new PerformanceBaseline(() => 0);
		const states: boolean[] = [];
		const unsubscribe = recorder.subscribe(() => states.push(recorder.enabled));
		recorder.start(metadata);
		recorder.start(metadata);
		recorder.stop();
		recorder.stop();
		unsubscribe();
		recorder.start(metadata);
		expect(states).toEqual([true, true, false]);
	});
});
