'use client';

import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CompositionEvent as ReactCompositionEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import { Field } from '../../primitives/Field';
import { Icon } from '../../primitives/Icon/Icon';
import { Line } from '../../primitives/Line';
import {
  parse,
  type AddedProperty,
  type AddedTerm,
  type AskContext,
  type ParseResult,
} from '../../../lib/ask';
import {
  MULTI_FILTER_KEYS,
  type FilterState,
  type FilterStatus,
} from '../../../lib/filters';

export const ASK_INPUT_LABEL =
  'Describe the role you want, or search title and company';
export const ASK_DESKTOP_PLACEHOLDER =
  'Search or describe a role, like “senior UX, remote from Spain”…';
export const ASK_PHONE_PLACEHOLDER = 'Search or describe a role…';
export const ASK_PAUSE_MS = 1000;
export const ASK_ANNOUNCE_INTERVAL_MS = 500;
/** How long an emitted query is treated as a possible late parent echo (10bR-1). */
const ASK_ECHO_WINDOW_MS = 1500;

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Mirrors the parser's STOP set (lib/ask does not export it); used only by the loop's region fix. */
const STOP = new Set([
  'with',
  'in',
  'from',
  'and',
  'or',
  'for',
  'a',
  'an',
  'the',
  'roles',
  'role',
  'jobs',
  'job',
  'design',
  'designer',
  'designers',
  'position',
  'positions',
  'based',
  'at',
  'of',
  'posted',
  ',',
]);

const PLACE_CUES = new Set(['in', 'from', 'based', 'at']);

/**
 * Live-loop option (backlog 61 and 68): an open word that just became a full
 * term waits one more key before resolving when it could still be continued
 * by another letter ("icon" never selects IC, "seniors" never selects Senior).
 * Two-letter terms always wait for a delimiter or the 1 s pause / Enter / blur.
 * The ordinary word-like term families below use the same one-key wait so
 * their plurals ("service designers", "managers") stay free text; place terms
 * such as "remote from spain" still resolve as soon as they are complete.
 */
const HOLD_ONE_KEY_PROPERTIES: ReadonlySet<AddedProperty> = new Set([
  'roles',
  'levels',
  'modes',
  'types',
  'industries',
  'region',
  'posted',
  'salaryOnly',
]);

const TOKEN_PATTERN_SOURCE = '[,;.!?:()]+|[^\\s,;.!?:()]+';

function normalizeSimple(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function sameFilterState(a: FilterState, b: FilterState): boolean {
  if (
    a.region !== b.region ||
    a.posted !== b.posted ||
    a.salaryOnly !== b.salaryOnly
  ) {
    return false;
  }
  return MULTI_FILTER_KEYS.every((key) => {
    if (a[key].length !== b[key].length) return false;
    for (let index = 0; index < a[key].length; index += 1) {
      if (a[key][index] !== b[key][index]) return false;
    }
    return true;
  });
}

function addedKey(term: AddedTerm): string {
  return `${term.property}\u0000${term.value}`;
}

interface TextToken {
  readonly raw: string;
  readonly norm: string;
  readonly start: number;
  readonly end: number;
}

function tokensWithSpans(text: string): TextToken[] {
  const tokens: TextToken[] = [];
  const pattern = new RegExp(TOKEN_PATTERN_SOURCE, 'g');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const raw = match[0];
    const punctuation = /^[,;.!?:()]+$/.test(raw);
    const norm = punctuation ? ',' : normalizeSimple(raw);
    if (!norm) continue;
    tokens.push({
      raw,
      norm,
      start: match.index,
      end: match.index + raw.length,
    });
  }
  return tokens;
}

function lastTokenNorm(text: string): string | null {
  const tokens = tokensWithSpans(text);
  return tokens.length > 0 ? tokens[tokens.length - 1].norm : null;
}

/**
 * Maps a caret position in the raw typed text into the parser's draft after
 * tokens were removed. Surviving tokens are aligned in order by raw or
 * accent/case-normalised text; a caret after removed trailing text ends at the
 * end of the draft, and a caret before a surviving token stays before it.
 */
