// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { searchKey, type AskContext } from '../../../lib/ask';
import {
  allRolesFilters,
  defaultFilters,
  type FilterState,
} from '../../../lib/filters';
import { SAMPLE_ASK_CONTEXT } from '../AskField/fixtures';
import { AlertCard } from './AlertCard';

afterEach(() => {
  cleanup();
});

function baseSearch(): FilterState {
  return {
    ...defaultFilters('Europe'),
    roles: ['product'],
    levels: ['Senior'],
  };
}

function renderCard(
  overrides: {
    filters?: FilterState;
    query?: string;
    context?: AskContext;
    onNotify?: (key: string) => void;
    doneKey?: string | null;
    status?: 'idle' | 'sending' | 'error';
    primary?: boolean;
    baselineRegion?: FilterState['region'];
  } = {},
) {
  const filters = overrides.filters ?? baseSearch();
  const query = overrides.query ?? '';
  const onNotify = overrides.onNotify ?? vi.fn();
  const result = render(
    <AlertCard
      filters={filters}
      query={query}
      context={overrides.context ?? SAMPLE_ASK_CONTEXT}
      onNotify={onNotify}
      doneKey={overrides.doneKey}
      status={overrides.status}
      primary={overrides.primary}
      baselineRegion={overrides.baselineRegion}
    />,
  );
  return { ...result, filters, query, onNotify };
}

