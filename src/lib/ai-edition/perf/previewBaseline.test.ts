// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { observePreviewVideo } from "./previewBaseline";

const diagnostic = vi.hoisted(() => ({
	enabled: false,
	listener: null as (() => void) | null,
	record: vi.fn(),
}));
vi.mock("./performanceBaseline", () => ({
	performanceBaseline: {
		get enabled() {
			return diagnostic.enabled;
		},
		record: diagnostic.record,
		subscribe: (listener: () => void) => {
			diagnostic.listener = listener;
			return () => {
				diagnostic.listener = null;
			};
		},
	},
}));

function fixture() {
	const video = document.createElement("video");
	let callback: VideoFrameRequestCallback | null = null;
	let dropped = 10;
	let total = 100;
	video.requestVideoFrameCallback = vi.fn((next) => {
		callback = next;
		return 1;
	});
	video.cancelVideoFrameCallback = vi.fn();
	video.getVideoPlaybackQuality = vi.fn(() => ({
		creationTime: 0,
		droppedVideoFrames: dropped,
		totalVideoFrames: total,
		corruptedVideoFrames: 0,
	}));
	return {
		video,
		frame: () => callback?.(0, { processingDuration: 0.004 } as VideoFrameCallbackMetadata),
		advance: () => {
			dropped += 2;
			total += 20;
		},
	};
}

beforeEach(() => {
	diagnostic.enabled = false;
	diagnostic.listener = null;
	diagnostic.record.mockClear();
	Object.defineProperty(document, "hidden", { configurable: true, value: false });
});

describe("preview baseline video observation", () => {
	it("adds no frame callbacks while disabled and cancels them on stop", () => {
		const { video } = fixture();
		const dispose = observePreviewVideo(video);
		expect(video.requestVideoFrameCallback).not.toHaveBeenCalled();
		diagnostic.enabled = true;
		diagnostic.listener?.();
		expect(video.requestVideoFrameCallback).toHaveBeenCalledOnce();
		diagnostic.enabled = false;
		diagnostic.listener?.();
		expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(1);
		dispose();
	});

	it("records real decoder milliseconds and only counter increments after start", () => {
		diagnostic.enabled = true;
		const { video, frame, advance } = fixture();
		const dispose = observePreviewVideo(video);
		advance();
		frame();
		expect(diagnostic.record).toHaveBeenCalledWith("preview.videoDecodeMs", 4);
		expect(diagnostic.record).toHaveBeenCalledWith("preview.videoDroppedFrames", 2);
		expect(diagnostic.record).toHaveBeenCalledWith("preview.videoTotalFrames", 20);
		dispose();
	});

	it("excludes hidden-window frames and resets counters when visible again", () => {
		diagnostic.enabled = true;
		const { video, frame, advance } = fixture();
		const dispose = observePreviewVideo(video);
		Object.defineProperty(document, "hidden", { configurable: true, value: true });
		document.dispatchEvent(new Event("visibilitychange"));
		advance();
		frame();
		expect(diagnostic.record).not.toHaveBeenCalled();
		Object.defineProperty(document, "hidden", { configurable: true, value: false });
		document.dispatchEvent(new Event("visibilitychange"));
		frame();
		expect(diagnostic.record).toHaveBeenCalledWith("preview.videoDroppedFrames", 0);
		dispose();
	});
});
