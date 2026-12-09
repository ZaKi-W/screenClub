import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const INITIAL_DELAY_MS = 350;
const WARM_DELAY_MS = 80;
const WARM_WINDOW_MS = 450;
const VIEWPORT_MARGIN_PX = 8;
const OFFSET_PX = 8;

type Placement = "top" | "bottom" | "left";

interface ActiveTooltip {
	text: string;
	anchorRect: DOMRect;
	placement: Placement;
}

const CANDIDATE_SELECTOR =
	"[data-tooltip], [title], button[aria-label], [role='button'][aria-label]";

function resolveTooltipCandidate(start: EventTarget | null): {
	el: HTMLElement;
	text: string;
} | null {
	if (!(start instanceof Element)) return null;
	let node: HTMLElement | null = start.closest<HTMLElement>(CANDIDATE_SELECTOR);
	while (node) {
		const explicit = node.getAttribute("data-tooltip")?.trim();
		if (explicit) return { el: node, text: explicit };

		const nativeTitle = node.getAttribute("title")?.trim();
		if (nativeTitle) return { el: node, text: nativeTitle };

		// Only fall back to aria-label for icon-only buttons so text buttons
		// don't show redundant tooltips repeating their own visible label.
		const ariaLabel = node.getAttribute("aria-label")?.trim();
		if (ariaLabel && (node.textContent?.trim() ?? "") === "") {
			return { el: node, text: ariaLabel };
		}

		node = node.parentElement?.closest<HTMLElement>(CANDIDATE_SELECTOR) ?? null;
	}
	return null;
}

function choosePlacement(rect: DOMRect): Placement {
	// Vertical icon rails pinned to the right edge (e.g. FacetRail) look best
	// with tooltips opening to their left rather than overlapping sibling icons.
	if (rect.right > window.innerWidth - 72 && rect.width <= 48 && rect.top >= 58) {
		return "left";
	}
	// Top-bar controls open downward so they never clip against the window frame.
	if (rect.top < 64) {
		return "bottom";
	}
	return "top";
}

/**
 * Global delayed tooltip layer.
 *
 * Upgrades every element with `title`, `data-tooltip`, or icon-only `aria-label`
 * into a consistent dark-frosted desktop tooltip that appears after a short hover
 * dwell (~350ms), switches quickly while moving between neighbouring controls,
 * and temporarily suppresses the browser's native title popup without permanently
 * removing the `title` attribute from the DOM.
 */
