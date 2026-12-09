/**
 * Legacy helper retained for HUD / RecStage callers.
 * Only Windows and macOS are supported, where the app always owns source selection.
 */
export function usePortalOwnsSource(): boolean {
	return false;
}
