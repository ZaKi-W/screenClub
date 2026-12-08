/** Opt-in, in-memory diagnostics. No polling, persistence or network transmission. */
export interface BaselineMetadata {
	appVersion: string;
	commit: string;
	build: "packaged" | "development";
	device: string;
	os: string;
	memoryGB: number;
	material: string;
	previewWidth: number;
	previewHeight: number;
	previewMode: "quality" | "performance" | "power-saving";
	power: string;
	scenario: string;
}

interface MetricBucket {
	samples: number[];
	next: number;
	count: number;
	sum: number;
	min: number;
	max: number;
}

interface MetricSummary {
	count: number;
	sum: number;
	min: number;
	max: number;
	mean: number;
	retainedSamples: number;
	overwrittenSamples: number;
	p50: number;
	p95: number;
	p99: number;
}

const MAX_METRICS = 64;
const MAX_SAMPLES = 2048;
const noop = () => {
	// Disabled diagnostics must not read the clock or allocate per operation.
};

export class PerformanceBaseline {
	private active = false;
	private generation = 0;
	private metadata: BaselineMetadata | null = null;
	private startedAt = 0;
	private stoppedAt = 0;
	private recordedAt: string | null = null;
	private metricLimitRejectedSamples = 0;
	private metrics = new Map<string, MetricBucket>();
	private listeners = new Set<() => void>();

	constructor(private readonly now: () => number = () => performance.now()) {}

	get enabled(): boolean {
		return this.active;
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	start(metadata: BaselineMetadata): void {
		// Runtime checks also protect the console API from incomplete benchmark records.
		const textFields = [
			"appVersion",
			"commit",
			"device",
			"os",
			"material",
			"power",
			"scenario",
		] as const;
		if (
			!metadata ||
			textFields.some(
				(key) =>
					typeof metadata[key] !== "string" || !metadata[key].trim() || metadata[key].length > 1024,
			) ||
			![metadata.memoryGB, metadata.previewWidth, metadata.previewHeight].every(
				(value) => Number.isFinite(value) && value > 0,
			) ||
			!["packaged", "development"].includes(metadata.build) ||
			!["quality", "performance", "power-saving"].includes(metadata.previewMode)
		) {
			throw new Error("Complete benchmark metadata is required before recording.");
		}
		this.metadata = {
			appVersion: metadata.appVersion,
			commit: metadata.commit,
			build: metadata.build,
			device: metadata.device,
			os: metadata.os,
			memoryGB: metadata.memoryGB,
			material: metadata.material,
			previewWidth: metadata.previewWidth,
			previewHeight: metadata.previewHeight,
			previewMode: metadata.previewMode,
			power: metadata.power,
			scenario: metadata.scenario,
		};
		this.generation++;
		this.metrics.clear();
		this.metricLimitRejectedSamples = 0;
		this.startedAt = this.now();
		this.recordedAt = new Date().toISOString();
		this.stoppedAt = 0;
		this.active = true;
		this.listeners.forEach((listener) => listener());
	}

	record(metric: string, value: number): void {
		if (!this.active || !Number.isFinite(value) || value < 0 || !metric || metric.length > 80)
			return;
		let bucket = this.metrics.get(metric);
		if (!bucket) {
			if (this.metrics.size >= MAX_METRICS) {
				this.metricLimitRejectedSamples++;
				return;
			}
			bucket = { samples: [], next: 0, count: 0, sum: 0, min: Infinity, max: 0 };
			this.metrics.set(metric, bucket);
		}
		if (bucket.samples.length < MAX_SAMPLES) bucket.samples.push(value);
		else bucket.samples[bucket.next] = value;
		bucket.next = (bucket.next + 1) % MAX_SAMPLES;
		bucket.count++;
		bucket.sum += value;
		bucket.min = Math.min(bucket.min, value);
		bucket.max = Math.max(bucket.max, value);
	}

	/** Completion is single-use and cannot contaminate a later recording session. */
	measure(metric: string): () => void {
		if (!this.active) return noop;
		const generation = this.generation;
		const startedAt = this.now();
		let completed = false;
		return () => {
			if (completed || generation !== this.generation) return;
			completed = true;
			this.record(metric, this.now() - startedAt);
		};
	}

	stop() {
		if (this.active) {
			this.stoppedAt = this.now();
			this.active = false;
			this.listeners.forEach((listener) => listener());
		}
		return this.snapshot();
	}

	snapshot() {
		const metrics: Record<string, MetricSummary> = Object.fromEntries(
			[...this.metrics].map(([name, bucket]) => {
				const sorted = [...bucket.samples].sort((a, b) => a - b);
				const percentile = (p: number) => sorted[Math.ceil(sorted.length * p) - 1];
				return [
					name,
					{
						count: bucket.count,
						sum: bucket.sum,
						min: bucket.min,
						max: bucket.max,
						mean: bucket.sum / bucket.count,
						retainedSamples: sorted.length,
						overwrittenSamples: bucket.count - sorted.length,
						p50: percentile(0.5),
						p95: percentile(0.95),
						p99: percentile(0.99),
					},
				];
			}),
		);
		return {
			schemaVersion: 1,
			recordedAt: this.recordedAt,
			metadata: this.metadata ? { ...this.metadata } : null,
			active: this.active,
			elapsedMs: this.metadata ? (this.active ? this.now() : this.stoppedAt) - this.startedAt : 0,
			limits: { metrics: MAX_METRICS, samplesPerMetric: MAX_SAMPLES },
			metricLimitRejectedSamples: this.metricLimitRejectedSamples,
			percentileScope: "latest-retained-samples",
			metrics,
		};
	}
}

export const performanceBaseline = new PerformanceBaseline();

if (typeof window !== "undefined") {
	const controls = {
		start: (metadata: BaselineMetadata) => performanceBaseline.start(metadata),
		stop: () => performanceBaseline.stop(),
		snapshot: () => performanceBaseline.snapshot(),
		/** Chromium JS heap only; not process RSS, native allocations or GPU memory. */
		sampleMemory: () => {
			const memory = (
				performance as Performance & {
					memory?: { usedJSHeapSize: number; totalJSHeapSize: number };
				}
			).memory;
			if (!performanceBaseline.enabled || !memory) return false;
			performanceBaseline.record("memory.renderer-js-heap-used.bytes", memory.usedJSHeapSize);
			performanceBaseline.record("memory.renderer-js-heap-total.bytes", memory.totalJSHeapSize);
			return true;
		},
	};
	(window as Window & { __performanceBaseline?: typeof controls }).__performanceBaseline = controls;
}