export function GlobalTooltipLayer() {
	const [tooltip, setTooltip] = useState<ActiveTooltip | null>(null);
	const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
	const bubbleRef = useRef<HTMLDivElement | null>(null);

	const hoveredElRef = useRef<HTMLElement | null>(null);
	const suppressedTitleRef = useRef<{ el: HTMLElement; value: string } | null>(null);
	const showTimerRef = useRef<number | null>(null);
	const lastClosedAtRef = useRef<number>(0);
	const visibleRef = useRef<boolean>(false);
	visibleRef.current = tooltip !== null;

	useEffect(() => {
		const restoreSuppressedTitle = () => {
			const saved = suppressedTitleRef.current;
			if (!saved) return;
			if (saved.el.isConnected && !saved.el.hasAttribute("title")) {
				saved.el.setAttribute("title", saved.value);
			}
			suppressedTitleRef.current = null;
		};

		const clearPendingTimer = () => {
			if (showTimerRef.current !== null) {
				window.clearTimeout(showTimerRef.current);
				showTimerRef.current = null;
			}
		};

		const hide = () => {
			clearPendingTimer();
			if (visibleRef.current) {
				lastClosedAtRef.current = Date.now();
			}
			hoveredElRef.current = null;
			restoreSuppressedTitle();
			setTooltip(null);
			setCoords(null);
		};

		const onPointerOver = (event: PointerEvent) => {
			if (event.pointerType === "touch") return;
			const candidate = resolveTooltipCandidate(event.target);
			if (!candidate) {
				if (hoveredElRef.current) hide();
				return;
			}
			if (candidate.el === hoveredElRef.current) return;

			clearPendingTimer();
			if (visibleRef.current) {
				lastClosedAtRef.current = Date.now();
			}
			restoreSuppressedTitle();

			hoveredElRef.current = candidate.el;
			const nativeTitle = candidate.el.getAttribute("title");
			if (nativeTitle !== null) {
				suppressedTitleRef.current = { el: candidate.el, value: nativeTitle };
				candidate.el.removeAttribute("title");
			}

			const isWarm = visibleRef.current || Date.now() - lastClosedAtRef.current <= WARM_WINDOW_MS;
			const delay = isWarm ? WARM_DELAY_MS : INITIAL_DELAY_MS;
			const targetEl = candidate.el;
			const text = candidate.text;

			showTimerRef.current = window.setTimeout(() => {
				showTimerRef.current = null;
				if (hoveredElRef.current !== targetEl || !targetEl.isConnected) return;
				const rect = targetEl.getBoundingClientRect();
				if (rect.width === 0 && rect.height === 0) return;
				setTooltip({
					text,
					anchorRect: rect,
					placement: choosePlacement(rect),
				});
			}, delay);
		};

		const onPointerOut = (event: PointerEvent) => {
			const current = hoveredElRef.current;
			if (!current) return;
			const nextTarget = event.relatedTarget;
			if (nextTarget instanceof Node && current.contains(nextTarget)) return;
			hide();
		};

		document.addEventListener("pointerover", onPointerOver, true);
		document.addEventListener("pointerout", onPointerOut, true);
		document.addEventListener("pointerdown", hide, true);
		document.addEventListener("scroll", hide, true);
		window.addEventListener("keydown", hide, true);
		window.addEventListener("blur", hide);

		return () => {
			hide();
			document.removeEventListener("pointerover", onPointerOver, true);
			document.removeEventListener("pointerout", onPointerOut, true);
			document.removeEventListener("pointerdown", hide, true);
			document.removeEventListener("scroll", hide, true);
			window.removeEventListener("keydown", hide, true);
			window.removeEventListener("blur", hide);
		};
	}, []);

	useLayoutEffect(() => {
		if (!tooltip) {
			setCoords(null);
			return;
		}
		const bubble = bubbleRef.current;
		if (!bubble) return;
		const bw = bubble.offsetWidth;
		const bh = bubble.offsetHeight;
		const { anchorRect, placement } = tooltip;

		let left = 0;
		let top = 0;

		if (placement === "left") {
			left = anchorRect.left - bw - OFFSET_PX;
			top = anchorRect.top + (anchorRect.height - bh) / 2;
		} else if (placement === "bottom") {
			left = anchorRect.left + (anchorRect.width - bw) / 2;
			top = anchorRect.bottom + OFFSET_PX;
		} else {
			left = anchorRect.left + (anchorRect.width - bw) / 2;
			top = anchorRect.top - bh - OFFSET_PX;
			if (top < VIEWPORT_MARGIN_PX) {
				top = anchorRect.bottom + OFFSET_PX;
			}
		}

		left = Math.max(
			VIEWPORT_MARGIN_PX,
			Math.min(window.innerWidth - bw - VIEWPORT_MARGIN_PX, left),
		);
		top = Math.max(VIEWPORT_MARGIN_PX, Math.min(window.innerHeight - bh - VIEWPORT_MARGIN_PX, top));

		setCoords({ left: Math.round(left), top: Math.round(top) });
	}, [tooltip]);

	if (!tooltip) return null;

	return createPortal(
		<div
			ref={bubbleRef}
			role="tooltip"
			data-testid="global-tooltip"
			data-placement={tooltip.placement}
			style={{
				position: "fixed",
				left: coords ? coords.left : -9999,
				top: coords ? coords.top : -9999,
				zIndex: 9999,
				pointerEvents: "none",
				maxWidth: 280,
				padding: "5px 9px",
				borderRadius: 7,
				background: "rgba(15, 18, 22, 0.94)",
				border: "1px solid rgba(255, 255, 255, 0.14)",
				boxShadow: "0 8px 24px -6px rgba(0, 0, 0, 0.65)",
				backdropFilter: "blur(12px)",
				WebkitBackdropFilter: "blur(12px)",
				color: "#f3f7f6",
				fontSize: 11.5,
				fontWeight: 500,
				lineHeight: 1.35,
				letterSpacing: "0.01em",
				whiteSpace: "nowrap",
				overflow: "hidden",
				textOverflow: "ellipsis",
				opacity: coords ? 1 : 0,
				transition: "opacity 100ms ease-out",
			}}
		>
			{tooltip.text}
		</div>,
		document.body,
	);
}
