'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../../primitives/Button';
import { RAIL_SHEET_MEDIA_QUERY } from '../AppShell';
import { FilterRail } from '../FilterRail/FilterRail';
import type {
  FilterFacets,
  FilterState,
  FilterStatus,
  Region,
} from '../../../lib/filters';

export interface FilterSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: FilterState;
  onChange: (next: FilterState) => void;
  facets: FilterFacets;
  status: FilterStatus;
  /** The region from the visitor's location; unknown means Worldwide. */
  regionFromLocation?: Region | null;
  /** Reset action; when provided it replaces `onChange(reset(regionFromLocation))`. */
  onReset?: () => void;
  /** Whether Reset is available; defaults to `differsFromDefault`. */
  canReset?: boolean;
  /** Roles matching the current view, for the foot button ("Show 1 role", "Show {n} roles"). */
  resultCount: number;
  /** The "Filters" button that opened the sheet; receives focus when it closes. */
  triggerRef?: RefObject<HTMLElement | null>;
  /**
   * The app root to mark `inert` while the sheet is open. The sheet portals to
   * `document.body`, so pass an element that is a sibling of the portal, not an
   * ancestor. When omitted, every other element child of `document.body` is
   * marked `inert` (and restored on close or unmount).
   */
  inertRoot?: HTMLElement | RefObject<HTMLElement | null> | null;
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function subscribeSheetWidth(onChange: () => void) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const query = window.matchMedia(RAIL_SHEET_MEDIA_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function getSheetWidthSnapshot() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(RAIL_SHEET_MEDIA_QUERY).matches;
}

function getServerSheetWidthSnapshot() {
  // Render closed on the server and during hydration, then subscribe on the client.
  return false;
}

/** True below 900 px; false on the server and during hydration (SSR-safe). */
function useIsSheetWidth() {
  return useSyncExternalStore(
    subscribeSheetWidth,
    getSheetWidthSnapshot,
    getServerSheetWidthSnapshot,
  );
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'summary',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => {
      if (element.tabIndex < 0) return false;
      if (element.hasAttribute('disabled')) return false;
      if (element.getAttribute('aria-disabled') === 'true') return false;
      if (element.closest('[hidden]')) return false;
      if (element.closest('[inert]')) return false;
      return true;
    },
  );
}

function markInert(layer: HTMLElement | null, inertRoot: FilterSheetProps['inertRoot']) {
  const targets: HTMLElement[] = [];
  const explicitRoot =
    inertRoot && 'current' in inertRoot ? inertRoot.current : inertRoot;
  if (explicitRoot instanceof HTMLElement) {
    if (!layer || !explicitRoot.contains(layer)) {
      targets.push(explicitRoot);
    }
  } else if (layer) {
    const parent = layer.parentElement;
    if (parent) {
      for (const sibling of Array.from(parent.children)) {
        if (sibling !== layer && sibling instanceof HTMLElement) {
          targets.push(sibling);
        }
      }
    }
  }
  const changed: HTMLElement[] = [];
  for (const target of targets) {
    if (!target.hasAttribute('inert')) {
      target.setAttribute('inert', '');
      changed.push(target);
    }
  }
  return () => {
    for (const target of changed) target.removeAttribute('inert');
  };
}

function lockBodyScroll() {
  const body = document.body;
  const scrollY = window.scrollY;
  const previous = {
    position: body.style.position,
    top: body.style.top,
    left: body.style.left,
    right: body.style.right,
    width: body.style.width,
    overflow: body.style.overflow,
    paddingRight: body.style.paddingRight,
  };
  const scrollbarWidth =
    window.innerWidth - document.documentElement.clientWidth;
  body.style.position = 'fixed';
  body.style.top = `-${scrollY}px`;
  body.style.left = '0';
  body.style.right = '0';
  body.style.width = '100%';
  body.style.overflow = 'hidden';
  if (scrollbarWidth > 0) {
    const currentPadding = parseFloat(getComputedStyle(body).paddingRight) || 0;
    body.style.paddingRight = `${currentPadding + scrollbarWidth}px`;
  }
  return () => {
    body.style.position = previous.position;
    body.style.top = previous.top;
    body.style.left = previous.left;
    body.style.right = previous.right;
    body.style.width = previous.width;
    body.style.overflow = previous.overflow;
    body.style.paddingRight = previous.paddingRight;
    window.scrollTo(0, scrollY);
  };
}