describe('AlertCard roles variant', () => {
  test('renders nothing until a filter is chosen or a query is typed', () => {
    const { container, rerender } = render(
      <AlertCard
        filters={allRolesFilters()}
        query=""
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
      />,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <AlertCard
        filters={allRolesFilters()}
        query="   "
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
      />,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <AlertCard
        filters={allRolesFilters()}
        query="design systems"
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Email me these roles' }),
    ).toBeTruthy();
  });

  test('shows the title, every active filter and the query in words, and the coming-soon sentence', () => {
    const filters: FilterState = {
      ...defaultFilters('Europe'),
      roles: ['product', 'uxui'],
      levels: ['Senior', 'Staff'],
      modes: ['remote'],
      remoteFrom: ['Spain'],
      countries: ['DE'],
      cities: ['Berlin'],
      industries: ['Fintech'],
      types: ['Full-time'],
      sources: ['Greenhouse'],
      posted: '7d',
      salaryOnly: true,
    };
    renderCard({ filters, query: 'design systems' });
    expect(
      screen.getByText('Get new roles like these by email'),
    ).toBeTruthy();
    const sentence = screen.getByText(/Only new matches/);
    expect(sentence.textContent).toContain(
      'Senior or Staff product design or UX/UI roles, remote from Spain in Germany (Berlin), Fintech companies, full-time, with a published salary, posted in the last 7 d, from Greenhouse, matching “design systems”.',
    );
    expect(sentence.textContent).toContain(
      "Only new matches, each rechecked at the source before it's sent. Coming soon.",
    );
    expect(screen.getByText('Coming soon.').tagName).toBe('EM');
  });

  test('takes role and country labels from AskContext (backlog 58)', () => {
    const context: AskContext = {
      ...SAMPLE_ASK_CONTEXT,
      roles: {
        ...SAMPLE_ASK_CONTEXT.roles,
        product: 'Product design, growth and marketplaces',
      },
      countries: [
        { code: 'DE', name: 'Deutschland', region: 'Europe' },
        ...SAMPLE_ASK_CONTEXT.countries.filter((c) => c.code !== 'DE'),
      ],
    };
    const filters: FilterState = {
      ...defaultFilters('all'),
      roles: ['product'],
      countries: ['DE', 'XX'],
    };
    renderCard({ filters, context, query: 'senior' });
    const sentence = screen.getByText(/Only new matches/);
    expect(sentence.textContent).toContain(
      'Product design, growth and marketplaces roles in Deutschland or XX, matching “senior”',
    );
    expect(sentence.textContent).not.toContain('Germany');
    expect(sentence.textContent).not.toContain('Product design roles');
  });

  test('calls onNotify once per press with the canonical search key, including from the keyboard', async () => {
    const user = userEvent.setup();
    const onNotify = vi.fn();
    const filters = baseSearch();
    const query = '  Design Systems  ';
    renderCard({ filters, query, onNotify });
    const button = screen.getByRole('button', {
      name: 'Email me these roles',
    });
    fireEvent.click(button);
    expect(onNotify).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledWith(searchKey(filters, query));

    onNotify.mockClear();
    await user.tab();
    expect(document.activeElement).toBe(button);
    await user.keyboard('{Enter}');
    expect(onNotify).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledWith(searchKey(filters, query));
  });

  test('steps the action down to secondary when primary is false', () => {
    renderCard({ primary: false });
    const button = screen.getByRole('button', { name: 'Email me these roles' });
    expect(button.getAttribute('data-alert-action')).toBe('secondary');
  });

  test('cardRef points at the card root while shown and clears when hidden', () => {
    const cardRef = createRef<HTMLDivElement>();
    const props = {
      filters: allRolesFilters(),
      query: '',
      context: SAMPLE_ASK_CONTEXT,
      onNotify: () => undefined,
      cardRef,
    };
    const { rerender } = render(<AlertCard {...props} />);
    expect(cardRef.current).toBeNull();

    rerender(<AlertCard {...props} filters={baseSearch()} />);
    expect(cardRef.current).toBe(
      document.querySelector('[data-alert-card="roles"]'),
    );

    rerender(<AlertCard {...props} />);
    expect(cardRef.current).toBeNull();
  });

  test('mounts the status region before its text and shows thanks for that exact search only', () => {
    const filters = baseSearch();
    const query = 'design systems';
    const key = searchKey(filters, query);
    const { rerender } = render(
      <AlertCard
        filters={filters}
        query={query}
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
        doneKey={null}
      />,
    );
    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');
    expect(region.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).not.toBe(region);

    rerender(
      <AlertCard
        filters={filters}
        query={query}
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
        doneKey={key}
      />,
    );
    const thanksRegion = screen.getByRole('status');
    expect(thanksRegion).toBe(region);
    expect(thanksRegion.textContent).toBe(
      'Alerts are coming soon. We haven\'t saved anything.',
    );
    expect(thanksRegion.textContent).not.toContain('counted');
    expect(document.activeElement).not.toBe(thanksRegion);
    expect(
      screen.queryByRole('button', { name: 'Email me these roles' }),
    ).toBeNull();
  });

  test('doneVariant counted says "We counted your interest."; default keeps the R1 soon line', () => {
    const filters = baseSearch();
    const query = 'design systems';
    const key = searchKey(filters, query);
    const { unmount } = render(
      <AlertCard
        filters={filters}
        query={query}
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
        doneKey={key}
        doneVariant="counted"
      />,
    );
    expect(screen.getByRole('status').textContent).toBe(
      'We counted your interest.',
    );
    unmount();

    render(
      <AlertCard
        filters={filters}
        query={query}
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
        doneKey={key}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe(
      "Alerts are coming soon. We haven't saved anything.",
    );
  });

  test('focuses the thanks region only after pressing the card button', () => {
    const filters = baseSearch();
    const query = 'design systems';
    const key = searchKey(filters, query);
    const { rerender } = render(
      <AlertCard
        filters={filters}
        query={query}
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
        doneKey={null}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Email me these roles' }),
    );
    rerender(
      <AlertCard
        filters={filters}
        query={query}
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
        doneKey={key}
      />,
    );
    expect(document.activeElement).toBe(screen.getByRole('status'));
  });

  test('does not take focus when mounted already done', () => {
    const filters = baseSearch();
    const query = 'design systems';
    render(
      <AlertCard
        filters={filters}
        query={query}
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
        doneKey={searchKey(filters, query)}
      />,
    );
    expect(screen.getByRole('status').textContent).toContain('Alerts are coming soon. We haven\'t saved anything.');
    expect(document.activeElement).not.toBe(screen.getByRole('status'));
  });

  test('shows only after a chosen filter or query, not for the baseline region alone', () => {
    const { container, rerender } = render(
      <AlertCard
        filters={defaultFilters('Europe')}
        query=""
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
        baselineRegion="Europe"
      />,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <AlertCard
        filters={defaultFilters('Europe')}
        query="design systems"
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
        baselineRegion="Europe"
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Email me these roles' }),
    ).toBeTruthy();

    rerender(
      <AlertCard
        filters={{ ...defaultFilters('Europe'), region: 'North America' }}
        query=""
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
        baselineRegion="Europe"
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Email me these roles' }),
    ).toBeTruthy();

    cleanup();
    render(
      <AlertCard
        filters={defaultFilters('Europe')}
        query=""
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Email me these roles' }),
    ).toBeTruthy();
  });

  test('falls back to the country code when the country name is empty', () => {
    const context: AskContext = {
      ...SAMPLE_ASK_CONTEXT,
      countries: [
        { code: 'XX', name: '', region: 'Europe' },
        ...SAMPLE_ASK_CONTEXT.countries,
      ],
    };
    renderCard({
      filters: { ...baseSearch(), countries: ['XX'] },
      context,
    });
    expect(screen.getByText(/Only new matches/).textContent).toContain(
      'Senior product design roles in XX.',
    );
  });

  test('a changed search shows the card fresh; only the same canonical key stays done', () => {
    const filters = baseSearch();
    const query = 'design systems';
    const doneKey = searchKey(filters, query);
    renderCard({ filters, query, doneKey });
    expect(screen.getByRole('status').textContent).toContain('Alerts are coming soon. We haven\'t saved anything.');

    cleanup();
    renderCard({
      filters: { ...filters, levels: ['Senior', 'Staff'] },
      query,
      doneKey,
    });
    expect(screen.queryByText(/Alerts are coming soon/)).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Email me these roles' }),
    ).toBeTruthy();

    cleanup();
    renderCard({ filters, query: 'DESIGN SYSTEMS', doneKey });
    expect(screen.getByRole('status').textContent).toContain('Alerts are coming soon. We haven\'t saved anything.');

    cleanup();
    renderCard({ filters, query: 'design systems accessibility', doneKey });
    expect(screen.queryByText(/Alerts are coming soon/)).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Email me these roles' }),
    ).toBeTruthy();
  });

  test('error says nothing new and leaves the button available for a retry', () => {
    const onNotify = vi.fn();
    renderCard({ status: 'error', onNotify });
    const card = document.querySelector('[data-alert-card="roles"]');
    expect(card?.getAttribute('data-alert-status')).toBe('error');
    expect(card?.textContent).not.toMatch(/error|failed|try again/i);
    const button = screen.getByRole('button', {
      name: 'Email me these roles',
    });
    expect(button.getAttribute('aria-disabled')).toBeNull();
    expect(button.hasAttribute('disabled')).toBe(false);
    fireEvent.click(button);
    expect(onNotify).toHaveBeenCalledTimes(1);
  });

  test('sending marks the action busy and ignores further presses', () => {
    const onNotify = vi.fn();
    renderCard({ status: 'sending', onNotify });
    const button = screen.getByRole('button', {
      name: 'Email me these roles',
    });
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(onNotify).not.toHaveBeenCalled();
  });
});

