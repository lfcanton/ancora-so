'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Button } from '../../primitives/Button';
import { Field } from '../../primitives/Field';
import { Surface } from '../../primitives/Surface';
import { validateCareersUrl } from '../../../lib/requests/careersUrl';
import { SUGGEST_DAILY_LIMIT } from '../../../lib/requests/rateLimit';

export {
  SUGGEST_URL_INVALID,
  SUGGEST_URL_REQUIRED,
  validateCareersUrl,
} from '../../../lib/requests/careersUrl';

export const SUGGEST_FORM_STATUSES = [
  'idle',
  'sending',
  'success',
  'rate-limited',
  'error',
] as const;
export type SuggestFormStatus = (typeof SUGGEST_FORM_STATUSES)[number];

export interface SuggestFormValues {
  url: string;
  note: string;
  honeypot: string;
}

export interface SuggestFormProps {
  /** Parent-driven request status (no network code lives here). */
  status?: SuggestFormStatus;
  /** Called with the careers URL, optional note and honeypot field value. */
  onSubmit: (values: SuggestFormValues) => void;
  onCancel?: () => void;
  onDone?: () => void;
  onClose?: () => void;
  /** Called after "Suggest another" resets the form; the parent returns status to idle. */
  onSuggestAnother?: () => void;
  /** Error copy for the `error` status (W8 passes the honest unavailable line). */
  errorMessage?: ReactNode;
  /** Initial values for catalogue states and tests; the fields stay uncontrolled after mount. */
  initialUrl?: string;
  initialNote?: string;
  initialHoneypot?: string;
  initialUrlError?: string | null;
  /** The CTA button that opened the panel; receives focus when the panel closes. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  id?: string;
  className?: string;
}

export const SUGGEST_THANKS_COPY =
  'Thanks. We keep a salted hash of your IP for 7 days to limit abuse, and your note until we\'ve handled it.';
export const SUGGEST_DISCLOSURE_COPY =
  "We keep the address and your note until we've handled it, and a salted hash of your IP for 7 days to limit abuse. No email, no account.";
export const SUGGEST_NOTE_MAX_LENGTH = 500;
export const SUGGEST_RATE_LIMITED_COPY =
  `You've reached today's limit of ${SUGGEST_DAILY_LIMIT} suggestions. Try again tomorrow.`;
export const SUGGEST_ERROR_COPY =
  "We couldn't send that just now. Please try again in a moment.";
export const SUGGEST_UNAVAILABLE_COPY =
  "Suggestions are coming soon. We haven't saved anything.";

const ROOT_CLASSES = [
  'jb:relative jb:box-border jb:w-full jb:overflow-auto jb:overscroll-contain',
  'jb:pt-(--jb-panel-inset) jb:px-(--jb-page-gutter) jb:pb-32',
  'jb:sticky jb:top-(--jb-header-height)',
  'jb:h-[calc(100vh-var(--jb-header-height)-var(--jb-spacing-16))]',
  'jb:max-[900px]:static jb:max-[900px]:h-dvh',
  'jb:max-[900px]:rounded-[0px] jb:max-[900px]:[box-shadow:none]',
].join(' ');

const TOUCH_HIT_CLASSES =
  "jb:max-[760px]:after:absolute jb:max-[760px]:after:block jb:max-[760px]:after:content-[''] jb:max-[760px]:after:-left-8 jb:max-[760px]:after:-right-8 jb:max-[760px]:after:-top-8 jb:max-[760px]:after:-bottom-8";

const HEADING_CLASSES =
  'jb:m-[0px] jb:mt-(--jb-stack-block) jb:text-page-title jb:font-medium jb:text-text-primary jb:outline-none';

const SUBTITLE_CLASSES =
  'jb:m-[0px] jb:mt-(--jb-stack-related) jb:text-ui jb:text-text-secondary';

const NOTE_CLASSES =
  'jb:m-[0px] jb:mt-(--jb-stack-related) jb:text-xs jb:text-text-tertiary';

const STATUS_CLASSES =
  'jb:m-[0px] jb:text-button-label jb:text-text-destructive';

const ACTIONS_CLASSES = 'jb:flex jb:flex-wrap jb:items-center jb:gap-(--jb-stack-related)';

function focusWhenVisible(target: HTMLElement | null | undefined) {
  if (!target?.isConnected) return;
  target.focus();
  if (document.activeElement !== target) {
    window.setTimeout(() => {
      if (target.isConnected) target.focus();
    }, 0);
  }
}

function SuggestPanelBar({
  onClose,
}: {
  onClose?: () => void;
}) {
  return (
    <div
      data-suggest-bar=""
      className="jb:-mx-(--jb-panel-inset) jb:flex jb:h-(--jb-control-height-large) jb:items-center jb:gap-(--jb-inline-pair) jb:text-button-label jb:text-text-secondary"
    >
      <span className="jb:ml-(--jb-stack-related)">Suggest a company</span>
      <span className="jb:flex-1" aria-hidden="true" />
      {onClose ? (
        <Button
          variant="ghost"
          size="icon"
          icon="x"
          aria-label="Close"
          tooltip="Close (Esc)"
          onClick={onClose}
          className={TOUCH_HIT_CLASSES}
        />
      ) : null}
    </div>
  );
}

/**
 * SuggestForm (AC-K16, AC-C2): the Suggest a company side panel. The careers
 * page URL is required and validated on blur (URL shape, https); the note is
 * optional; the honeypot field is visually hidden, tabindex -1, autocomplete
 * off and not announced. Pure of network code: the parent sends values and
 * drives `status` (idle, sending, success, rate-limited, error). "Suggest
 * another" resets the uncontrolled form fields and returns to idle.
 */
export function SuggestForm({
  status = 'idle',
  onSubmit,
  onCancel,
  onDone,
  onClose,
  onSuggestAnother,
  errorMessage,
  initialUrl = '',
  initialNote = '',
  initialHoneypot = '',
  initialUrlError = null,
  returnFocusRef,
  id = 'suggest-panel',
  className,
}: SuggestFormProps) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const thanksRef = useRef<HTMLParagraphElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const limitedRef = useRef<HTMLParagraphElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const pressedSubmitRef = useRef(false);
  const pendingFormFocusRef = useRef(false);
  const [urlError, setUrlError] = useState<string | null>(initialUrlError);
  const [resetDefaults, setResetDefaults] = useState(false);

