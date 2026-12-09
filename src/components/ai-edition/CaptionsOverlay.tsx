import { useEffect, useMemo, useRef } from "react";
import { annotationFontSizePx } from "@/lib/ai-edition/annotationScale";
import { type CaptionCue, captionBackgroundCss, captionBandRect } from "@/lib/ai-edition/captions";
import { useCaptions } from "@/lib/ai-edition/store/useCaptions";
import type { PlaybackClockRef } from "@/lib/ai-edition/timeline/playback-clock";

interface CaptionsOverlayProps {
	clockRef: PlaybackClockRef;
	containerHeight: number;
}

function findActiveCue(cues: readonly CaptionCue[], timeMs: number): CaptionCue | null {
	if (cues.length === 0) return null;
	let low = 0;
	let high = cues.length - 1;
	while (low <= high) {
		const mid = (low + high) >>> 1;
		const cue = cues[mid];
		if (timeMs < cue.startMs) {
			high = mid - 1;
		} else if (timeMs >= cue.endMs) {
			low = mid + 1;
		} else {
			return cue;
		}
	}
	return null;
}

/**
 * Live preview caption overlay. Driven directly by PlaybackClockRef so caption
 * changes never trigger React re-renders during playback, while matching the
 * exact band geometry, font scaling, and background color used by export.
 */
export function CaptionsOverlay({ clockRef, containerHeight }: CaptionsOverlayProps) {
	const { settings, cues } = useCaptions();
	const bandRef = useRef<HTMLDivElement | null>(null);
	const textRef = useRef<HTMLSpanElement | null>(null);

	const band = useMemo(() => captionBandRect(settings), [settings]);
	const bgCss = useMemo(() => captionBackgroundCss(settings), [settings]);
	const fontPx = useMemo(
		() => Math.max(10, annotationFontSizePx(settings.fontSize, containerHeight)),
		[settings.fontSize, containerHeight],
	);

	useEffect(() => {
		const bandEl = bandRef.current;
		const textEl = textRef.current;
		if (!bandEl || !textEl) return;

		let previousText = "";
		let previousVisible = false;

		const paint = () => {
			if (!settings.enabled || cues.length === 0) {
				if (previousVisible) {
					previousVisible = false;
					bandEl.style.visibility = "hidden";
				}
				return;
			}
			const timeMs = clockRef.current.virtualTimeSec * 1000;
			const active = findActiveCue(cues, timeMs);
			const nextText = active?.text ?? "";
			const nextVisible = nextText.length > 0;

			if (nextText !== previousText) {
				previousText = nextText;
				textEl.textContent = nextText;
			}
			if (nextVisible !== previousVisible) {
				previousVisible = nextVisible;
				bandEl.style.visibility = nextVisible ? "visible" : "hidden";
			}
		};

		paint();
		return clockRef.subscribe(paint);
	}, [clockRef, cues, settings.enabled]);

	if (!settings.enabled) return null;

	const justifyContent =
		settings.textAlign === "left"
			? "flex-start"
			: settings.textAlign === "right"
				? "flex-end"
				: "center";

	return (
		<div
			ref={bandRef}
			data-testid="captions-preview-overlay"
			style={{
				position: "absolute",
				left: `${band.x}%`,
				top: `${band.y}%`,
				width: `${band.width}%`,
				height: `${band.height}%`,
				display: "flex",
				alignItems: "center",
				justifyContent,
				pointerEvents: "none",
				zIndex: 25,
				visibility: "hidden",
			}}
		>
			<span
				ref={textRef}
				style={{
					display: "inline-block",
					maxWidth: "100%",
					padding: settings.backgroundEnabled ? "0.18em 0.45em" : "0",
					borderRadius: settings.backgroundEnabled ? "0.22em" : "0",
					background: bgCss,
					color: settings.color,
					fontFamily: settings.fontFamily,
					fontWeight: settings.fontWeight,
					fontSize: `${fontPx.toFixed(2)}px`,
					lineHeight: 1.25,
					textAlign: settings.textAlign,
					whiteSpace: "pre-wrap",
					wordBreak: "break-word",
					textShadow: settings.backgroundEnabled ? "none" : "0 2px 6px rgba(0, 0, 0, 0.75)",
				}}
			/>
		</div>
	);
}
