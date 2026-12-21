/**
 * Glue hook between the pure SuggestForm and `suggestCompany` (W7). No
 * `next/*` here. The hook never claims success unless the API answered
 * `sent`; `limited` maps to `rate-limited`, everything else (including
 * `unavailable`, network failure and ignored) maps to `error`, while
 * `lastStatus` keeps the exact response status for callers that want to show
 * a more specific honest message.
 */
import { useCallback, useRef, useState } from 'react';
import {
  suggestCompany,
  type RequestStatus,
  type SuggestCompanyInput,
} from './client';

export type SuggestUiStatus =
  | 'idle'
  | 'sending'
  | 'success'
  | 'rate-limited'
  | 'error';

export interface UseSuggestValues {
  url: string;
  note: string;
  honeypot: string;
}

export interface UseSuggestOptions {
  /** Injection seam for tests and the Companies page (W8). */
  send?: (input: SuggestCompanyInput) => Promise<RequestStatus>;
}

export interface UseSuggestResult {
  status: SuggestUiStatus;
  /** Exact response status of the last completed call (null before one). */
  lastStatus: RequestStatus | null;
  onSubmit: (values: UseSuggestValues) => void;
  reset: () => void;
}

export function useSuggest(options: UseSuggestOptions = {}): UseSuggestResult {
  const send = options.send ?? suggestCompany;
  const [state, setState] = useState<{
    status: SuggestUiStatus;
    lastStatus: RequestStatus | null;
  }>({ status: 'idle', lastStatus: null });
  const generationRef = useRef(0);
  const runningRef = useRef(false);

  const onSubmit = useCallback((values: UseSuggestValues) => {
    if (runningRef.current) return;
    runningRef.current = true;
    const generation = generationRef.current;
    setState((previous) => ({
      status: 'sending',
      lastStatus: previous.lastStatus,
    }));
    void send(values)
      .then((result) => {
        if (generationRef.current !== generation) return;
        runningRef.current = false;
        const status: SuggestUiStatus =
          result === 'sent'
            ? 'success'
            : result === 'limited'
              ? 'rate-limited'
              : 'error';
        setState({ status, lastStatus: result });
      })
      .catch(() => {
        if (generationRef.current !== generation) return;
        runningRef.current = false;
        setState({ status: 'error', lastStatus: 'error' });
      });
  }, [send]);

  const reset = useCallback(() => {
    generationRef.current += 1;
    runningRef.current = false;
    setState({ status: 'idle', lastStatus: null });
  }, []);

  return {
    status: state.status,
    lastStatus: state.lastStatus,
    onSubmit,
    reset,
  };
}
