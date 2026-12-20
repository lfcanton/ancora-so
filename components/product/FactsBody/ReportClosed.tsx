'use client';

import { useEffect, useRef } from 'react';
import { FOCUS_VISIBLE_RING } from '../../primitives/focusRing';
import { NOTE_CLASSES } from './format';
import type { ReportState } from './types';

export const REPORT_CLOSED_UNAVAILABLE_NOTE =
  "Reporting a closed job is coming soon. We haven't saved anything.";

export const REPORT_CLOSED_COPY: Record<Exclude<ReportState, 'idle'>, string> = {
  sent: "Thanks, we'll check it at the source within a few hours.",
  limited:
    "You've reached today's limit of 10 reports, so this one wasn't sent. We recheck roles at their source regularly.",
  error: "We couldn't send that just now. Please try again in a moment.",
};

const QUIET_LINK_CLASSES = [
  'jb:relative jb:inline jb:cursor-pointer jb:border-0 jb:bg-transparent jb:p-[0px]',
  FOCUS_VISIBLE_RING,
].join(' ');

const STATUS_CLASSES = [
  'jb:relative jb:m-[0px] jb:mt-(--jb-stack-related) jb:rounded-row',
  'jb:text-button-label jb:text-text-secondary',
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
  const statusRef = useRef<HTMLParagraphElement>(null);
  const pressedRef = useRef(false);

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
        ref={statusRef}
        role="status"
        tabIndex={-1}
        data-report-status={state}
        data-report-line=""
        className={[STATUS_CLASSES, className].filter(Boolean).join(' ')}
      >
        {REPORT_CLOSED_COPY[state]}
      </p>
    );
  }

  return (
    <p
      data-report-line=""
      className={[
        'jb:m-[0px] jb:mt-(--jb-stack-related) jb:text-button-label jb:text-text-secondary',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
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
        disabled={onReport === undefined}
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
          {' '}
          <span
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
