'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';
import { Button } from '../../primitives/Button';
import { EmptyState } from '../../primitives/EmptyState';
import { Surface } from '../../primitives/Surface';
import { UNAVAILABLE_TITLE } from '../../../lib/job-page/format';
import { FactsBody } from '../FactsBody';
import type { JobFacts, ReportState } from '../FactsBody';
import { focusAfterPeek } from './focus';

const useIsoLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/** Scroll distance over which the peek head goes from rest to compact (J70). */
const COMPRESS_DISTANCE = 96;

export interface PeekUnavailable {
  /** "Last checked …" line, computed by the caller (SSR absolute, client age). */
  description?: string;
}

interface PeekBaseProps {
  /** Zero-based position in the current results list. */
  index: number;
  /** Number of roles in the current results list. */
  total: number;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  /**
   * Row link that receives focus when the peek closes (R11, J64). If it is
   * missing or detached, focus moves to the list's active (or first) row link,
   * never to the list container or document.body (backlog 81).
   */
  returnFocusRef: RefObject<HTMLElement | null>;
  reportState?: ReportState;
  onReportClosed?: () => void;
  /** Route-driven peeks remount per URL; announce the current position at once. */
  announcePositionOnMount?: boolean;
  /**
   * True when the peeked role is not in the current filtered list (W4b-4):
   * hide "Role n of N" and disable J/K and the Prev/Next buttons rather than
   * showing a false position.
   */
  positionHidden?: boolean;
  className?: string;
}

export interface PeekJobProps extends PeekBaseProps {
  job: JobFacts;
  unavailable?: undefined;
}

export interface PeekUnavailableProps extends PeekBaseProps {
  /** Unavailable (expired/known) state shown inside the panel instead of facts. */
  unavailable: PeekUnavailable;
  job?: undefined;
}

export type PeekProps = PeekJobProps | PeekUnavailableProps;

