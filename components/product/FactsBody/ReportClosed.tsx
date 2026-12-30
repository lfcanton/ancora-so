'use client';

import { useEffect, useId, useRef } from 'react';
import { FOCUS_VISIBLE_RING } from '../../primitives/focusRing';
import { useHydrated } from '../../primitives/useHydrated';
import { NOTE_CLASSES } from './format';
import type { ReportState } from './types';

export const REPORT_CLOSED_COPY: Record<Exclude<ReportState, 'idle'>, string> = {
  sending: 'Sending…',
  sent: "Thanks. We'll recheck this role.",
  limited: "You've reported a lot today. Try again tomorrow.",
  error: "That didn't go through. We haven't saved anything. Try again.",
  unavailable: "Reporting a closed job is coming soon. We haven't saved anything.",
};

export const REPORT_CLOSED_UNAVAILABLE_NOTE = REPORT_CLOSED_COPY.unavailable;

const QUIET_LINK_CLASSES = [
  'jb:relative jb:inline jb:cursor-pointer jb:border-0 jb:bg-transparent jb:p-[0px]',
  FOCUS_VISIBLE_RING,
].join(' ');

const LINE_CLASSES =
  'jb:m-[0px] jb:mt-(--jb-stack-related) jb:text-button-label jb:text-text-secondary';

const STATUS_CLASSES = [
  'jb:relative jb:inline jb:rounded-row',
  FOCUS_VISIBLE_RING,
].join(' ');

export interface ReportClosedProps {
  companyName: string;
  state?: ReportState;
  /** Called once per press; the parent then drives `state` (AC-K14, AC-D4). */
  onReport?: () => void;
  className?: string;
}

/**
 * AC-K14 (J69): the tertiary line under the actions row, with "Report as
 * closed" as a quiet in-sentence text link. After the press the line becomes
 * the status copy and receives focus, once, only when the press came from
 * this control. Rate-limited and error copy come from `state` (AC-D4).
 */
export function ReportClosed({
  companyName,
  state = 'idle',
  onReport,
  className,
}: ReportClosedProps) {
  const statusRef = useRef<HTMLSpanElement>(null);
  const pressedRef = useRef(false);
  // The trigger is in the server HTML before its handler exists: disabled
  // until hydrated, a press is never silently lost.
  const hydrated = useHydrated();
  const noteId = `report-note-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  useEffect(() => {
    if (state !== 'idle' && pressedRef.current) {
      pressedRef.current = false;
      statusRef.current?.focus();
    } else if (state === 'idle') {
      pressedRef.current = false;
    }
  }, [state]);

  if (state !== 'idle') {
    return (
      <p
        data-report-line=""
        className={[LINE_CLASSES, className].filter(Boolean).join(' ')}
      >
        <span
          ref={statusRef}
          role="status"
          tabIndex={-1}
          data-report-status={state}
          className={STATUS_CLASSES}
        >
          {REPORT_CLOSED_COPY[state]}
        </span>
        {state === 'error' && onReport ? (
          <>
            <span aria-hidden="true"> · </span>
            <button
              type="button"
              data-report-trigger=""
              className={QUIET_LINK_CLASSES}
              onClick={() => {
                pressedRef.current = true;
                onReport();
              }}
            >
              Report as closed
            </button>
          </>
        ) : null}
      </p>
    );
  }

  return (
    <p
      data-report-line=""
      className={[LINE_CLASSES, className].filter(Boolean).join(' ')}
    >
      The full description is on {companyName}&apos;s site ·{' '}
      <button
        type="button"
        data-report-trigger=""
        className={[
          QUIET_LINK_CLASSES,
          onReport ? '' : 'jb:cursor-default jb:opacity-56',
        ]
          .filter(Boolean)
          .join(' ')}
        disabled={onReport === undefined || !hydrated}
        aria-describedby={onReport === undefined ? noteId : undefined}
        onClick={() => {
          if (onReport === undefined) return;
          pressedRef.current = true;
          onReport();
        }}
      >
        Report as closed
      </button>
      {onReport === undefined ? (
        <>
          <span aria-hidden="true"> · </span>
          <span
            id={noteId}
            data-report-note=""
            className={['jb:inline', NOTE_CLASSES].join(' ')}
          >
            {REPORT_CLOSED_UNAVAILABLE_NOTE}
          </span>
        </>
      ) : null}
    </p>
  );
}
