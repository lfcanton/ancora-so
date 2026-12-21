/**
 * Shared wiring for "Report as closed" on the job facts page and the Peek
 * (W7, AC-D4). No `next/*` here.
 *
 * State machine: idle -> sending -> sent | limited | unavailable | error.
 * `sent` is shown only when the API answered `sent`; `ignored` (closed or
 * unknown id, or a bot), a network failure, a timeout or any unreadable
 * response all map to `error`, never to `sent`.
 *
 * State is scoped to the current job visit and call: when the job changes the
 * previous job's result and pending marker are cleared, and a late answer for
 * a call this hook no longer follows cannot touch the current job (W7-1).
 */
import { useCallback, useRef, useState } from 'react';
import { reportClosed } from './client';

export type ReportUiState =
  | 'idle'
  | 'sending'
  | 'sent'
  | 'limited'
  | 'error'
  | 'unavailable';

export interface UseReportClosedResult {
  reportState: ReportUiState;
  onReportClosed: () => void;
}

interface ReportStateRecord {
  jobId: string;
  visit: number;
  call: number;
  state: ReportUiState;
}

function stateForResponse(
  response: Awaited<ReturnType<typeof reportClosed>>,
): ReportUiState {
  if (response === 'sent') return 'sent';
  if (response === 'limited') return 'limited';
  if (response === 'unavailable') return 'unavailable';
  return 'error';
}

export function useReportClosed(jobId: string): UseReportClosedResult {
  const [result, setResult] = useState<ReportStateRecord>({
    jobId,
    visit: 0,
    call: 0,
    state: 'idle',
  });
  const callRef = useRef(0);
  const inFlightRef = useRef('');

  // React's adjusting-state-on-prop-change pattern: a job change restarts the
  // visit as idle before paint, so returning to a previous job never revives
  // its stored "Sending…" marker.
  if (result.jobId !== jobId) {
    setResult({
      jobId,
      visit: result.visit + 1,
      call: 0,
      state: 'idle',
    });
  }

  const onReportClosed = useCallback(() => {
    if (result.jobId !== jobId || result.state === 'sending') return;
    const key = `${jobId}:${result.visit}:${result.call}`;
    if (inFlightRef.current === key) return;
    inFlightRef.current = key;
    const call = (callRef.current += 1);
    const { visit } = result;
    setResult({ jobId, visit, call, state: 'sending' });
    void reportClosed(jobId)
      .then((response) => {
        setResult((current) =>
          current.jobId === jobId &&
          current.visit === visit &&
          current.call === call
            ? { ...current, state: stateForResponse(response) }
            : current,
        );
        if (inFlightRef.current === key) inFlightRef.current = '';
      })
      .catch(() => {
        setResult((current) =>
          current.jobId === jobId &&
          current.visit === visit &&
          current.call === call
            ? { ...current, state: 'error' }
            : current,
        );
        if (inFlightRef.current === key) inFlightRef.current = '';
      });
  }, [jobId, result]);

  const reportState: ReportUiState =
    result.jobId === jobId ? result.state : 'idle';
  return { reportState, onReportClosed };
}
