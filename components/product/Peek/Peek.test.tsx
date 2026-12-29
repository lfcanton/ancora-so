// @vitest-environment jsdom
import { useMemo, useRef, useState } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  CLOSED_JOB,
  FULL_JOB,
  LONG_TITLE_JOB,
  MULTI_LOCATION_JOB,
} from '../FactsBody/fixtures';
import type { JobFacts } from '../FactsBody';
import { Peek } from './Peek';

afterEach(() => {
  cleanup();
});

const JOBS: JobFacts[] = [FULL_JOB, MULTI_LOCATION_JOB, LONG_TITLE_JOB];

function state() {
  return JSON.parse(
    screen.getByTestId('peek-harness-state').textContent ?? '{}',
  ) as { open: boolean; index: number; prevCalls: number; nextCalls: number };
}

function Harness({
  initialOpen = true,
  initialIndex = 1,
  jobs = JOBS,
  reportState = 'idle',
  onCloseSpy = vi.fn(),
  onReportClosed = vi.fn(),
  showTypingTargets = false,
  positionHidden = false,
}: {
  initialOpen?: boolean;
  initialIndex?: number;
  jobs?: JobFacts[];
  reportState?: 'idle' | 'sending' | 'sent' | 'limited' | 'error' | 'unavailable';
  onCloseSpy?: () => void;
  onReportClosed?: () => void;
  showTypingTargets?: boolean;
  positionHidden?: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);
  const [index, setIndex] = useState(initialIndex);
  const [prevCalls, setPrevCalls] = useState(0);
  const [nextCalls, setNextCalls] = useState(0);
  const returnFocusRef = useRef<HTMLAnchorElement>(null);
  const job = jobs[index] ?? jobs[0];

  return (
    <div>
      <input aria-label="Search roles" type="search" />
      <a ref={returnFocusRef} data-row-link="" href="#job">
        Row link
      </a>
      {open ? (
        <Peek
          job={job}
          index={index}
          total={jobs.length}
          onPrev={() => {
            setPrevCalls((value) => value + 1);
            setIndex((value) => Math.max(0, value - 1));
          }}
          onNext={() => {
            setNextCalls((value) => value + 1);
            setIndex((value) => Math.min(jobs.length - 1, value + 1));
          }}
          onClose={() => {
            onCloseSpy();
            setOpen(false);
          }}
          returnFocusRef={returnFocusRef}
          reportState={reportState}
          onReportClosed={onReportClosed}
          positionHidden={positionHidden}
        />
      ) : null}
      <button type="button">Outside action</button>
      {showTypingTargets ? (
        <>
          <textarea aria-label="Notes" />
          <select aria-label="Stage" defaultValue="open">
            <option value="open">Open</option>
            <option value="closed">Closed</option>
          </select>
          <div
            contentEditable
            suppressContentEditableWarning
            aria-label="Rich notes"
          >
            Editable
          </div>
        </>
      ) : null}
      <output data-testid="peek-harness-state" hidden>
        {JSON.stringify({ open, index, prevCalls, nextCalls })}
      </output>
    </div>
  );
}