function isTypingTarget(active: Element | null): boolean {
  if (!(active instanceof HTMLElement)) return false;
  if (active.isContentEditable) return true;
  const contentEditable = active.getAttribute('contenteditable');
  if (
    contentEditable === '' ||
    contentEditable === 'true' ||
    contentEditable === 'plaintext-only'
  ) {
    return true;
  }
  const tag = active.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

const ROOT_CLASSES = [
  'jb:relative jb:box-border jb:w-full jb:overflow-auto jb:overscroll-contain',
  'jb:pt-(--jb-panel-inset) jb:px-(--jb-page-gutter) jb:pb-32',
  'jb:sticky',
  'jb:h-[calc(100dvh-var(--jb-header-height)-var(--jb-panel-inset)*2)]',
  'jb:max-[900px]:static jb:max-[900px]:h-dvh',
  'jb:max-[900px]:rounded-[0px] jb:max-[900px]:[box-shadow:none]',
].join(' ');

// On phones the 28 px nav buttons keep their look while the hit area grows to
// 44 x 44; Next moves 16 px further from Prev so the two hit areas do not overlap.
const PEEK_TOUCH_HIT_CLASS =
  "jb:max-[760px]:after:absolute jb:max-[760px]:after:block jb:max-[760px]:after:content-[''] jb:max-[760px]:after:-left-8 jb:max-[760px]:after:-right-8 jb:max-[760px]:after:-top-8 jb:max-[760px]:after:-bottom-8";

interface PeekBarProps {
  index: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  announceOnMount?: boolean;
  positionHidden?: boolean;
}

function PeekBar({
  index,
  total,
  onPrev,
  onNext,
  onClose,
  announceOnMount = false,
  positionHidden = false,
}: PeekBarProps) {
  const showPosition = !positionHidden;
  const prevDisabled = !showPosition || index <= 0;
  const nextDisabled = !showPosition || index >= total - 1;
  const [positionAnnouncement, setPositionAnnouncement] = useState(
    announceOnMount && showPosition ? `Role ${index + 1} of ${total}` : '',
  );
  const lastPositionRef = useRef(showPosition ? `${index}:${total}` : '');

  useEffect(() => {
    if (!showPosition) {
      lastPositionRef.current = '';
      return;
    }
    const position = `${index}:${total}`;
    if (lastPositionRef.current === position) return;
    lastPositionRef.current = position;
    setPositionAnnouncement(`Role ${index + 1} of ${total}`);
  }, [index, total, showPosition]);
  const liveAnnouncement = showPosition ? positionAnnouncement : '';

  return (
    <div
      data-peek-bar=""
      className="jb:-mx-(--jb-panel-inset) jb:flex jb:h-(--jb-control-height-large) jb:items-center jb:gap-(--jb-inline-pair) jb:text-button-label jb:text-text-secondary"
    >
      <Button
        variant="ghost"
        size="icon"
        icon="chevron-up"
        aria-label="Previous role"
        tooltip="Previous (K)"
        disabled={prevDisabled}
        onClick={onPrev}
        className={PEEK_TOUCH_HIT_CLASS}
      />
      <Button
        variant="ghost"
        size="icon"
        icon="chevron-down"
        aria-label="Next role"
        tooltip="Next (J)"
        disabled={nextDisabled}
        onClick={onNext}
        className={`${PEEK_TOUCH_HIT_CLASS} jb:max-[760px]:ml-16`}
      />
      {showPosition ? (
        <span
          data-peek-position=""
          className="jb:ml-(--jb-stack-related) jb:tabular-nums"
        >
          {index + 1} of {total}
        </span>
      ) : null}
      <span
        role="status"
        aria-live="polite"
        data-peek-position-status=""
        className="jb:sr-only"
      >
        {liveAnnouncement}
      </span>
      <span className="jb:flex-1" aria-hidden="true" />
      <Button
        variant="ghost"
        size="icon"
        icon="x"
        aria-label="Close details"
        tooltip="Close (Esc)"
        onClick={onClose}
        className={PEEK_TOUCH_HIT_CLASS}
      />
    </div>
  );
}

/**
 * Peek shell (AC-K24, J64, J65, J70, J72, J73): the controlled side panel
 * that wraps FactsBody in the peek heading level. URL wiring stays in the
 * parent (Phase 4). It owns the nav row, J/K/Esc keys, focus arrival and
 * return, and the scroll-linked compression of the sticky head over the
 * first 96 px of its own scroll. The panel never traps focus.
 */
export function Peek(props: PeekProps) {
  const {
    index,
    total,
    onPrev,
    onNext,
    onClose,
    returnFocusRef,
    reportState = 'idle',
    onReportClosed,
    announcePositionOnMount = false,
    positionHidden = false,
    className,
  } = props;
  const job = 'job' in props ? props.job : undefined;
  const unavailable =
    'unavailable' in props ? props.unavailable : undefined;
  const jobId = job?.id;
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const rootId = `peek-root-${reactId}`;
  const frameRef = useRef(0);

  const getRoot = useCallback(
    () => document.getElementById(rootId),
    [rootId],
  );

  const applyCompression = useCallback(() => {
    const root = getRoot();
    if (!root) return;
    const scrollTop = Math.max(0, root.scrollTop);
    const raw = Math.min(1, scrollTop / COMPRESS_DISTANCE);
    const eased = prefersReducedMotion()
      ? raw >= 1
        ? 1
        : 0
      : 1 - Math.pow(1 - raw, 3);
    root.style.setProperty('--jb-peek-compress', eased.toFixed(4));
    const compact = raw >= 1 ? 'true' : 'false';
    if (root.getAttribute('data-peek-compact') !== compact) {
      root.setAttribute('data-peek-compact', compact);
    }
    const stuck = scrollTop > 0 ? 'true' : 'false';
    if (root.getAttribute('data-peek-stuck') !== stuck) {
      root.setAttribute('data-peek-stuck', stuck);
    }
  }, [getRoot]);

  const measureHead = useCallback(() => {
    const root = getRoot();
    if (!root) return;
    const head = root.querySelector<HTMLElement>('[data-peek-head]');
    if (!head) return;

    // Measure the natural rest layout, then turn on the scroll-linked rules.
    root.removeAttribute('data-peek-ready');
    root.removeAttribute('data-peek-compact');
    root.style.setProperty('--jb-peek-compress', '0');

    const title = head.querySelector<HTMLElement>('[data-facts-title]');
    const fsub = head.querySelector<HTMLElement>('[data-fsub]');
    const main = head.querySelector<HTMLElement>('[data-ph-main]');
    const body = head.querySelector<HTMLElement>('[data-ph-body]');
    const receiptWrap = main?.querySelector<HTMLElement>('[data-hcol]');
    const receiptChild = receiptWrap?.firstElementChild as HTMLElement | null;
    const also = head.querySelector<HTMLElement>(
      '[data-actions-row] > [data-also]',
    );
    const report = head.querySelector<HTMLElement>(
      '[data-actions-row] > [data-report-line], [data-actions-row] > [data-report-status]',
    );
    const button = head.querySelector<HTMLElement>(
      '[data-acts-row] a, [data-acts-row] button',
    );

    if (title) {
      head.style.setProperty(
        '--jb-peek-title-h',
        `${title.getBoundingClientRect().height}px`,
      );
    }
    if (fsub) {
      head.style.setProperty(
        '--jb-peek-fsub-h',
        `${fsub.getBoundingClientRect().height}px`,
      );
    }
    if (receiptChild) {
      head.style.setProperty(
        '--jb-peek-receipt-h',
        `${receiptChild.getBoundingClientRect().height}px`,
      );
    }
    if (also) {
      also.style.setProperty(
        '--jb-peek-line-h',
        `${also.getBoundingClientRect().height}px`,
      );
    }
    if (report) {
      report.style.setProperty(
        '--jb-peek-line-h',
        `${report.getBoundingClientRect().height}px`,
      );
    }
    if (body && button) {
      const bodyWidth = body.getBoundingClientRect().width;
      const buttonWidth = button.getBoundingClientRect().width;
      head.style.setProperty(
        '--jb-peek-btn-w',
        `${buttonWidth.toFixed(2)}px`,
      );
      head.style.setProperty(
        '--jb-peek-btn-x',
        `${Math.max(0, bodyWidth - buttonWidth).toFixed(2)}px`,
      );
    }

    root.setAttribute('data-peek-ready', 'true');
    applyCompression();
  }, [applyCompression, getRoot]);

  // Opening and moving to another role focuses the heading (no ring), and a
  // new role starts its own scroll at the top (as the prototype re-renders).
  useIsoLayoutEffect(() => {
    const root = getRoot();
    if (!root) return;
    root.scrollTop = 0;
    const title = root.querySelector<HTMLElement>(
      '[data-facts-title], [data-peek-focus]',
    );
    title?.focus({ preventScroll: true });
  }, [getRoot, jobId]);

  useIsoLayoutEffect(() => {
    measureHead();
  }, [measureHead, job, unavailable, reportState]);

  useEffect(() => {
    const root = getRoot();
    if (!root) return undefined;
    const onScroll = () => {
      if (frameRef.current) return;
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = 0;
        applyCompression();
      });
    };
    root.addEventListener('scroll', onScroll, { passive: true });
    applyCompression();

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => measureHead())
        : null;
    observer?.observe(root);
    const onResize = () => measureHead();
    window.addEventListener('resize', onResize);
    let cancelled = false;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) measureHead();
      });
    }
    return () => {
      cancelled = true;
      root.removeEventListener('scroll', onScroll);
      if (frameRef.current) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = 0;
      }
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [applyCompression, getRoot, measureHead]);

  const close = useCallback(() => {
    onClose();
    focusAfterPeek(returnFocusRef.current);
  }, [onClose, returnFocusRef]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const active = document.activeElement;
      if (isTypingTarget(active)) return;
      const root = getRoot();
      if (!root || !(active instanceof HTMLElement)) return;
      const insidePeek = root.contains(active);
      const onListRow = Boolean(active.closest('[data-row-link]'));
      if (!insidePeek && !onListRow) return;

      if (event.key === 'Escape' || event.key === 'Esc') {
        event.preventDefault();
        close();
        return;
      }
      if (positionHidden) return;
      const key = event.key.toLowerCase();
      if (key === 'j') {
        if (index < total - 1) {
          event.preventDefault();
          onNext();
        }
        return;
      }
      if (key === 'k') {
        if (index > 0) {
          event.preventDefault();
          onPrev();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    // Readiness marker for J/K: set in this passive effect, right after the
    // listener exists (data-peek-ready is set earlier, in a layout effect, and
    // does not mean the keys are live). A re-run of this effect removes and sets
    // it in the same flush, so it never reads as missing while the listener is.
    const markedRoot = getRoot();
    markedRoot?.setAttribute('data-peek-keys-ready', 'true');
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      markedRoot?.removeAttribute('data-peek-keys-ready');
    };
  }, [close, getRoot, index, onNext, onPrev, total, positionHidden]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab' || event.shiftKey) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !active.matches('[data-facts-title]')) {
      return;
    }
    const firstNav = event.currentTarget.querySelector<HTMLElement>(
      '[data-peek-bar] button:not([disabled])',
    );
    if (!firstNav) return;
    event.preventDefault();
    firstNav.focus();
  };

  return (
    <Surface
      as="aside"
      tone="raised"
      id={rootId}
      data-peek=""
      aria-label="Role details"
      className={[ROOT_CLASSES, className].filter(Boolean).join(' ')}
      onKeyDown={handleKeyDown}
    >
      {unavailable !== undefined ? (
        <>
          <div data-peek-head="">
            <PeekBar
              index={index}
              total={total}
              onPrev={onPrev}
              onNext={onNext}
              onClose={close}
              announceOnMount={announcePositionOnMount}
              positionHidden={positionHidden}
            />
          </div>
          <EmptyState
            kind="section"
            as="h2"
            icon="rotate-cw"
            title={
              <span
                data-peek-focus=""
                tabIndex={-1}
                className="jb:outline-none"
              >
                {UNAVAILABLE_TITLE}
              </span>
            }
            description={unavailable.description}
          />
        </>
      ) : (
        <FactsBody
          job={job as JobFacts}
          headingLevel="h2"
          inPeek
          reportState={reportState}
          onReportClosed={onReportClosed}
          headSlot={
            <PeekBar
              index={index}
              total={total}
              onPrev={onPrev}
              onNext={onNext}
              onClose={close}
              announceOnMount={announcePositionOnMount}
              positionHidden={positionHidden}
            />
          }
        />
      )}
    </Surface>
  );
}