function mapCaret(raw: string, draft: string, position: number): number {
  if (raw === draft) {
    return Math.max(0, Math.min(position, draft.length));
  }
  const rawTokens = tokensWithSpans(raw);
  const draftTokens = tokensWithSpans(draft);
  const aligned: Array<TextToken | null> = rawTokens.map(() => null);
  let rawCursor = 0;
  for (const draftToken of draftTokens) {
    let found = -1;
    for (let index = rawCursor; index < rawTokens.length; index += 1) {
      if (rawTokens[index].raw === draftToken.raw) {
        found = index;
        break;
      }
    }
    if (found < 0) {
      const normalizedDraft = normalizeSimple(draftToken.raw);
      for (let index = rawCursor; index < rawTokens.length; index += 1) {
        if (rawTokens[index].norm === normalizedDraft) {
          found = index;
          break;
        }
      }
    }
    if (found >= 0) {
      aligned[found] = draftToken;
      rawCursor = found + 1;
    }
  }

  let previousDraftEnd = 0;
  for (let index = 0; index < rawTokens.length; index += 1) {
    const rawToken = rawTokens[index];
    const draftToken = aligned[index];
    if (draftToken) {
      if (position <= rawToken.start) return draftToken.start;
      if (position <= rawToken.end) {
        return draftToken.start + (position - rawToken.start);
      }
      previousDraftEnd = draftToken.end;
    } else if (position <= rawToken.end) {
      return previousDraftEnd;
    }
  }
  return draft.length;
}

function rawNamesRegionPhrase(
  raw: string,
  region: FilterState['region'],
): boolean {
  if (region === 'all') return false;
  const words = normalizeSimple(raw).match(/[a-z0-9]+/g) ?? [];
  const phrase = normalizeSimple(region).match(/[a-z0-9]+/g) ?? [];
  if (phrase.length === 0 || phrase.length > words.length) return false;
  for (let index = 0; index + phrase.length <= words.length; index += 1) {
    if (phrase.every((word, offset) => words[index + offset] === word)) {
      return true;
    }
  }
  return false;
}

function lastOpenToken(input: string): { raw: string; start: number } | null {
  const match = /([^\s,;.!?:()]+)$/.exec(input);
  if (!match) return null;
  return { raw: match[1], start: match.index };
}

function holdTail(base: ParseResult, tailRaw: string): ParseResult {
  if (base.pending !== '') {
    const separator = /\s$/.test(base.pending) ? '' : ' ';
    const pending = `${base.pending}${separator}${tailRaw}`;
    const draftBase = /\s$/.test(base.draft)
      ? base.draft
      : `${base.draft}${separator}`;
    return {
      ...base,
      rest: base.rest,
      pending,
      draft: `${draftBase}${tailRaw}`,
    };
  }
  const rest = base.rest.replace(/\s$/, '');
  const pending = tailRaw;
  const draft = rest ? `${rest} ${tailRaw}` : tailRaw;
  return { ...base, rest, pending, draft };
}

/**
 * The AskField live loop wraps the pure parser with two documented options:
 * - an open word that is a complete term (or a ≤2-letter term) waits one key
 *   for a delimiter or the pause/final call before resolving (backlog 61/68);
 * - the region-named history is kept by the caller for the stop-word fix
 *   (backlog 66 / 9T-2).
 */
function parseLoop(
  input: string,
  options: { final: boolean; context: AskContext; state: FilterState },
): { result: ParseResult; held: boolean } {
  const full = parse(input, options);
  if (options.final) return { result: full, held: false };
  const tail = lastOpenToken(input);
  if (!tail) return { result: full, held: false };

  const prefix = input.slice(0, tail.start);
  const base = parse(prefix, options);
  const tailNorm = normalizeSimple(tail.raw);
  if (lastTokenNorm(full.draft) === tailNorm) {
    return { result: full, held: false };
  }

  const baseKeys = new Set(base.added.map(addedKey));
  const newAdded = full.added.filter((term) => !baseKeys.has(addedKey(term)));
  const shortTerm = tailNorm.length <= 2;
  const holdProperty = newAdded.some((term) =>
    HOLD_ONE_KEY_PROPERTIES.has(term.property),
  );
  const singlePlaceTerm =
    base.pending === '' &&
    newAdded.some(
      (term) =>
        term.property === 'countries' || term.property === 'cities',
    );
  const duplicateOrNetHidden = newAdded.length === 0;
  if (
    !shortTerm &&
    !holdProperty &&
    !singlePlaceTerm &&
    !duplicateOrNetHidden
  ) {
    return { result: full, held: false };
  }
  return { result: holdTail(base, tail.raw), held: true };
}