describe('Peek shell and nav row', () => {
  test('hides the position and disables Prev/Next and J/K when the id is not in the list (W4b-4)', async () => {
    const user = userEvent.setup();
    render(<Harness positionHidden />);
    expect(screen.queryByText('2 of 3')).toBeNull();
    expect(document.querySelector('[data-peek-position]')).toBeNull();
    expect(
      (screen.getByRole('button', { name: 'Previous role' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Next role' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await user.keyboard('j');
    await user.keyboard('k');
    expect(state()).toMatchObject({ nextCalls: 0, prevCalls: 0 });
    expect(document.querySelector('[data-peek-position-status]')?.textContent).toBe(
      '',
    );
  });

  test('data-peek-keys-ready is set once the J/K listener is installed, so a press right after it is handled', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const root = document.querySelector('[data-peek]');
    expect(root?.getAttribute('data-peek-keys-ready')).toBe('true');
    await user.keyboard('j');
    expect(state()).toMatchObject({ nextCalls: 1 });
  });

  test('renders an aside named Role details with the facts heading, nav, position and actions', () => {
    render(<Harness />);
    const aside = screen.getByRole('complementary', { name: 'Role details' });
    expect(aside).toBeTruthy();
    expect(
      screen.getByRole('heading', { level: 2, name: MULTI_LOCATION_JOB.title }),
    ).toBeTruthy();
    expect(
      within(aside).getByRole('button', { name: 'Previous role' }),
    ).toBeTruthy();
    expect(
      within(aside).getByRole('button', { name: 'Next role' }),
    ).toBeTruthy();
    expect(
      within(aside).getByRole('button', { name: 'Close details' }),
    ).toBeTruthy();
    expect(within(aside).getByText('2 of 3')).toBeTruthy();
    expect(
      within(aside).getByRole('link', { name: 'Open posting · Berlin' }),
    ).toBeTruthy();
    expect(
      within(aside).getByRole('button', { name: 'Report as closed' }),
    ).toBeTruthy();
  });

  test('shows shortcut tooltips on the nav buttons', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.tab();
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip.textContent).toBe('Previous (K)');
  });

  test('disables previous at the first role and next at the last role', async () => {
    const user = userEvent.setup();
    render(<Harness initialIndex={0} />);
    expect(
      screen.getByRole('button', { name: 'Previous role' }),
    ).toHaveProperty('disabled', true);
    expect(
      screen.getByRole('button', { name: 'Next role' }),
    ).toHaveProperty('disabled', false);
    expect(screen.getByText('1 of 3')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Previous role' }));
    expect(state().index).toBe(0);

    cleanup();
    render(<Harness initialIndex={2} />);
    expect(
      screen.getByRole('button', { name: 'Next role' }),
    ).toHaveProperty('disabled', true);
    expect(
      screen.getByRole('button', { name: 'Previous role' }),
    ).toHaveProperty('disabled', false);
    expect(screen.getByText('3 of 3')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Next role' }));
    expect(state().index).toBe(2);
  });

  test('next and previous buttons change role and call their callbacks', async () => {
    const user = userEvent.setup();
    render(<Harness initialIndex={1} />);
    await user.click(screen.getByRole('button', { name: 'Next role' }));
    expect(state().index).toBe(2);
    expect(state().nextCalls).toBe(1);
    await user.click(screen.getByRole('button', { name: 'Previous role' }));
    expect(state().index).toBe(1);
    expect(state().prevCalls).toBe(1);
  });

  test('closed jobs render in the peek without an Open posting or report action', () => {
    render(
      <Harness jobs={[CLOSED_JOB]} initialIndex={0} reportState="idle" />,
    );
    expect(
      screen.getByRole('heading', { level: 2, name: CLOSED_JOB.title }),
    ).toBeTruthy();
    expect(screen.getByText('1 of 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Previous role' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByRole('button', { name: 'Next role' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(
      screen.queryByRole('link', { name: /Open posting/ }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Report as closed' }),
    ).toBeNull();
  });

  test('passes report state and the report callback through to FactsBody', async () => {
    const user = userEvent.setup();
    const onReportClosed = vi.fn();
    render(
      <Harness jobs={[FULL_JOB]} initialIndex={0} onReportClosed={onReportClosed} />,
    );
    await user.click(screen.getByRole('button', { name: 'Report as closed' }));
    expect(onReportClosed).toHaveBeenCalledTimes(1);
    cleanup();
    render(
      <Harness
        jobs={[FULL_JOB]}
        initialIndex={0}
        reportState="sent"
        onReportClosed={onReportClosed}
      />,
    );
    const statuses = screen
      .getAllByRole('status')
      .map((node) => node.textContent);
    expect(statuses).toContain("Thanks. We'll recheck this role.");
  });

  test('announces the role position politely on index change, not on mount', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const aside = screen.getByRole('complementary', { name: 'Role details' });
    const status = aside.querySelector<HTMLElement>(
      '[data-peek-position-status]',
    );
    expect(status?.getAttribute('role')).toBe('status');
    expect(status?.getAttribute('aria-live')).toBe('polite');
    expect(status?.textContent).toBe('');

    await user.click(screen.getByRole('button', { name: 'Next role' }));
    expect(status?.textContent).toBe('Role 3 of 3');
    await user.click(screen.getByRole('button', { name: 'Previous role' }));
    expect(status?.textContent).toBe('Role 2 of 3');
  });
});

describe('Peek focus and keyboard', () => {
  test('opening focuses the peek heading programmatically with tabindex -1', () => {
    render(<Harness />);
    const heading = screen.getByRole('heading', {
      level: 2,
      name: MULTI_LOCATION_JOB.title,
    });
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(heading);
  });

  test('Tab order starts with previous, next, close, primary, and the peek never traps focus', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Previous role' }),
    );
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Next role' }),
    );
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Close details' }),
    );
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: 'Open posting · Berlin' }),
    );
    // Shift+Tab back to the first control, then out to the list row.
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Previous role' }),
    );
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: 'Row link' }),
    );
  });

  test('close button and Escape call onClose and return focus to the row link', async () => {
    const user = userEvent.setup();
    const onCloseSpy = vi.fn();
    render(<Harness onCloseSpy={onCloseSpy} />);
    await user.click(screen.getByRole('button', { name: 'Close details' }));
    expect(onCloseSpy).toHaveBeenCalledTimes(1);
    expect(state().open).toBe(false);
    expect(screen.queryByRole('complementary', { name: 'Role details' })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: 'Row link' }),
    );

    cleanup();
    render(<Harness onCloseSpy={onCloseSpy} />);
    await user.keyboard('{Escape}');
    expect(onCloseSpy).toHaveBeenCalledTimes(2);
    expect(state().open).toBe(false);
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: 'Row link' }),
    );
  });

  test('J and K move through the list while focus is in the peek and focus the new heading', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.keyboard('j');
    expect(state().index).toBe(2);
    const nextHeading = screen.getByRole('heading', {
      level: 2,
      name: LONG_TITLE_JOB.title,
    });
    expect(document.activeElement).toBe(nextHeading);

    await user.keyboard('j');
    expect(state().index).toBe(2);
    await user.keyboard('k');
    expect(state().index).toBe(1);
    await user.keyboard('k');
    expect(state().index).toBe(0);
    await user.keyboard('k');
    expect(state().index).toBe(0);
  });

  test('J, K and Escape work while focus is on the list row and ignore other places', async () => {
    const user = userEvent.setup();
    const onCloseSpy = vi.fn();
    render(<Harness onCloseSpy={onCloseSpy} />);
    const rowLink = screen.getByRole('link', { name: 'Row link' });
    rowLink.focus();
    await user.keyboard('j');
    expect(state().index).toBe(2);

    // Outside the peek and not on a list row: no navigation or close.
    cleanup();
    render(<Harness onCloseSpy={onCloseSpy} />);
    screen.getByRole('button', { name: 'Outside action' }).focus();
    await user.keyboard('jk');
    await user.keyboard('{Escape}');
    expect(state().index).toBe(1);
    expect(state().open).toBe(true);
    expect(onCloseSpy).not.toHaveBeenCalled();
  });

  test('J, K and Escape never act while typing in an input', async () => {
    const user = userEvent.setup();
    const onCloseSpy = vi.fn();
    render(<Harness onCloseSpy={onCloseSpy} />);
    const input = screen.getByRole('searchbox', { name: 'Search roles' });
    await user.click(input);
    await user.keyboard('jk{Escape}');
    expect((input as HTMLInputElement).value).toBe('jk');
    expect(state().index).toBe(1);
    expect(state().open).toBe(true);
    expect(onCloseSpy).not.toHaveBeenCalled();
  });

  test('J, K and Escape never act while typing in a textarea, select or contenteditable', async () => {
    const user = userEvent.setup();
    const onCloseSpy = vi.fn();
    render(<Harness onCloseSpy={onCloseSpy} showTypingTargets />);

    for (const label of ['Notes', 'Stage', 'Rich notes']) {
      const target = screen.getByLabelText(label) as HTMLElement;
      target.focus();
      expect(document.activeElement).toBe(target);
      await user.keyboard('jk{Escape}');
      expect(state().index).toBe(1);
      expect(state().open).toBe(true);
    }
    expect(onCloseSpy).not.toHaveBeenCalled();
  });

  test('modified J/K shortcuts are ignored', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.keyboard('{Control>}j{/Control}');
    await user.keyboard('{Meta>}k{/Meta}');
    expect(state().index).toBe(1);
  });
});

