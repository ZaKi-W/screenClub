import { performanceBaseline } from "./performanceBaseline";

/** Observe the existing Chromium decoder only while diagnostics are enabled.
 * processingDuration is decoder time, not the interval between displayed frames.
 */
export function observePreviewVideo(video: HTMLVideoElement): () => void {
	let frameHandle: number | null = null;
	let previousQuality: VideoPlaybackQuality | null = null;
	const sampleQuality = () => {
		if (
			!performanceBaseline.enabled ||
			document.hidden ||
			typeof video.getVideoPlaybackQuality !== "function"
		)
			return;
		const quality = video.getVideoPlaybackQuality();
		if (previousQuality) {
			// Counters may reset after a source reload. Do not count pre-session frames.
			performanceBaseline.record(
				"preview.videoDroppedFrames",
				Math.max(0, quality.droppedVideoFrames - previousQuality.droppedVideoFrames),
			);
			performanceBaseline.record(
				"preview.videoTotalFrames",
				Math.max(0, quality.totalVideoFrames - previousQuality.totalVideoFrames),
			);
		}
		previousQuality = quality;
	};
	const cancelFrame = () => {
		if (frameHandle !== null) video.cancelVideoFrameCallback(frameHandle);
		frameHandle = null;
	};
	const scheduleFrame = () => {
		if (
			!performanceBaseline.enabled ||
			document.hidden ||
			typeof video.requestVideoFrameCallback !== "function"
		)
			return;
		frameHandle = video.requestVideoFrameCallback((_now, metadata) => {
			frameHandle = null;
			if (!performanceBaseline.enabled || document.hidden) return;
			if (typeof metadata.processingDuration === "number") {
				performanceBaseline.record("preview.videoDecodeMs", metadata.processingDuration * 1000);
			}
			sampleQuality();
			scheduleFrame();
		});
	};
	const onStateChange = () => {
		cancelFrame();
		previousQuality = null;
		if (performanceBaseline.enabled) {
			sampleQuality();
			scheduleFrame();
		}
	};
	const unsubscribe = performanceBaseline.subscribe(onStateChange);
	video.addEventListener("pause", sampleQuality);
	document.addEventListener("visibilitychange", onStateChange);
	onStateChange();
	return () => {
		unsubscribe();
		video.removeEventListener("pause", sampleQuality);
		document.removeEventListener("visibilitychange", onStateChange);
		sampleQuality();
		cancelFrame();
	};
}
