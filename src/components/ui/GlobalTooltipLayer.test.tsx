// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalTooltipLayer } from "./GlobalTooltipLayer";

describe("GlobalTooltipLayer", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("shows a delayed tooltip on hover, suppresses native title while hovered, and restores title on leave", () => {
		render(
			<>
				<GlobalTooltipLayer />
				<button type="button" title="Split clip">
					<svg aria-hidden />
				</button>
			</>,
		);

		const button = screen.getByRole("button");
		vi.spyOn(button, "getBoundingClientRect").mockReturnValue({
			x: 100,
			y: 120,
			left: 100,
			top: 120,
			right: 132,
			bottom: 152,
			width: 32,
			height: 32,
			toJSON: () => ({}),
		});

		fireEvent.pointerOver(button);
		// Native title is suppressed immediately so browser tooltip never competes.
		expect(button).not.toHaveAttribute("title");
		expect(screen.queryByTestId("global-tooltip")).toBeNull();

		act(() => {
			vi.advanceTimersByTime(360);
		});
		expect(screen.getByTestId("global-tooltip")).toHaveTextContent("Split clip");

		fireEvent.pointerOut(button);
		expect(screen.queryByTestId("global-tooltip")).toBeNull();
		expect(button).toHaveAttribute("title", "Split clip");
	});

	it("falls back to aria-label for icon-only buttons without title", () => {
		render(
			<>
				<GlobalTooltipLayer />
				<button type="button" aria-label="Collapse panel">
					<svg aria-hidden />
				</button>
			</>,
		);

		const button = screen.getByRole("button", { name: "Collapse panel" });
		vi.spyOn(button, "getBoundingClientRect").mockReturnValue({
			x: 200,
			y: 200,
			left: 200,
			top: 200,
			right: 228,
			bottom: 228,
			width: 28,
			height: 28,
			toJSON: () => ({}),
		});

		fireEvent.pointerOver(button);
		act(() => {
			vi.advanceTimersByTime(360);
		});
		expect(screen.getByTestId("global-tooltip")).toHaveTextContent("Collapse panel");
	});

	it("hides immediately when the user clicks the button", () => {
		render(
			<>
				<GlobalTooltipLayer />
				<button type="button" title="Undo">
					<svg aria-hidden />
				</button>
			</>,
		);

		const button = screen.getByRole("button");
		vi.spyOn(button, "getBoundingClientRect").mockReturnValue({
			x: 80,
			y: 20,
			left: 80,
			top: 20,
			right: 112,
			bottom: 52,
			width: 32,
			height: 32,
			toJSON: () => ({}),
		});

		fireEvent.pointerOver(button);
		act(() => {
			vi.advanceTimersByTime(360);
		});
		expect(screen.getByTestId("global-tooltip")).toHaveTextContent("Undo");

		fireEvent.pointerDown(button);
		expect(screen.queryByTestId("global-tooltip")).toBeNull();
		expect(button).toHaveAttribute("title", "Undo");
	});
});