function FocusFallbackHarness({
  hasList = true,
  activeSecond = false,
  withMainFallback = false,
}: {
  hasList?: boolean;
  activeSecond?: boolean;
  withMainFallback?: boolean;
}) {
  const [open, setOpen] = useState(true);
  const detached = useMemo(() => document.createElement('a'), []);
  return (
    <div>
      {hasList ? (
        <ul data-row-list="">
          <li data-row="">
            <a data-row-link="" href="#job-a">
              First row
            </a>
          </li>
          <li data-row="" aria-current={activeSecond ? 'true' : undefined}>
            <a data-row-link="" href="#job-b">
              Second row
            </a>
          </li>
        </ul>
      ) : null}
      {withMainFallback ? (
        <main>
          <a href="#fallback">Fallback link</a>
        </main>
      ) : null}
      {open ? (
        <Peek
          job={JOBS[0]}
          index={0}
          total={1}
          onPrev={() => {}}
          onNext={() => {}}
          onClose={() => setOpen(false)}
          returnFocusRef={{ current: detached }}
        />
      ) : null}
    </div>
  );
}

describe('Peek focus fallback when the row link is detached (backlog 81)', () => {
  test('focuses the active row link instead of the list container', async () => {
    const user = userEvent.setup();
    render(<FocusFallbackHarness activeSecond />);
    await user.click(screen.getByRole('button', { name: 'Close details' }));
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: 'Second row' }),
    );
    expect(document.activeElement?.getAttribute('data-row-list')).toBeNull();
  });

  test('falls back to the first row link when no row is active', async () => {
    const user = userEvent.setup();
    render(<FocusFallbackHarness />);
    await user.click(screen.getByRole('button', { name: 'Close details' }));
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: 'First row' }),
    );
  });

  test('never targets document.body: falls back to a link in main when no row list exists', async () => {
    const user = userEvent.setup();
    render(<FocusFallbackHarness hasList={false} withMainFallback />);
    await user.click(screen.getByRole('button', { name: 'Close details' }));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: 'Fallback link' }),
    );
  });
});

describe('Peek unavailable state', () => {
  test('shows the unavailable copy inside the panel, without a fresh dot or Apply', () => {
    const { container } = render(
      <Peek
        unavailable={{ description: 'Last checked 10 h ago.' }}
        index={0}
        total={3}
        onPrev={() => {}}
        onNext={() => {}}
        onClose={() => {}}
        returnFocusRef={{ current: null }}
      />,
    );
    const aside = screen.getByRole('complementary', { name: 'Role details' });
    expect(aside).toBeTruthy();
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: "We can't confirm this role is still open",
      }),
    ).toBeTruthy();
    expect(screen.getByText('Last checked 10 h ago.')).toBeTruthy();
    expect(screen.getByText('1 of 3')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Open posting/ })).toBeNull();
    expect(container.querySelector('[data-mark-status="fresh"]')).toBeNull();
    expect(document.activeElement).toBe(
      aside.querySelector('[data-peek-focus]'),
    );
  });
});

