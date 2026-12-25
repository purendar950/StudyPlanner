import { useEffect, useRef } from "react";

/**
 * Shared dialog focus management.
 *
 * Attaches to the overlay container (via the returned ref) and, while
 * `active` is true:
 * - moves focus to the first focusable element inside the overlay
 * - traps Tab / Shift+Tab within the overlay's focusable elements
 * - closes the dialog on Escape (calls `onEscape`)
 * - restores focus to the previously focused element on close/unmount
 *
 * @param active Whether the dialog is open
 * @param onEscape Called when the user presses Escape
 * @returns A ref to attach to the overlay container div
 */
export function useFocusTrap(active: boolean, onEscape: () => void) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const getFocusable = (): HTMLElement[] => {
      if (!overlayRef.current) return [];
      return Array.from(
        overlayRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
        )
      );
    };
    const focusables = getFocusable();
    if (focusables.length > 0) focusables[0].focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onEscapeRef.current();
        return;
      }
      if (e.key === "Tab") {
        const focusables = getFocusable();
        if (focusables.length === 0) return;
        const current = document.activeElement as HTMLElement | null;
        const idx = current ? focusables.indexOf(current) : -1;
        if (e.shiftKey) {
          if (idx <= 0) focusables[focusables.length - 1].focus();
        } else {
          if (idx === focusables.length - 1) focusables[0].focus();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus();
    };
  }, [active]);

  return overlayRef;
}