/**
 * Backlog 66 / 9T-2: the parser's stop-word drop needs a term recognised in
 * the same parse, and `stateHasTerm` ignores `region`. Once the typed phrase
 * names the current region, drop stop words here as the parser would.
 */
function applyRegionStopWords(
  result: ParseResult,
  final: boolean,
  regionNamed: boolean,
): ParseResult {
  if (!regionNamed || result.rest === '') return result;
  const tokens = tokensWithSpans(result.rest);
  if (tokens.length === 0) return result;
  const trailing = /\s$/.test(result.rest);
  const kept = tokens.filter((token, index) => {
    if (token.norm === ',') return false;
    if (!STOP.has(token.norm)) return true;
    if (!final && result.pending === '' && index === tokens.length - 1) {
      return true;
    }
    if (!final && PLACE_CUES.has(token.norm)) {
      const next = tokens[index + 1];
      if (
        next &&
        index + 1 === tokens.length - 1 &&
        next.norm !== ',' &&
        next.norm.length >= 1 &&
        next.norm.length <= 2
      ) {
        return true;
      }
    }
    return false;
  });
  const restValue = kept.map((token) => token.raw).join(' ');
  const rest = trailing && restValue ? `${restValue} ` : restValue;
  const pending = result.pending;
  const draft =
    rest && pending
      ? /\s$/.test(rest)
        ? `${rest}${pending}`
        : `${rest} ${pending}`
      : `${rest}${pending}`;
  if (rest === result.rest && draft === result.draft) return result;
  return { ...result, rest, draft };
}

/**
 * AskField composes the search Field, the live hint Line and one persistent
 * polite live region. Removing a chip or dropping a stop word can glue the
 * neighbouring words in the field text together; that matches the prototype
 * (documented, not a bug). `draft` keeps one trailing typed space on purpose.
 */
export interface AskFieldProps {
  filters: FilterState;
  onFiltersChange: (next: FilterState) => void;
  /** Free-text query only (the parser's `rest`), never the pending tail. */
  query: string;
  onQueryChange: (query: string) => void;
  /**
   * Explicit commit of the free-text query: once on Enter, on blur when the
   * text changed since the last commit, and when a parser chip is accepted.
   * Never called during IME composition or twice for one gesture.
   */
  onCommit?: (query: string) => void;
  context: AskContext;
  status?: FilterStatus;
  /** Live pause before `parse(..., { final: true })`; 1 s by default. */
  pauseMs?: number;
  /** Optional ref to the inner search input, so a sibling (for example FilterChips) can focus it. */
  inputRef?: RefObject<HTMLInputElement | null>;
  className?: string;
  /** Injectable monotonic clock in ms for tests; defaults to `performance.now()`. */
  clock?: () => number;
}

