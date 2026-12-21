'use client';

import { useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import type { JobFacts } from '@/components/product/FactsBody';
import { Peek, type PeekUnavailable } from '@/components/product/Peek';
import {
  ageMinutesSince,
  unavailableLastCheckedLine,
} from '@/lib/job-page/format';
import { useReportClosed } from '@/lib/requests/useReportClosed';
import { usePeekBridge } from '../../../peekBridge';
import { useAnchoredNow } from '../../../jobs/[idslug]/useAnchoredNow';

export interface PeekRouteUnavailable {
  timestamp: string | null;
  /** Transient getJob error: no check time line at all (W4b-10). */
  noTime?: boolean;
}

export interface PeekRouteClientProps {
  jobId: string;
  job?: JobFacts;
  unavailable?: PeekRouteUnavailable;
  /** Request time (ISO) used for the client-anchored clock. */
  serverNow: string;
  /** Last healthy check for an open/closed member receipt (ISO). */
  verifiedAt?: string;
}

/**
 * Client shell for the intercepted `/jobs/{id}-{slug}` peek route (R11).
 * It reads the current filtered list from the Roles page context so the
 * position ("Role n of N") and J/K stay on that list, while the URL and the
 * intercepted server slot keep the job facts in step with the route.
 */
export function PeekRouteClient({
  jobId,
  job,
  unavailable,
  serverNow,
  verifiedAt,
}: PeekRouteClientProps) {
  const router = useRouter();
  const list = usePeekBridge();
  const fallbackFocusRef = useRef<HTMLElement | null>(null);
  const anchoredNowMs = useAnchoredNow(serverNow);
  const { reportState, onReportClosed } = useReportClosed(jobId);

  const displayJob = useMemo<JobFacts | null>(() => {
    if (!job) return null;
    const age =
      verifiedAt && Number.isFinite(anchoredNowMs)
        ? ageMinutesSince(verifiedAt, anchoredNowMs)
        : null;
    return {
      ...job,
      receipt: {
        ...job.receipt,
        checkedAgeMinutes: age,
      },
    };
  }, [job, verifiedAt, anchoredNowMs]);

  const unavailableCopy = useMemo<PeekUnavailable | undefined>(() => {
    if (!unavailable) return undefined;
    if (unavailable.noTime) return {};
    return {
      description: unavailableLastCheckedLine(
        unavailable.timestamp,
        Number.isFinite(anchoredNowMs) ? anchoredNowMs : undefined,
      ),
    };
  }, [unavailable, anchoredNowMs]);

  const rows = list?.rows ?? [];
  const total = list && list.total > 0 ? list.total : Math.max(rows.length, 1);
  const foundIndex = rows.findIndex((row) => row.id === jobId);
  const inList = foundIndex >= 0;
  const index = inList ? foundIndex : 0;
  const previousRow = inList && index > 0 ? rows[index - 1] : undefined;
  const nextRow =
    inList && index < rows.length - 1 ? rows[index + 1] : undefined;

  const onPrev = () => {
    if (previousRow && list) list.replace(previousRow.href);
  };
  const onNext = () => {
    if (nextRow && list) list.replace(nextRow.href);
  };
  const onClose = () => {
    if (list) list.close();
    else router.replace('/', { scroll: false });
  };

  const shared = {
    index,
    total,
    onPrev,
    onNext,
    onClose,
    returnFocusRef: list?.returnFocusRef ?? fallbackFocusRef,
    announcePositionOnMount: true,
    positionHidden: !inList,
  };
  if (displayJob) {
    return (
      <Peek
        job={displayJob}
        {...shared}
        reportState={reportState}
        onReportClosed={onReportClosed}
      />
    );
  }
  return (
    <Peek
      unavailable={unavailableCopy ?? { description: '' }}
      {...shared}
    />
  );
}

export default PeekRouteClient;