  const focusPrimary = useCallback(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    focusPrimary();
  }, [focusPrimary]);

  useEffect(() => {
    if (status === 'success') {
      if (pressedSubmitRef.current) {
        pressedSubmitRef.current = false;
        pendingFormFocusRef.current = false;
        // W8 brief: focus after done goes to the status text itself.
        thanksRef.current?.focus({ preventScroll: true });
      } else if (pendingFormFocusRef.current) {
        pendingFormFocusRef.current = false;
      }
    } else if (status === 'idle') {
      if (pendingFormFocusRef.current) {
        pendingFormFocusRef.current = false;
        const input = formRef.current?.querySelector<HTMLInputElement>(
          'input[name="url"]',
        );
        input?.focus({ preventScroll: true });
      }
    } else if (status === 'error') {
      if (pressedSubmitRef.current) {
        pressedSubmitRef.current = false;
        errorRef.current?.focus({ preventScroll: true });
      }
    } else if (status === 'rate-limited') {
      if (pressedSubmitRef.current) {
        pressedSubmitRef.current = false;
        limitedRef.current?.focus({ preventScroll: true });
      }
    }
  }, [focusPrimary, status]);

  const returnFocus = useCallback(
    (action?: () => void) => {
      const fallback = document.querySelector<HTMLElement>(
        '[data-alert-card="cta"] [data-alert-action]',
      );
      const searchField = document.querySelector<HTMLElement>(
        '[data-companies-bar] input[type="search"], input[name="company-search"]',
      );
      const firstRow = document.querySelector<HTMLElement>(
        '[data-coverage-list] [data-row-button]',
      );
      action?.();
      const refTarget = returnFocusRef?.current?.isConnected
        ? returnFocusRef.current
        : null;
      // If the opener unmounted (for example the compact bar button after
      // scrolling back up), prefer the Companies search field or the list
      // over any fallback control; the CTA action is only for standalone
      // catalogue renders with no page around them.
      const target = [refTarget, searchField, firstRow, fallback].find(
        (candidate): candidate is HTMLElement =>
          candidate instanceof HTMLElement && candidate.isConnected,
      );
      focusWhenVisible(target);
    },
    [returnFocusRef],
  );

  const handleCloseButton = useCallback(() => {
    returnFocus(onClose ?? onCancel);
  }, [onCancel, onClose, returnFocus]);

  const handleCancel = useCallback(() => {
    returnFocus(onCancel ?? onClose);
  }, [onCancel, onClose, returnFocus]);

  const handleDone = useCallback(() => {
    returnFocus(onDone ?? onClose ?? onCancel);
  }, [onCancel, onClose, onDone, returnFocus]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const root = document.getElementById(id);
      const active = document.activeElement;
      if (
        root &&
        active instanceof HTMLElement &&
        !root.contains(active) &&
        active !== document.body
      ) {
        return;
      }
      event.preventDefault();
      handleCloseButton();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [handleCloseButton, id]);

  const handleSuggestAnother = () => {
    setResetDefaults(true);
    setUrlError(null);
    pendingFormFocusRef.current = true;
    onSuggestAnother?.();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (status === 'sending' || status === 'rate-limited') return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const url = String(data.get('url') ?? '');
    const note = String(data.get('note') ?? '');
    const honeypot = String(data.get('website') ?? '');
    const error = validateCareersUrl(url);
    if (error) {
      setUrlError(error);
      const input = form.querySelector<HTMLInputElement>('input[name="url"]');
      input?.focus();
      return;
    }
    setUrlError(null);
    pressedSubmitRef.current = true;
    onSubmit({ url: url.trim(), note: note.trim(), honeypot });
  };

  const closeAction = onClose ? handleCloseButton : undefined;

  if (status === 'success') {
    return (
      <Surface
        as="aside"
        tone="raised"
        id={id}
        data-suggest-form=""
        data-suggest-status="success"
        aria-label="Suggest a company"
        className={[ROOT_CLASSES, className].filter(Boolean).join(' ')}
      >
        <SuggestPanelBar onClose={closeAction} />
        <h2 ref={titleRef} tabIndex={-1} className={HEADING_CLASSES}>
          Thanks
        </h2>
        <p
          ref={thanksRef}
          role="status"
          tabIndex={-1}
          data-suggest-thanks=""
          className={`${SUBTITLE_CLASSES} jb:outline-none`}
        >
          {SUGGEST_THANKS_COPY}
        </p>
        <div className={`jb:mt-(--jb-stack-block) ${ACTIONS_CLASSES}`}>
          <Button
            variant="secondary"
            onClick={handleSuggestAnother}
            className={TOUCH_HIT_CLASSES}
          >
            Suggest another
          </Button>
          <Button
            variant="primary"
            onClick={handleDone}
            className={TOUCH_HIT_CLASSES}
          >
            Done
          </Button>
        </div>
      </Surface>
    );
  }

  return (
    <Surface
      as="aside"
      tone="raised"
      id={id}
      data-suggest-form=""
      data-suggest-status={status}
      aria-label="Suggest a company"
      className={[ROOT_CLASSES, className].filter(Boolean).join(' ')}
    >
      <SuggestPanelBar onClose={closeAction} />
      <h2 ref={titleRef} tabIndex={-1} className={HEADING_CLASSES}>
        Which company is missing?
      </h2>
      <p className={SUBTITLE_CLASSES}>
        Paste the page where it lists its jobs. We read it from the company&apos;s
        own hiring system, and never from LinkedIn or job boards.
      </p>

      <form
        ref={formRef}
        data-suggest-form-el=""
        noValidate
        onSubmit={handleSubmit}
        className="jb:mt-(--jb-stack-section) jb:flex jb:flex-col jb:gap-(--jb-stack-block)"
      >
        <Field
          as="inline"
          type="url"
          size="md"
          name="url"
          label="Careers page"
          placeholder="https://jobs.example.com…"
          autoComplete="url"
          required
          readOnly={status === 'sending'}
          defaultValue={resetDefaults ? '' : initialUrl}
          error={urlError}
          onValueChange={(value) => {
            if (urlError && validateCareersUrl(value) === null) {
              setUrlError(null);
            }
          }}
          onBlur={(event) => {
            const next = validateCareersUrl(event.currentTarget.value);
            setUrlError(next);
          }}
        />
        <Field
          as="inline"
          type="text"
          size="md"
          name="note"
          label="Note (optional)"
          placeholder="e.g. they hire product designers in Lisbon…"
          maxLength={SUGGEST_NOTE_MAX_LENGTH}
          readOnly={status === 'sending'}
          defaultValue={resetDefaults ? '' : initialNote}
        />
        <input
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          data-suggest-honeypot=""
          defaultValue={resetDefaults ? '' : initialHoneypot}
          className="jb:sr-only"
        />
        {status === 'error' ? (
          <p
            ref={errorRef}
            role="alert"
            tabIndex={-1}
            data-suggest-error=""
            className={`${STATUS_CLASSES} jb:outline-none`}
          >
            {errorMessage ?? SUGGEST_ERROR_COPY}
          </p>
        ) : null}
        {status === 'rate-limited' ? (
          <p
            ref={limitedRef}
            role="status"
            tabIndex={-1}
            data-suggest-rate-limited=""
            className={`${STATUS_CLASSES} jb:outline-none`}
          >
            {SUGGEST_RATE_LIMITED_COPY}
          </p>
        ) : null}
        <span
          role="status"
          aria-live="polite"
          data-suggest-sending=""
          className="jb:sr-only"
        >
          {status === 'sending' ? 'Sending…' : ''}
        </span>
        <div className={ACTIONS_CLASSES}>
          <Button
            variant="secondary"
            onClick={handleCancel}
            className={TOUCH_HIT_CLASSES}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            loading={status === 'sending'}
            disabled={status === 'rate-limited'}
            className={TOUCH_HIT_CLASSES}
          >
            {status === 'sending' ? 'Sending…' : 'Suggest company'}
          </Button>
        </div>
        <p data-suggest-note="" className={NOTE_CLASSES}>
          {SUGGEST_DISCLOSURE_COPY}
        </p>
      </form>
    </Surface>
  );
}