export function AskField({
  filters,
  onFiltersChange,
  query,
  onQueryChange,
  onCommit,
  context,
  status = 'ready',
  pauseMs = ASK_PAUSE_MS,
  inputRef,
  className,
  clock = nowMs,
}: AskFieldProps) {
  const generatedId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const hintId = `ask-hint-${generatedId}`;
  const rootRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef(clock);

  useLayoutEffect(() => {
    clockRef.current = clock;
  }, [clock]);

  const [draft, setDraft] = useState(query);
  const [pending, setPending] = useState('');
  const [lastAdded, setLastAdded] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState('');

  const draftRef = useRef(query);
  const composingRef = useRef(false);
  const announcementRef = useRef('');
  const announceFrameRef = useRef<number | null>(null);
  const filtersRef = useRef(filters);
  const lastSelfFiltersRef = useRef(filters);
  const lastEmittedQueryRef = useRef(query);
  const lastCommittedQueryRef = useRef(query);
  const onCommitRef = useRef(onCommit);
  useLayoutEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);
  const emittedQueriesRef = useRef<Array<{ value: string; at: number }>>([
    { value: query, at: clock() },
  ]);
  const regionNamedRef = useRef(false);
  const desiredSelectionRef = useRef<{ start: number; end: number } | null>(
    null,
  );
  const pauseTimerRef = useRef<number | null>(null);
  const announceTimerRef = useRef<number | null>(null);
  const announcePendingRef = useRef<string[]>([]);
  const lastAnnounceTimeRef = useRef(0);
  const finalizeRef = useRef<(trimTrailing: boolean) => void>(() => {});

  const clearPauseTimer = () => {
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
  };

  const pruneEmittedQueries = (
    now: number,
  ): Array<{ value: string; at: number }> => {
    const recent = emittedQueriesRef.current.filter(
      (entry) => now - entry.at <= ASK_ECHO_WINDOW_MS,
    );
    emittedQueriesRef.current = recent;
    return recent;
  };

  const recordEmittedQuery = (value: string) => {
    lastEmittedQueryRef.current = value;
    const now = clockRef.current();
    const emitted = pruneEmittedQueries(now);
    if (emitted[emitted.length - 1]?.value !== value) {
      emitted.push({ value, at: now });
      // A short list is enough to recognise a late echo (row 10b-8).
      if (emitted.length > 24) emitted.splice(0, emitted.length - 24);
    }
  };

  const clearAnnounceQueue = () => {
    if (announceTimerRef.current !== null) {
      window.clearTimeout(announceTimerRef.current);
      announceTimerRef.current = null;
    }
    announcePendingRef.current = [];
  };

  /**
   * 10a-2: a repeat of the same text must still be a DOM change so a screen
   * reader announces it again. When the text matches the current region, clear
   * it first and set it on the next task/frame. Kept to one region and inside
   * the 500 ms throttle (the caller sets lastAnnounceTimeRef once per flush).
   */
  const showAnnouncement = (text: string) => {
    if (announceFrameRef.current !== null) {
      window.clearTimeout(announceFrameRef.current);
      announceFrameRef.current = null;
    }
    if (announcementRef.current === text) {
      announcementRef.current = '';
      // Commit the empty text before scheduling the repeat so React cannot
      // batch the clear and the same text into a no-op DOM update.
      flushSync(() => setAnnouncement(''));
      announceFrameRef.current = window.setTimeout(() => {
        announceFrameRef.current = null;
        announcementRef.current = text;
        setAnnouncement(text);
      }, 0);
      return;
    }
    announcementRef.current = text;
    setAnnouncement(text);
  };

  const flushAnnouncements = () => {
    const labels = announcePendingRef.current.splice(0);
    if (labels.length === 0) return;
    lastAnnounceTimeRef.current = Date.now();
    showAnnouncement(`Added ${labels.join(' · ')}`);
  };

  const enqueueAnnouncements = (labels: string[]) => {
    const now = Date.now();
    const elapsed = now - lastAnnounceTimeRef.current;
    announcePendingRef.current.push(...labels);
    if (lastAnnounceTimeRef.current === 0 || elapsed >= ASK_ANNOUNCE_INTERVAL_MS) {
      if (announceTimerRef.current !== null) {
        window.clearTimeout(announceTimerRef.current);
        announceTimerRef.current = null;
      }
      flushAnnouncements();
      return;
    }
    if (announceTimerRef.current === null) {
      const wait = ASK_ANNOUNCE_INTERVAL_MS - elapsed;
      announceTimerRef.current = window.setTimeout(() => {
        announceTimerRef.current = null;
        flushAnnouncements();
      }, wait);
    }
  };

  useLayoutEffect(() => {
    filtersRef.current = filters;
    if (!sameFilterState(filters, lastSelfFiltersRef.current)) {
      lastSelfFiltersRef.current = filters;
      setLastAdded([]);
      regionNamedRef.current = false;
    } else {
      lastSelfFiltersRef.current = filters;
    }
  }, [filters]);

  useEffect(() => {
    const now = clockRef.current();
    const emitted = pruneEmittedQueries(now);
    const lastEmitted = lastEmittedQueryRef.current;
    if (query === lastEmitted) return;
    // 10aR-3 / row 10b: a consumer may normalise the emitted free-text query by
    // trimming the one trailing typed space (StickyBar does). Treat that
    // trimmed echo as the same value so the local draft keeps its space.
    if (
      /\s$/.test(lastEmitted) &&
      query === lastEmitted.replace(/\s+$/, '')
    ) {
      return;
    }
    // Row 10b-8 / 10bR-1: a delayed parent echo can land after newer typing,
    // but only recent emissions count as echoes. While the input has focus,
    // ignore a value the field emitted within the echo window (including
    // trimmed echoes); a novel value, or an older emitted value, is a genuine
    // external change and wins. An unfocused field adopts any external change.
    const input = rootRef.current?.querySelector('input');
    const focused = Boolean(input && document.activeElement === input);
    if (
      focused &&
      emitted.some(
        (entry) =>
          query === entry.value ||
          (/\s$/.test(entry.value) &&
            query === entry.value.replace(/\s+$/, '')),
      )
    ) {
      return;
    }
    lastEmittedQueryRef.current = query;
    lastCommittedQueryRef.current = query;
    emittedQueriesRef.current = [{ value: query, at: now }];
    clearPauseTimer();
    clearAnnounceQueue();
    draftRef.current = query;
    setDraft(query);
    setPending('');
    regionNamedRef.current = false;
    setLastAdded([]);
    desiredSelectionRef.current = null;
  }, [query]);

  useLayoutEffect(() => {
    if (!inputRef) return undefined;
    const input = rootRef.current?.querySelector<HTMLInputElement>('input');
    inputRef.current = input ?? null;
    return () => {
      if (inputRef.current === input) inputRef.current = null;
    };
  }, [inputRef]);

  useEffect(() => {
    return () => {
      if (pauseTimerRef.current !== null) {
        window.clearTimeout(pauseTimerRef.current);
      }
      if (announceTimerRef.current !== null) {
        window.clearTimeout(announceTimerRef.current);
      }
      if (announceFrameRef.current !== null) {
        window.clearTimeout(announceFrameRef.current);
      }
    };
  }, []);

  useLayoutEffect(() => {
    const input = rootRef.current?.querySelector('input');
    const selection = desiredSelectionRef.current;
    if (!input || !selection) return;
    if (document.activeElement !== input) {
      desiredSelectionRef.current = null;
      return;
    }
    const max = input.value.length;
    const start = Math.max(0, Math.min(selection.start, max));
    const end = Math.max(start, Math.min(selection.end, max));
    input.setSelectionRange(start, end);
    desiredSelectionRef.current = null;
  }, [draft]);

  const emitCommit = (text: string) => {
    lastCommittedQueryRef.current = text;
    onCommitRef.current?.(text);
  };

  const commitResult = (
    result: ParseResult,
    before: FilterState,
    nextSelection: { start: number; end: number } | null,
    notifyChip = true,
  ) => {
    const changed = !sameFilterState(before, result.state);
    filtersRef.current = result.state;
    if (changed) {
      lastSelfFiltersRef.current = result.state;
      onFiltersChange(result.state);
    }
    recordEmittedQuery(result.rest);
    onQueryChange(result.rest);
    if (notifyChip && result.added.length > 0) {
      emitCommit(result.rest);
    }
    draftRef.current = result.draft;
    setDraft(result.draft);
    setPending(result.pending);
    if (result.added.length > 0) {
      const labels = result.added.map((term) => term.label);
      setLastAdded(labels);
      enqueueAnnouncements(labels);
    }
    desiredSelectionRef.current = nextSelection;
  };

  const finalize = (
    trimTrailing: boolean,
    commitGesture: 'none' | 'enter' | 'blur' = 'none',
  ) => {
    clearPauseTimer();
    if (composingRef.current) return;
    const finishCommit = (chipAccepted: boolean) => {
      const committedText = lastEmittedQueryRef.current;
      if (commitGesture === 'enter') {
        emitCommit(committedText);
      } else if (commitGesture === 'blur') {
        if (
          chipAccepted ||
          committedText !== lastCommittedQueryRef.current
        ) {
          emitCommit(committedText);
        }
      } else if (chipAccepted) {
        emitCommit(committedText);
      }
    };
    const raw = draftRef.current;
    if (raw === '') {
      regionNamedRef.current = false;
      desiredSelectionRef.current = null;
      finishCommit(false);
      return;
    }
    const trailingSpace = /\s$/.test(raw);
    if (!trimTrailing && trailingSpace) {
      const lastNorm = lastTokenNorm(raw);
      if (
        lastNorm !== null &&
        (PLACE_CUES.has(lastNorm) || lastNorm === 'with')
      ) {
        // A dangling place/with cue ("remote from ", "figma in ") is part of
        // an unfinished phrase. Leave the live draft and caret untouched so
        // the next typed word still completes it.
        finishCommit(false);
        return;
      }
    }
    const input = rootRef.current?.querySelector('input');
    const active = Boolean(input && document.activeElement === input);
    const selectionStart = active ? (input?.selectionStart ?? raw.length) : null;
    const selectionEnd = active ? (input?.selectionEnd ?? raw.length) : null;

    const before = filtersRef.current;
    const parsed = parse(raw, { final: true, context, state: before });
    const named =
      regionNamedRef.current ||
      rawNamesRegionPhrase(raw, parsed.state.region);
    let result = applyRegionStopWords(parsed, true, named);
    if (!trimTrailing && trailingSpace && result.rest !== '') {
      // 10a-1: the pause may resolve pending terms, but it must keep the one
      // trailing typed space that the live draft keeps, so the next word does
      // not glue on ("figma " + "design" stays "figma design").
      const rest = `${result.rest} `;
      result = {
        ...result,
        rest,
        draft: result.pending === '' ? rest : `${rest}${result.pending}`,
      };
    }
    regionNamedRef.current = false;
    const nextSelection =
      selectionStart !== null && selectionEnd !== null
        ? {
            start: mapCaret(raw, result.draft, selectionStart),
            end: mapCaret(raw, result.draft, selectionEnd),
          }
        : null;
    const chipAccepted = result.added.length > 0;
    commitResult(result, before, nextSelection, false);
    finishCommit(chipAccepted);
  };

  useLayoutEffect(() => {
    finalizeRef.current = finalize;
  });

  const schedulePause = () => {
    clearPauseTimer();
    if (pauseMs <= 0) return;
    pauseTimerRef.current = window.setTimeout(() => {
      pauseTimerRef.current = null;
      finalizeRef.current(false);
    }, pauseMs);
  };

  const handleValueChange = (value: string) => {
    if (composingRef.current) {
      // 10a-3: never parse or rewrite the value during IME composition. Keep
      // the controlled draft equal to the browser's composition text; the
      // loop runs once on compositionend.
      clearPauseTimer();
      draftRef.current = value;
      desiredSelectionRef.current = null;
      setDraft(value);
      return;
    }
    if (value === '') {
      clearPauseTimer();
      draftRef.current = '';
      setDraft('');
      setPending('');
      regionNamedRef.current = false;
      desiredSelectionRef.current = null;
      if (lastEmittedQueryRef.current !== '') {
        recordEmittedQuery('');
        onQueryChange('');
      }
      return;
    }

    const input = rootRef.current?.querySelector('input');
    const raw = value;
    const selectionStart = input?.selectionStart ?? raw.length;
    const selectionEnd = input?.selectionEnd ?? raw.length;
    const before = filtersRef.current;
    const step = parseLoop(raw, { final: false, context, state: before });
    if (
      !step.held &&
      rawNamesRegionPhrase(raw, step.result.state.region)
    ) {
      regionNamedRef.current = true;
    }
    const result = applyRegionStopWords(
      step.result,
      false,
      regionNamedRef.current,
    );
    const nextSelection = {
      start: mapCaret(raw, result.draft, selectionStart),
      end: mapCaret(raw, result.draft, selectionEnd),
    };
    clearPauseTimer();
    commitResult(result, before, nextSelection);
    schedulePause();
  };

  const handleCompositionStart = () => {
    composingRef.current = true;
    clearPauseTimer();
  };

  const handleCompositionEnd = (
    event: ReactCompositionEvent<HTMLInputElement>,
  ) => {
    composingRef.current = false;
    handleValueChange(event.currentTarget.value);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (event.nativeEvent.isComposing || composingRef.current) return;
    finalize(true, 'enter');
  };

  const handleBlur = () => {
    finalize(true, 'blur');
  };

  const handleClear = () => {
    clearPauseTimer();
    draftRef.current = '';
    lastCommittedQueryRef.current = '';
    setDraft('');
    setPending('');
    regionNamedRef.current = false;
    desiredSelectionRef.current = null;
    if (lastEmittedQueryRef.current !== '') {
      recordEmittedQuery('');
      onQueryChange('');
    }
  };

  const restTrim = query.trim();
  const hasPending = pending.trim().length > 0;
  let hintContent: ReactNode = null;
  if (lastAdded.length > 0) {
    const showSearch = restTrim.length > 0 && !hasPending;
    hintContent = (
      <>
        Added{' '}
        {lastAdded.map((label, index) => (
          <Fragment key={`${label}-${index}`}>
            {index > 0 ? ' · ' : null}
            <strong className="jb:font-medium jb:text-text-primary">
              {label}
            </strong>
          </Fragment>
        ))}
        {showSearch
          ? ` · searching titles and companies for “${restTrim}”`
          : null}
      </>
    );
  } else if (!hasPending && restTrim.length > 0) {
    hintContent = `Searching titles and companies for “${restTrim}”.`;
  }

  const hasHint = hintContent !== null;
  const placeholderClasses =
    'jb:pointer-events-none jb:absolute jb:inset-[0px] jb:flex jb:items-center jb:gap-(--jb-inline-icon) jb:px-16 jb:text-ui jb:text-text-placeholder jb:select-none';
  const renderPlaceholder = (kind: 'desktop' | 'phone', text: string) => (
    <span
      aria-hidden="true"
      data-ask-placeholder={kind}
      className={`${placeholderClasses} ${
        kind === 'desktop'
          ? 'jb:max-[760px]:hidden'
          : 'jb:hidden jb:max-[760px]:flex'
      }`}
    >
      <span aria-hidden="true" className="jb:block jb:h-16 jb:w-16 jb:shrink-0" />
      <span className="jb:min-w-[0px] jb:flex-1 jb:truncate">{text}</span>
    </span>
  );

  return (
    <div
      ref={rootRef}
      data-ask-field=""
      data-status={status}
      className={[
        'jb:flex jb:w-full jb:min-w-[0px] jb:flex-col jb:gap-(--jb-stack-related)',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="jb:relative jb:w-full">
        <Field
          as="inline"
          type="search"
          size="md"
          name="ask"
          aria-label={ASK_INPUT_LABEL}
          aria-describedby={hasHint ? hintId : undefined}
          aria-busy={status === 'loading' ? true : undefined}
          autoComplete="off"
          spellCheck={false}
          lead={<Icon name="search" size={16} />}
          value={draft}
          onValueChange={handleValueChange}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          onClear={handleClear}
          onCompositionStart={handleCompositionStart}
          onCompositionEnd={handleCompositionEnd}
        />
        {status === 'loading' ? (
          <span
            aria-hidden="true"
            data-ask-busy=""
            className="jb:pointer-events-none jb:absolute jb:inset-x-16 jb:bottom-4 jb:h-2 jb:overflow-hidden jb:rounded-pill jb:bg-fill-selected"
          >
            <span className="jb:block jb:h-full jb:w-1/3 jb:rounded-pill jb:bg-text-tertiary jb:opacity-56 jb:animate-pulse jb:motion-reduce:animate-none" />
          </span>
        ) : null}
        {draft === '' ? (
          <>
            {renderPlaceholder('desktop', ASK_DESKTOP_PLACEHOLDER)}
            {renderPlaceholder('phone', ASK_PHONE_PLACEHOLDER)}
          </>
        ) : null}
      </div>
      {hasHint ? (
        <div data-ask-hint="" className="jb:min-w-[0px]">
          <Line tone="quiet" id={hintId}>
            {hintContent}
          </Line>
        </div>
      ) : null}
      <div
        aria-live="polite"
        aria-atomic="true"
        data-ask-live=""
        className="jb:sr-only"
      >
        {announcement}
      </div>
    </div>
  );
}

export type { AskContext } from '../../../lib/ask';
export type { FilterState, FilterStatus } from '../../../lib/filters';
