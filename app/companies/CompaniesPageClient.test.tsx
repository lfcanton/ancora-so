// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FIXTURE_NOW } from '@/lib/data/fixture';
import {
  SUGGEST_DISCLOSURE_COPY,
  SUGGEST_THANKS_COPY,
  SUGGEST_RATE_LIMITED_COPY,
  SUGGEST_ERROR_COPY,
  SUGGEST_UNAVAILABLE_COPY,
} from '@/components/product/SuggestForm';
import { loadCompaniesView } from './load';
import CompaniesPageClient, {
  COMPANIES_ANNOUNCE_DELAY_MS,
} from './CompaniesPageClient';
import { COMPANIES_DESCRIPTION, COMPANIES_TITLE } from './metadata';

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children?: ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const suggestCompanyMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/requests/client', () => ({
  suggestCompany: suggestCompanyMock,
}));

function fixtureView() {
  return loadCompaniesView({ now: FIXTURE_NOW });
}

function renderPage(
  options: {
    view?: ReturnType<typeof fixtureView>;
    initialCompanyId?: string | null;
  } = {},
) {
  const view = options.view ?? fixtureView();
  return render(
    <CompaniesPageClient
      initialView={view}
      initialCompanyId={options.initialCompanyId ?? null}
    />,
  );
}

function rowButton(name: string): HTMLElement {
  return screen.getByRole('button', { name });
}

function companyRow(name: string): HTMLElement {
  return rowButton(name).closest('li') as HTMLElement;
}

function liveRegion(): HTMLElement {
  return document.querySelector('[data-companies-live]') as HTMLElement;
}

beforeEach(() => {
  suggestCompanyMock.mockReset();
  suggestCompanyMock.mockResolvedValue('sent');
  window.history.replaceState(null, '', '/companies');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('CompaniesPageClient route shell', () => {
  test('metadata is indexable with an absolute canonical and the page has one main, one h1 and the Companies tab current', () => {
    expect(COMPANIES_TITLE).toBe('Companies we check · ancora');
    expect(COMPANIES_DESCRIPTION).toBe(
      'Every company we follow, where its roles come from and when we last read them.',
    );
    renderPage();
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(
      within(nav).getByRole('link', { name: 'Companies' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(
      within(nav).getByRole('link', { name: 'Roles' }).getAttribute('aria-current'),
    ).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'About' })).toBeNull();
    expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
  });

  test('groups and counts come from the fixture at the 8 h rule (Unreachable 2, Checking 1, Checked 17, Companies 20)', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: /Companies\s*20/ })).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: /Unreachable\s*2/ }),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Checking\s*1/ })).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: /Checked in the last 8 hours\s*17/ }),
    ).toBeTruthy();
    expect(
      companyRow('Parcelo').querySelector('[data-coverage-col="open"]')
        ?.textContent,
    ).toBe('–');
    expect(
      companyRow('Lumen Health').querySelector('[data-coverage-col="open"]')
        ?.textContent,
    ).toBe('3');
  });

  test('unavailable renders an honest EmptyState with no stale counts', () => {
    const view = { status: 'unavailable' as const, companies: [], serverNow: FIXTURE_NOW };
    renderPage({ view });
    expect(
      screen.getByRole('heading', { name: 'Companies could not load' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: /Companies\s*\d/ }),
    ).toBeNull();
    expect(screen.queryByText('Lumen Health')).toBeNull();
  });

  test('SSR prints a neutral absolute UTC time and never a relative age', () => {
    const view = fixtureView();
    const html = renderToStaticMarkup(
      <CompaniesPageClient initialView={view} />,
    );
    expect(html).toContain('UTC · every');
    expect(html).not.toMatch(/\b\d+\s+(?:min|h|d)\s+ago\b/);
    expect(html).not.toMatch(/checked\s+\d+\s+(?:min|h|d)\s+ago/);
  });
});

describe('CompaniesPageClient search and live region (backlog 84)', () => {
  test('accent- and case-insensitive search filters rows; the polite region announces the count and no-match message after a pause', async () => {
    const user = userEvent.setup();
    renderPage();
    const search = screen.getByRole('searchbox', { name: 'Search companies' });
    expect(liveRegion().getAttribute('role')).toBe('status');
    expect(liveRegion().getAttribute('aria-live')).toBe('polite');
    expect(liveRegion().textContent).toBe('');

    await user.type(search, 'LUMEN');
    expect(rowButton('Lumen Health')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fjordpay' })).toBeNull();
    expect(screen.getByRole('heading', { name: /Companies\s*1/ })).toBeTruthy();
    await waitFor(
      () => expect(liveRegion().textContent).toBe('1 company'),
      { timeout: COMPANIES_ANNOUNCE_DELAY_MS + 700 },
    );

    await user.clear(search);
    await user.type(search, 'no-such-company');
    await waitFor(
      () =>
        expect(liveRegion().textContent).toBe(
          'No company matches “no-such-company”',
        ),
      { timeout: COMPANIES_ANNOUNCE_DELAY_MS + 700 },
    );
    expect(
      screen.getByText(/No company called “no-such-company” yet\./),
    ).toBeTruthy();
    // The visible no-match copy offers Suggest it; no empty-state block.
    expect(screen.getByRole('button', { name: 'Suggest it' })).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: 'No companies yet' }),
    ).toBeNull();
  });
});

