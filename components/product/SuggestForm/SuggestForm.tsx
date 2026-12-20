'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import { Button } from '../../primitives/Button';
import { Field } from '../../primitives/Field';
import { Surface } from '../../primitives/Surface';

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

export const SUGGEST_URL_REQUIRED = 'Paste the careers page address first.';
export const SUGGEST_URL_INVALID =
  "That doesn't look like a web address. Check it starts with https:// and try again.";
export const SUGGEST_THANKS_COPY =
  "We'll check it at the next run. If it posts roles we cover, they will appear on Roles. Nothing else about you is stored.";
export const SUGGEST_RATE_LIMITED_COPY =
  "You've reached today's limit of 5 suggestions. Try again tomorrow.";
export const SUGGEST_ERROR_COPY =
  "We couldn't send that just now. Please try again in a moment.";

/** Validates the required careers URL: URL shape and https only. */
export function validateCareersUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return SUGGEST_URL_REQUIRED;
  if (/\s/.test(trimmed)) return SUGGEST_URL_INVALID;
  if (!/^https:\/\//i.test(trimmed)) return SUGGEST_URL_INVALID;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return SUGGEST_URL_INVALID;
    if (
      !parsed.hostname.includes('.') ||
      parsed.hostname.startsWith('.') ||
      parsed.hostname.endsWith('.')
    ) {
      return SUGGEST_URL_INVALID;
    }
    return null;
  } catch {
    return SUGGEST_URL_INVALID;
  }
}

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
  initialUrl = '',
  initialNote = '',
  initialHoneypot = '',
  initialUrlError = null,
  returnFocusRef,
  id = 'suggest-panel',
  className,
}: SuggestFormProps) {
  const titleRef = useRef<HTMLHeadingElement>(null);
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
        focusPrimary();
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
    }
  }, [focusPrimary, status]);

  const returnFocus = useCallback(
    (action?: () => void) => {
      const fallback = document.querySelector<HTMLElement>(
        '[data-alert-card="cta"] [data-alert-action]',
      );
      action?.();
      const target = returnFocusRef?.current ?? fallback;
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
        <p role="status" className={SUBTITLE_CLASSES}>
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
          disabled={status === 'sending'}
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
          disabled={status === 'sending'}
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
          <p role="alert" data-suggest-error="" className={STATUS_CLASSES}>
            {SUGGEST_ERROR_COPY}
          </p>
        ) : null}
        {status === 'rate-limited' ? (
          <p
            role="status"
            data-suggest-rate-limited=""
            className={STATUS_CLASSES}
          >
            {SUGGEST_RATE_LIMITED_COPY}
          </p>
        ) : null}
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
            disabled={status === 'sending' || status === 'rate-limited'}
            className={TOUCH_HIT_CLASSES}
          >
            Suggest company
          </Button>
        </div>
        <p data-suggest-note="" className={NOTE_CLASSES}>
          We keep the address and your note until we&apos;ve handled it. No
          email, no account.
        </p>
      </form>
    </Surface>
  );
}
