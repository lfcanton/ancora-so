// @vitest-environment jsdom
import { createRef, useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { SUGGEST_DAILY_LIMIT } from '../../../lib/requests/rateLimit';
import {
  SuggestForm,
  SUGGEST_DISCLOSURE_COPY,
  SUGGEST_ERROR_COPY,
  SUGGEST_NOTE_MAX_LENGTH,
  SUGGEST_RATE_LIMITED_COPY,
  SUGGEST_THANKS_COPY,
  SUGGEST_URL_INVALID,
  SUGGEST_URL_REQUIRED,
  validateCareersUrl,
  type SuggestFormStatus,
  type SuggestFormValues,
} from './SuggestForm';

afterEach(() => {
  cleanup();
});

function FlowHarness({
  onSubmitSpy = vi.fn(),
  initialStatus = 'idle',
  initialUrl = '',
  onCancelSpy = vi.fn(),
  onDoneSpy = vi.fn(),
  onCloseSpy = vi.fn(),
}: {
  onSubmitSpy?: (values: SuggestFormValues) => void;
  initialStatus?: SuggestFormStatus;
  initialUrl?: string;
  onCancelSpy?: () => void;
  onDoneSpy?: () => void;
  onCloseSpy?: () => void;
}) {
  const [status, setStatus] = useState<SuggestFormStatus>(initialStatus);
  return (
    <div>
      <button type="button">Outside</button>
      <SuggestForm
        status={status}
        initialUrl={initialUrl}
        onSubmit={(values) => {
          onSubmitSpy(values);
          setStatus('success');
        }}
        onCancel={() => {
          onCancelSpy();
          setStatus('idle');
        }}
        onDone={() => {
          onDoneSpy();
          setStatus('idle');
        }}
        onClose={() => {
          onCloseSpy();
          setStatus('idle');
        }}
        onSuggestAnother={() => setStatus('idle')}
      />
    </div>
  );
}

describe('SuggestForm', () => {
  test('renders the careers URL, optional note, honeypot, Cancel and Suggest company', () => {
    render(<SuggestForm onSubmit={() => {}} />);
    const panel = screen.getByRole('complementary', { name: 'Suggest a company' });
    expect(
      screen.getByRole('heading', { level: 2, name: 'Which company is missing?' }),
    ).toBeTruthy();
    expect(screen.getByLabelText('Careers page')).toBeTruthy();
    const note = screen.getByLabelText('Note (optional)') as HTMLInputElement;
    expect(note).toBeTruthy();
    expect(note.maxLength).toBe(SUGGEST_NOTE_MAX_LENGTH);
    expect(note.maxLength).toBe(500);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Suggest company' })).toBeTruthy();
    expect(
      (panel.querySelector('[data-suggest-note]') as HTMLElement).textContent,
    ).toBe(SUGGEST_DISCLOSURE_COPY);
    expect(SUGGEST_DISCLOSURE_COPY).toBe(
      "We keep the address and your note until we've handled it, and a salted hash of your IP for 7 days to limit abuse. No email, no account.",
    );
    const honeypot = panel.querySelector(
      '[data-suggest-honeypot]',
    ) as HTMLInputElement;
    expect(honeypot).not.toBeNull();
    expect(honeypot.getAttribute('tabindex')).toBe('-1');
    expect(honeypot.getAttribute('autocomplete')).toBe('off');
    expect(honeypot.getAttribute('aria-hidden')).toBe('true');
    expect(honeypot.getAttribute('name')).toBe('website');
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 2, name: 'Which company is missing?' }),
    );
  });

  test('validates the URL on blur: required, URL shape and https; a valid value clears the error', async () => {
    const user = userEvent.setup();
    render(<SuggestForm onSubmit={() => {}} />);
    const url = screen.getByLabelText('Careers page') as HTMLInputElement;
    expect(validateCareersUrl('')).toBe(SUGGEST_URL_REQUIRED);
    expect(validateCareersUrl('jobs.example.com')).toBe(SUGGEST_URL_INVALID);
    expect(validateCareersUrl('http://jobs.example.com')).toBe(SUGGEST_URL_INVALID);
    expect(validateCareersUrl('https://jobs')).toBe(SUGGEST_URL_INVALID);
    expect(validateCareersUrl('https://jobs.example.com/careers')).toBeNull();

    await user.click(url);
    await user.tab();
    expect(screen.getByText(SUGGEST_URL_REQUIRED)).toBeTruthy();
    expect(url.getAttribute('aria-invalid')).toBe('true');

    await user.click(url);
    await user.type(url, 'http://jobs.example.com');
    await user.tab();
    expect(screen.getByText(SUGGEST_URL_INVALID)).toBeTruthy();

    await user.clear(url);
    await user.type(url, 'https://jobs.example.com');
    await user.tab();
    expect(screen.queryByText(SUGGEST_URL_INVALID)).toBeNull();
    expect(screen.queryByText(SUGGEST_URL_REQUIRED)).toBeNull();
    expect(url.getAttribute('aria-invalid')).toBeNull();
  });

  test('submits {url, note, honeypot} once; invalid submit focuses the URL and does not submit', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<SuggestForm onSubmit={onSubmit} />);
    const url = screen.getByLabelText('Careers page') as HTMLInputElement;
    const note = screen.getByLabelText('Note (optional)') as HTMLInputElement;
    const honeypot = document.querySelector(
      '[data-suggest-honeypot]',
    ) as HTMLInputElement;

    await user.type(url, 'jobs.example.com');
    await user.click(screen.getByRole('button', { name: 'Suggest company' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(SUGGEST_URL_INVALID)).toBeTruthy();
    expect(document.activeElement).toBe(url);

    await user.clear(url);
    await user.type(url, '  https://jobs.example.com/careers  ');
    await user.type(note, '  They hire product designers.  ');
    honeypot.value = 'bot-filled';
    await user.click(screen.getByRole('button', { name: 'Suggest company' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      url: 'https://jobs.example.com/careers',
      note: 'They hire product designers.',
      honeypot: 'bot-filled',
    });
  });

  test('the honeypot is skipped by Tab and there are no extra tab stops', async () => {
    const user = userEvent.setup();
    render(<SuggestForm onSubmit={() => {}} />);
    const url = screen.getByLabelText('Careers page');
    const note = screen.getByLabelText('Note (optional)');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    const submit = screen.getByRole('button', { name: 'Suggest company' });
    const honeypot = document.querySelector('[data-suggest-honeypot]');
    url.focus();
    await user.tab();
    expect(document.activeElement).toBe(note);
    await user.tab();
    expect(document.activeElement).toBe(cancel);
    await user.tab();
    expect(document.activeElement).toBe(submit);
    expect(document.activeElement).not.toBe(honeypot);
  });

  test('success shows Thanks with Suggest another resetting the uncontrolled fields and Done', async () => {
    const user = userEvent.setup();
    const onSubmitSpy = vi.fn();
    const onDoneSpy = vi.fn();
    render(
      <FlowHarness
        onSubmitSpy={onSubmitSpy}
        onDoneSpy={onDoneSpy}
        initialUrl="https://old.example"
      />,
    );
    const url = screen.getByLabelText('Careers page') as HTMLInputElement;
    const note = screen.getByLabelText('Note (optional)') as HTMLInputElement;
    await user.clear(url);
    await user.type(url, 'https://jobs.example.com');
    await user.type(note, 'Lisbon');
    await user.click(screen.getByRole('button', { name: 'Suggest company' }));
    expect(onSubmitSpy).toHaveBeenCalledWith({
      url: 'https://jobs.example.com',
      note: 'Lisbon',
      honeypot: '',
    });
    expect(screen.getByRole('heading', { name: 'Thanks' })).toBeTruthy();
    const thanksStatus = screen.getByRole('status');
    expect(thanksStatus.textContent).toBe(SUGGEST_THANKS_COPY);
    // W8: focus after done goes to the status text itself.
    expect(document.activeElement).toBe(thanksStatus);

    await user.click(screen.getByRole('button', { name: 'Suggest another' }));
    const resetUrl = screen.getByLabelText('Careers page') as HTMLInputElement;
    const resetNote = screen.getByLabelText('Note (optional)') as HTMLInputElement;
    expect(resetUrl.value).toBe('');
    expect(resetNote.value).toBe('');
    expect(document.activeElement).toBe(resetUrl);
    expect(
      screen.getByRole('heading', { name: 'Which company is missing?' }),
    ).toBeTruthy();

    await user.clear(resetUrl);
    await user.type(resetUrl, 'https://jobs.example.com');
    await user.click(screen.getByRole('button', { name: 'Suggest company' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDoneSpy).toHaveBeenCalledTimes(1);
  });

  test('sending marks the submit busy and ignores submits; rate-limited is disabled; error allows a retry', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <SuggestForm
        status="sending"
        initialUrl="https://jobs.example.com"
        onSubmit={onSubmit}
      />,
    );
    const submit = screen.getByRole('button', { name: 'Sending…' });
    expect(submit.getAttribute('aria-busy')).toBe('true');
    expect(submit.getAttribute('aria-disabled')).toBe('true');
    // W8 / backlog 83: the focused control is not natively disabled while
    // sending, and "sending" has visible text.
    expect(submit).toHaveProperty('disabled', false);
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeTruthy();
    fireEvent.click(submit);
    const form = document.querySelector('[data-suggest-form-el]') as HTMLFormElement;
    fireEvent.submit(form);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Careers page')).toHaveProperty('readOnly', true);
    cleanup();

    render(
      <SuggestForm
        status="rate-limited"
        initialUrl="https://jobs.example.com"
        onSubmit={onSubmit}
      />,
    );
    expect(screen.getByText(SUGGEST_RATE_LIMITED_COPY)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Suggest company' })).toHaveProperty(
      'disabled',
      true,
    );
    cleanup();

    render(
      <SuggestForm
        status="error"
        initialUrl="https://jobs.example.com"
        onSubmit={onSubmit}
      />,
    );
    expect(screen.getByText(SUGGEST_ERROR_COPY)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Suggest company' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test('sending announces Sending… politely with role=status and leaves focus where it was; the limited copy uses SUGGEST_DAILY_LIMIT', () => {
    expect(SUGGEST_RATE_LIMITED_COPY).toBe(
      `You've reached today's limit of ${SUGGEST_DAILY_LIMIT} suggestions. Try again tomorrow.`,
    );
    expect(SUGGEST_DAILY_LIMIT).toBe(5);
    const { rerender } = render(
      <SuggestForm status="idle" initialUrl="https://jobs.example.com" onSubmit={() => {}} />,
    );
    const url = screen.getByLabelText('Careers page') as HTMLInputElement;
    url.focus();
    expect(document.activeElement).toBe(url);
    rerender(
      <SuggestForm status="sending" initialUrl="https://jobs.example.com" onSubmit={() => {}} />,
    );
    const status = document.querySelector('[data-suggest-sending]') as HTMLElement;
    expect(status).not.toBeNull();
    expect(status.getAttribute('role')).toBe('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('Sending…');
    expect(document.activeElement).toBe(url);
  });

  test('Cancel, Close, Done and Escape call their handlers and return focus to the opener', async () => {
    const user = userEvent.setup();
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    const returnFocusRef = createRef<HTMLElement>();
    returnFocusRef.current = opener;
    const onCancel = vi.fn();
    const onDone = vi.fn();
    const onClose = vi.fn();
    render(
      <SuggestForm
        status="success"
        onSubmit={() => {}}
        onCancel={onCancel}
        onDone={onDone}
        onClose={onClose}
        returnFocusRef={returnFocusRef}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Suggest another' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);

    cleanup();
    opener.focus();
    render(
      <SuggestForm
        status="idle"
        onSubmit={() => {}}
        onCancel={onCancel}
        onClose={onClose}
        returnFocusRef={returnFocusRef}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);

    cleanup();
    opener.focus();
    render(
      <SuggestForm
        status="idle"
        onSubmit={() => {}}
        onCancel={onCancel}
        onClose={onClose}
        returnFocusRef={returnFocusRef}
      />,
    );
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  test('a detached opener falls back to the Companies search field before the CTA action', async () => {
    const user = userEvent.setup();
    const detached = document.createElement('button');
    document.body.appendChild(detached);
    const returnFocusRef = createRef<HTMLElement>();
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    returnFocusRef.current = opener;
    opener.remove();
    render(
      <div>
        <input name="company-search" />
        <div data-alert-card="cta">
          <button type="button" data-alert-action="primary">Suggest</button>
        </div>
        <SuggestForm
          status="idle"
          onSubmit={() => {}}
          onCancel={() => {}}
          onClose={() => {}}
          returnFocusRef={returnFocusRef}
        />
      </div>,
    );
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(
      document.querySelector('input[name="company-search"]'),
    );
    detached.remove();
  });
});