describe('AlertCard cta variant', () => {
  test('renders the Companies copy with a plus icon and runs the action once per press', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const { container } = render(
      <AlertCard
        variant="cta"
        actionLabel="Suggest a company"
        onAction={onAction}
      />,
    );
    expect(screen.getByText('Missing a company?')).toBeTruthy();
    expect(
      screen.getByText(
        'Tell us where it posts its jobs. We check it, and if it hires designers, its roles appear here.',
      ),
    ).toBeTruthy();
    const card = container.querySelector('[data-alert-card="cta"]');
    expect(card).not.toBeNull();
    expect(container.querySelectorAll('svg').length).toBe(2);
    const buttons = screen.getAllByRole('button', { name: 'Suggest a company' });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onAction).toHaveBeenCalledTimes(1);
    await user.tab();
    expect(document.activeElement).toBe(buttons[0]);
    await user.keyboard(' ');
    expect(onAction).toHaveBeenCalledTimes(2);
  });

  test('defaults the title and sentence and supports a secondary step-down', () => {
    render(
      <AlertCard
        variant="cta"
        actionLabel="Suggest a company"
        onAction={() => undefined}
        primary={false}
      />,
    );
    expect(screen.getByText('Missing a company?')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Suggest a company' }).getAttribute(
        'data-alert-action',
      ),
    ).toBe('secondary');
  });
});