export function FilterSheet({
  open,
  onOpenChange,
  value,
  onChange,
  facets,
  status,
  regionFromLocation,
  onReset,
  canReset,
  resultCount,
  triggerRef,
  inertRoot,
}: FilterSheetProps) {
  const isSheetWidth = useIsSheetWidth();
  const active = isSheetWidth && open;
  const layerRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const previousSheetWidthRef = useRef(isSheetWidth);

  const close = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);
  const closeRef = useRef(close);
  useIsomorphicLayoutEffect(() => {
    closeRef.current = close;
  });

  // Leaving sheet width releases the sheet; tell the parent so shrinking back
  // below 900 px does not reopen it on its own.
  useEffect(() => {
    const wasSheetWidth = previousSheetWidthRef.current;
    previousSheetWidthRef.current = isSheetWidth;
    if (wasSheetWidth && !isSheetWidth && open) {
      onOpenChange(false);
    }
  }, [isSheetWidth, open, onOpenChange]);

  useIsomorphicLayoutEffect(() => {
    if (!active) return undefined;
    const layer = layerRef.current;
    const dialog = dialogRef.current;
    if (!layer || !dialog) return undefined;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const releaseScroll = lockBodyScroll();
    const releaseInert = markInert(layer, inertRoot);

    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        const openMenuPanel = dialog.querySelector<HTMLElement>(
          '[data-menu-panel]:not([hidden])',
        );
        if (openMenuPanel) {
          // Let the open inline Menu consume Escape first (it returns focus to
          // its trigger); the next Escape closes the sheet.
          event.preventDefault();
          openMenuPanel.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'Escape',
              bubbles: true,
              cancelable: true,
            }),
          );
          return;
        }
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = getFocusable(dialog);
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeElement =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      if (!activeElement || !dialog.contains(activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      const index = focusables.indexOf(activeElement);
      if (event.shiftKey) {
        if (index <= 0) {
          event.preventDefault();
          last.focus();
        }
      } else if (index === -1 || index === focusables.length - 1) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleDocumentKeyDown);

    // If the focused control unmounts (for example Reset after a press), the
    // browser drops focus to body. Return it to the dialog so the trap holds.
    // A normal focus transition (for example Tab from Close, where the
    // Tooltip bubble unmounts during focusout) must never be rescued from:
    // track the last focused element and only act when that node itself is
    // removed, and only once the focus transition has settled.
    let lastFocused: Element | null = dialog;
    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof Element && dialog.contains(target)) {
        lastFocused = target;
      }
    };
    document.addEventListener('focusin', handleFocusIn);
    dialog.focus({ preventScroll: true });

    let cancelRescue: (() => void) | null = null;
    const observer = new MutationObserver((records) => {
      if (!dialog.isConnected || cancelRescue) return;
      const focused = lastFocused;
      if (!focused || focused.isConnected) return;
      const removedFocused = records.some((record) =>
        Array.from(record.removedNodes).some(
          (node) => node === focused || node.contains(focused),
        ),
      );
      if (!removedFocused) return;
      const rescue = () => {
        cancelRescue = null;
        if (!dialog.isConnected || focused.isConnected) return;
        const activeElement = document.activeElement;
        const focusLost =
          !activeElement ||
          activeElement === document.body ||
          activeElement === document.documentElement;
        if (focusLost) {
          dialog.focus({ preventScroll: true });
        }
      };
      if (typeof requestAnimationFrame === 'function') {
        const frame = requestAnimationFrame(rescue);
        cancelRescue = () => cancelAnimationFrame(frame);
      } else {
        const timer = window.setTimeout(rescue, 0);
        cancelRescue = () => window.clearTimeout(timer);
      }
    });
    observer.observe(dialog, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      cancelRescue?.();
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('keydown', handleDocumentKeyDown);
      releaseInert();
      releaseScroll();
      const opener = triggerRef?.current ?? previousFocusRef.current;
      previousFocusRef.current = null;
      const stillSheetWidth =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia(RAIL_SHEET_MEDIA_QUERY).matches;
      const focusOpener = () => {
        if (opener && opener.isConnected && typeof opener.focus === 'function') {
          opener.focus({ preventScroll: true });
          return true;
        }
        return false;
      };
      if (stillSheetWidth) {
        focusOpener();
      } else {
        // Resizing up to the rail removes the Filters button from the chip
        // row: land on the rail's first control instead of losing focus to body.
        const rail = document.querySelector<HTMLElement>(
          '#filters, [data-app-shell-rail]',
        );
        const firstControl = rail?.querySelector<HTMLElement>(
          'button:not([disabled]), [role="button"], a[href], input:not([disabled]), select:not([disabled])',
        );
        if (firstControl && firstControl.isConnected) {
          firstControl.focus({ preventScroll: true });
        } else {
          focusOpener();
        }
      }
    };
  }, [active, inertRoot, triggerRef]);

  if (!active || typeof document === 'undefined') return null;

  const footLabel =
    status === 'ready'
      ? `Show ${resultCount} ${resultCount === 1 ? 'role' : 'roles'}`
      : 'Close';

  return createPortal(
    <div
      ref={layerRef}
      data-filter-sheet-layer=""
      className="jb:fixed jb:inset-[0px] jb:z-(--jb-z-index-sheet)"
    >
      <div
        data-filter-sheet-scrim=""
        aria-hidden="true"
        onClick={close}
        className="jb:absolute jb:inset-[0px] jb:bg-overlay jb:animate-[jb-scrim-in_var(--jb-motion-arrive)_ease-out] jb:motion-reduce:animate-none"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Filters"
        tabIndex={-1}
        data-filter-sheet=""
        className="jb:absolute jb:left-[0px] jb:right-[0px] jb:bottom-[0px] jb:flex jb:max-h-[calc(100%-var(--jb-spacing-24))] jb:flex-col jb:overflow-hidden jb:rounded-t-card jb:bg-surface-raised jb:outline-none jb:animate-[jb-sheet-up_var(--jb-motion-arrive)_ease-out] jb:motion-reduce:animate-none"
      >
        <div
          data-filter-sheet-scroll=""
          className="jb:relative jb:min-h-[0px] jb:flex-1 jb:overflow-y-auto jb:overscroll-contain"
        >
          <FilterRail
            value={value}
            onChange={onChange}
            facets={facets}
            status={status}
            regionFromLocation={regionFromLocation}
            onReset={onReset}
            canReset={canReset}
            onClose={close}
            menuMode="inline"
          />
        </div>
        <div
          data-filter-sheet-foot=""
          className="jb:flex jb:shrink-0 jb:flex-col jb:bg-surface-raised jb:px-(--jb-spacing-16) jb:py-(--jb-inset-row) jb:[box-shadow:inset_0_calc(var(--jb-spacing-2)/2)_0_0_var(--jb-color-divider)]"
        >
          <Button
            variant="primary"
            className="jb:w-full jb:max-[899px]:h-(--jb-row-height-list) jb:max-[899px]:text-ui"
            onClick={close}
          >
            {footLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export type { FilterFacets, FilterState, FilterStatus, Region } from '../../../lib/filters';