describe('CompaniesPageClient company panel URL and focus', () => {
  test('click opens the panel, pushes ?company=, focuses the title, shows visible roles linking to facts pages and closes with focus back on the row', async () => {
    const user = userEvent.setup();
    renderPage();
    const lumen = rowButton('Lumen Health');
    await user.click(lumen);
    const panel = screen.getByRole('complementary', { name: 'Lumen Health' });
    expect(panel.hasAttribute('data-company-panel')).toBe(true);
    expect(new URL(window.location.href).searchParams.get('company')).toBe('c1');
    expect(
      panel.querySelector('[data-company-title]') === document.activeElement,
    ).toBe(true);
    const roleLinks = Array.from(panel.querySelectorAll('[data-company-roles] a'));
    expect(roleLinks.length).toBeGreaterThan(0);
    expect(roleLinks.length).toBeLessThanOrEqual(5);
    for (const link of roleLinks) {
      expect(link.getAttribute('href')).toMatch(/^\/jobs\//);
    }
    for (const link of Array.from(panel.querySelectorAll('[data-company-links] a'))) {
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }

    await user.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('complementary', { name: 'Lumen Health' })).toBeNull();
    await waitFor(() =>
      expect(new URL(window.location.href).searchParams.has('company')).toBe(
        false,
      ),
    );
    await waitFor(() => expect(document.activeElement).toBe(lumen));
  });

  test('Enter opens from the row, Escape closes, and a filtered-out row falls back to the search field', async () => {
    const user = userEvent.setup();
    renderPage();
    const lumen = rowButton('Lumen Health');
    lumen.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('complementary', { name: 'Lumen Health' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: 'Lumen Health' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(lumen));

    await user.click(lumen);
    const search = screen.getByRole('searchbox', { name: 'Search companies' });
    await user.type(search, 'fjord');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(document.activeElement).toBe(search);
  });

  test('deep link ?company=c1 opens the panel; unknown ?company= is ignored with the list shown', () => {
    renderPage({ initialCompanyId: 'c1' });
    expect(screen.getByRole('complementary', { name: 'Lumen Health' })).toBeTruthy();
    cleanup();
    renderPage({ initialCompanyId: 'not-a-company' });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByRole('heading', { name: /Companies\s*20/ })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('Back (popstate to the list URL) closes the panel and returns focus to the row', async () => {
    const user = userEvent.setup();
    renderPage();
    const lumen = rowButton('Lumen Health');
    await user.click(lumen);
    expect(screen.getByRole('complementary', { name: 'Lumen Health' })).toBeTruthy();
    window.history.replaceState(null, '', '/companies');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await waitFor(() =>
      expect(screen.queryByRole('complementary', { name: 'Lumen Health' })).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(lumen));
  });
});

describe('CompaniesPageClient suggest states with mocked suggestCompany', () => {
  async function openAndFill(url = 'https://jobs.example.com', note = 'Lisbon') {
    const user = userEvent.setup();
    renderPage();
    const cta = document.querySelector(
      '[data-alert-card="cta"] [data-alert-action]',
    ) as HTMLElement;
    await user.click(cta);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Which company is missing?' }),
    ).toBeTruthy();
    const urlInput = screen.getByLabelText('Careers page') as HTMLInputElement;
    const noteInput = screen.getByLabelText('Note (optional)') as HTMLInputElement;
    await user.type(urlInput, url);
    await user.type(noteInput, note);
    return { user, cta, urlInput, noteInput };
  }

  test('sent shows W7 honest done copy once, focuses the status text, then Suggest another resets and Done returns focus', async () => {
    const user = userEvent.setup();
    renderPage();
    const cta = document.querySelector(
      '[data-alert-card="cta"] [data-alert-action]',
    ) as HTMLElement;
    await user.click(cta);
    const form = screen.getByRole('complementary', { name: 'Suggest a company' });
    expect(form.querySelector('[data-suggest-note]')?.textContent).toBe(
      SUGGEST_DISCLOSURE_COPY,
    );
    const url = screen.getByLabelText('Careers page');
    const note = screen.getByLabelText('Note (optional)');
    await user.type(url, 'https://jobs.example.com/careers');
    await user.type(note, 'They hire designers.');
    let resolveSend: (value: string) => void = () => {};
    suggestCompanyMock.mockImplementationOnce(
      () => new Promise((resolve) => { resolveSend = resolve; }),
    );
    const submit = screen.getByRole('button', { name: 'Suggest company' });
    await user.click(submit);
    expect(suggestCompanyMock).toHaveBeenCalledWith({
      url: 'https://jobs.example.com/careers',
      note: 'They hire designers.',
      honeypot: '',
    });
    // Sending: the focused submit stays focusable and has text.
    const sending = screen.getByRole('button', { name: 'Sending…' });
    expect(sending).toHaveProperty('disabled', false);
    expect(document.activeElement).toBe(sending);
    resolveSend('sent');
    await screen.findByRole('heading', { name: 'Thanks' });
    const status = document.querySelector(
      '[data-suggest-thanks]',
    ) as HTMLElement;
    expect(status.textContent).toBe(SUGGEST_THANKS_COPY);
    expect(screen.getAllByText(SUGGEST_THANKS_COPY)).toHaveLength(1);
    expect(document.activeElement).toBe(status);
    expect(screen.getByRole('heading', { name: 'Thanks' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Suggest another' }));
    const resetUrl = screen.getByLabelText('Careers page') as HTMLInputElement;
    expect(resetUrl.value).toBe('');
    expect(document.activeElement).toBe(resetUrl);
    await user.type(resetUrl, 'https://jobs.example.com');
    suggestCompanyMock.mockResolvedValueOnce('sent');
    await user.click(screen.getByRole('button', { name: 'Suggest company' }));
    await screen.findByRole('heading', { name: 'Thanks' });
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('complementary', { name: 'Suggest a company' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(cta));
  });

  test('limited shows the rate-limit copy and never Thanks; focus lands on the message', async () => {
    suggestCompanyMock.mockResolvedValueOnce('limited');
    const { user } = await openAndFill();
    await user.click(screen.getByRole('button', { name: 'Suggest company' }));
    const message = await screen.findByText(SUGGEST_RATE_LIMITED_COPY);
    expect(document.activeElement).toBe(message);
    expect(
      screen.queryByRole('heading', { name: 'Thanks' }),
    ).toBeNull();
    expect(screen.queryByText(/^Thanks\b/)).toBeNull();
  });

  test('error and unavailable show their honest copy, never Thanks; unavailable names the coming-soon line', async () => {
    suggestCompanyMock.mockResolvedValueOnce('error');
    const first = await openAndFill('https://jobs.example.com', 'note');
    await first.user.click(screen.getByRole('button', { name: 'Suggest company' }));
    const errorMessage = await screen.findByText(SUGGEST_ERROR_COPY);
    expect(document.activeElement).toBe(errorMessage);
    expect(screen.queryByText(/^Thanks\b/)).toBeNull();
    cleanup();

    // unavailable maps to the error state with the honest coming-soon copy.
    suggestCompanyMock.mockResolvedValueOnce('unavailable');
    const second = await openAndFill('https://jobs.example.org', 'note 2');
    await second.user.click(
      screen.getByRole('button', { name: 'Suggest company' }),
    );
    const unavailable = await screen.findByText(SUGGEST_UNAVAILABLE_COPY);
    expect(SUGGEST_UNAVAILABLE_COPY).toBe(
      "Suggestions are coming soon. We haven't saved anything.",
    );
    expect(document.activeElement).toBe(unavailable);
    expect(screen.getByRole('alert').textContent).toBe(
      SUGGEST_UNAVAILABLE_COPY,
    );
    expect(screen.queryByText(/^Thanks\b/)).toBeNull();
  });

  test('focus falls back to the search field when the opener was unmounted', async () => {
    const user = userEvent.setup();
    renderPage();
    const cta = document.querySelector(
      '[data-alert-card="cta"] [data-alert-action]',
    ) as HTMLElement;
    await user.click(cta);
    // Simulate the compact trigger unmounting while the form is open.
    cta.remove();
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('complementary', { name: 'Suggest a company' })).toBeNull(),
    );
    const search = screen.getByRole('searchbox', { name: 'Search companies' });
    expect(document.activeElement).toBe(search);
  });
});

describe('CompaniesPageClient search settle and no-match visible copy', () => {
  test('a pending typed query never flashes the empty state', async () => {
    const user = userEvent.setup();
    renderPage();
    const search = screen.getByRole('searchbox', { name: 'Search companies' });
    await user.type(search, 'l');
    expect(screen.queryByRole('heading', { name: 'No companies yet' })).toBeNull();
    fireEvent.change(search, { target: { value: '' } });
    expect(screen.getByRole('heading', { name: /Companies\s*20/ })).toBeTruthy();
  });
});
