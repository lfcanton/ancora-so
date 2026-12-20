// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { defaultFilters, type FilterState } from '../../../lib/filters';
import { AskField } from './AskField';
import { SAMPLE_ASK_CONTEXT } from './fixtures';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Harness({
  initialFilters = defaultFilters('Europe'),
  initialQuery = '',
  pauseMs,
  status,
  withRemoveSenior = false,
  onChange,
  onQueryChange,
  onCommit,
}: {
  initialFilters?: FilterState;
  initialQuery?: string;
  pauseMs?: number;
  status?: 'ready' | 'loading';
  withRemoveSenior?: boolean;
  onChange?: (next: FilterState) => void;
  onQueryChange?: (query: string) => void;
  onCommit?: (query: string) => void;
}) {
  const [filters, setFilters] = useState(initialFilters);
  const [query, setQuery] = useState(initialQuery);
  const [commits, setCommits] = useState(0);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <AskField
        filters={filters}
        onFiltersChange={(next) => {
          setCommits((count) => count + 1);
          onChange?.(next);
          setFilters(next);
        }}
        query={query}
        onQueryChange={(next) => {
          onQueryChange?.(next);
          setQuery(next);
        }}
        onCommit={onCommit}
        context={SAMPLE_ASK_CONTEXT}
        status={status}
        pauseMs={pauseMs}
      />
      <button type="button">Outside</button>
      {withRemoveSenior ? (
        <button
          type="button"
          onClick={() =>
            setFilters((current) => ({
              ...current,
              levels: current.levels.filter((level) => level !== 'Senior'),
            }))
          }
        >
          Remove Senior
        </button>
      ) : null}
      <output data-testid="state">{JSON.stringify({ filters, query })}</output>
      <output data-testid="commits">{commits}</output>
    </form>
  );
}

function ExternalQueryHarness({
  initialQuery = '',
  clock,
}: {
  initialQuery?: string;
  clock?: () => number;
}) {
  const [filters, setFilters] = useState(defaultFilters('Europe'));
  const [query, setQuery] = useState(initialQuery);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <AskField
        filters={filters}
        onFiltersChange={setFilters}
        query={query}
        onQueryChange={setQuery}
        context={SAMPLE_ASK_CONTEXT}
        clock={clock}
      />
      <button type="button" onClick={() => setQuery('')}>
        Reset query
      </button>
      <button type="button" onClick={() => setQuery('figma')}>
        Set query to figma
      </button>
      <output data-testid="state">{JSON.stringify({ filters, query })}</output>
    </form>
  );
}

function formInput(): HTMLInputElement {
  return screen.getByRole('searchbox', {
    name: 'Describe the role you want, or search title and company',
  }) as HTMLInputElement;
}

function state(): { filters: FilterState; query: string } {
  return JSON.parse(screen.getByTestId('state').textContent ?? '{}') as {
    filters: FilterState;
    query: string;
  };
}

function liveText(): string {
  return document.querySelector('[data-ask-live]')?.textContent ?? '';
}

function hintText(): string | null {
  const hint = document.querySelector('[data-ask-hint]');
  return hint ? hint.textContent : null;
}

describe('AskField field and placeholders', () => {
  test('renders one named search field with two CSS-selectable empty placeholders and a persistent empty live region', () => {
    render(<Harness />);
    const input = formInput();
    expect(input.type).toBe('search');
    expect(liveText()).toBe('');
    const desktop = document.querySelector('[data-ask-placeholder="desktop"]');
    const phone = document.querySelector('[data-ask-placeholder="phone"]');
    expect(desktop?.textContent).toBe(
      'Search or describe a role, like “senior UX, remote from Spain”…',
    );
    expect(phone?.textContent).toBe('Search or describe a role…');
    expect(document.querySelectorAll('[aria-live="polite"]').length).toBe(1);

    fireEvent.change(input, { target: { value: 'f' } });
    expect(document.querySelector('[data-ask-placeholder]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy();
  });

  test('typing a recognised term applies it live, sets the hint to Added and announces it', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = formInput();
    await user.click(input);
    await user.type(input, 'senior ');
    expect(state().filters.levels).toEqual(['Senior']);
    expect(state().query).toBe('');
    expect(input.value).toBe('');
    expect(hintText()).toBe('Added Level Senior');
    expect(liveText()).toBe('Added Level Senior');
  });

  test('free text only searches title and company with the prototype hint', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = formInput();
    await user.type(input, 'figma');
    expect(state().filters).toEqual(defaultFilters('Europe'));
    expect(state().query).toBe('figma');
    expect(hintText()).toBe(
      'Searching titles and companies for “figma”.',
    );
    expect(liveText()).toBe('');
  });
});

describe('AskField live loop and pause', () => {
  test('a growable term waits in the input as typed, keeps the hint empty, then resolves after the 1 s pause', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = formInput();
    await user.click(input);
    await user.type(input, 'remote');
    expect(input.value).toBe('remote');
    expect(state().query).toBe('');
    expect(state().filters.modes).toEqual([]);
    expect(hintText()).toBeNull();
    expect(liveText()).toBe('');

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1080));
    });
    expect(state().filters.modes).toEqual(['remote']);
    expect(input.value).toBe('');
    expect(liveText()).toBe('Added Work mode Remote');
  });

  test('Enter finalizes a waiting term, never submits the form and never navigates', async () => {
    const user = userEvent.setup();
    let submitted = 0;
    render(<Harness />);
    const input = formInput();
    const form = input.closest('form') as HTMLFormElement;
    form.addEventListener('submit', () => {
      submitted += 1;
    });
    await user.click(input);
    await user.type(input, 'remote');
    await user.keyboard('{Enter}');
    expect(submitted).toBe(0);
    expect(state().filters.modes).toEqual(['remote']);
    expect(input.value).toBe('');
    expect(liveText()).toBe('Added Work mode Remote');
  });

  test('blur finalizes a waiting term; Escape keeps text in jsdom (Chromium native search clears without committing)', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = formInput();
    await user.type(input, 'figma');
    // jsdom does not implement the native search input Escape-to-clear that
    // Chromium has. The component keeps the browser default and handles no
    // Escape key, so this only asserts Escape does not commit or navigate.
    await user.keyboard('{Escape}');
    expect(input.value).toBe('figma');
    expect(state().query).toBe('figma');

    await user.clear(input);
    await user.type(input, 'remote');
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(state().filters.modes).toEqual(['remote']);
  });

  test('two-letter terms wait for a delimiter or pause; "icon" never selects IC', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    let input = formInput();
    await user.type(input, 'ic');
    expect(state().filters.levels).toEqual([]);
    expect(input.value).toBe('ic');
    expect(hintText()).toBeNull();
    await user.keyboard(' ');
    expect(state().filters.levels).toEqual([
      'Junior',
      'Mid',
      'Senior',
      'Staff',
      'Principal',
    ]);
    expect(input.value).toBe('');
    cleanup();

    render(<Harness />);
    input = formInput();
    await user.type(input, 'icon');
    expect(state().filters.levels).toEqual([]);
    expect(state().query).toBe('icon');
    expect(input.value).toBe('icon');
  });

  test('plural words stay free text instead of leaving a stray "s" (backlog 68)', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = formInput();
    await user.type(input, 'service designers');
    expect(state().filters.roles).toEqual([]);
    expect(state().query).toBe('service designers');
    expect(input.value).toBe('service designers');

    cleanup();
    render(<Harness />);
    const pluralInput = formInput();
    await user.type(pluralInput, 'seniors');
    expect(state().filters.levels).toEqual([]);
    expect(state().query).toBe('seniors');

    cleanup();
    render(<Harness />);
    const cityInput = formInput();
    await user.type(cityInput, 'berlins');
    expect(state().filters.cities).toEqual([]);
    expect(state().query).toBe('berlins');
  });

  test('keeps the caret when typing in the middle of free text', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = formInput();
    await user.type(input, 'figma ux');
    await user.keyboard('{ArrowLeft}');
    await user.keyboard('ab');
    expect(input.value).toBe('figma uabx');
    expect(state().query).toBe('figma uabx');
  });

  test('a phrase naming the current region drops stop words on the live path (backlog 66)', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = formInput();
    await user.type(input, 'europe jobs');
    await user.keyboard('{Enter}');
    expect(state().query).toBe('');
    expect(input.value).toBe('');

    cleanup();
    render(<Harness initialFilters={defaultFilters('all')} />);
    const inputAll = formInput();
    await user.type(inputAll, 'europe jobs');
    await user.keyboard('{Enter}');
    expect(state().filters.region).toBe('Europe');
    expect(state().query).toBe('');
  });

  test('the flagship phrase typed key by key ends with Senior and Remote from Spain', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = formInput();
    await user.type(input, 'senior ux remote from spain');
    expect(state().filters.levels).toEqual(['Senior']);
    expect(state().filters.modes).toEqual(['remote']);
    expect(state().filters.remoteFrom).toEqual(['Spain']);
    expect(state().query).toBe('ux');
    expect(input.value).toBe('ux');
  });

  test('the pause keeps the trailing typed space for all four sequences (10a-1)', async () => {
    const user = userEvent.setup();
    const waitPastPause = async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
    };
    render(<Harness pauseMs={200} />);
    let input = formInput();
    await user.click(input);
    await user.type(input, 'figma ');
    await waitPastPause();
    expect(input.value).toBe('figma ');
    expect(input.selectionStart).toBe('figma '.length);
    await user.type(input, 'design');
    expect(input.value).toBe('figma design');
    cleanup();

    render(<Harness pauseMs={200} />);
    input = formInput();
    await user.click(input);
    await user.type(input, 'figma in ');
    await waitPastPause();
    expect(input.value).toBe('figma in ');
    await user.type(input, 'berlin');
    expect(input.value).toBe('figma in berlin');
    cleanup();

    render(<Harness pauseMs={200} />);
    input = formInput();
    await user.click(input);
    await user.type(input, 'senior ux ');
    expect(state().filters.levels).toEqual(['Senior']);
    expect(input.value).toBe('ux ');
    await waitPastPause();
    expect(input.value).toBe('ux ');
    await user.type(input, 'designer');
    expect(input.value).toBe('ux designer');
    cleanup();

    render(<Harness pauseMs={200} />);
    input = formInput();
    await user.click(input);
    await user.type(input, 'remote from ');
    await waitPastPause();
    expect(input.value).toBe('remote from ');
    await user.type(input, 'spain');
    expect(state().filters.modes).toEqual(['remote']);
    expect(state().filters.remoteFrom).toEqual(['Spain']);
    expect(input.value).toBe('');
  });

  test('keeps typed casing and accents in the draft and the free text', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = formInput();
    await user.type(input, 'München');
    expect(input.value).toBe('München');
    expect(state().query).toBe('München');
    await user.clear(input);
    await user.type(input, 'senior München ');
    expect(state().filters.levels).toEqual(['Senior']);
    expect(input.value).toBe('München ');
    expect(state().query).toBe('München ');
  });
});

describe('AskField Clear, blur and announcements', () => {
  test('Clear removes pending text without committing it; Tab then Enter on Clear does too', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = formInput();
    await user.type(input, 'remote from spa');
    expect(state().filters.modes).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(input.value).toBe('');
    expect(state().filters.modes).toEqual([]);
    expect(state().filters.remoteFrom).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(state().filters.modes).toEqual([]);

    await user.type(input, 'remote from spa');
    await user.tab();
    const clear = screen.getByRole('button', { name: 'Clear' });
    expect(document.activeElement).toBe(clear);
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('');
    expect(state().filters.modes).toEqual([]);
  });

  test('an outside blur commits a pending term exactly once; Clear commits nothing', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = formInput();
    await user.type(input, 'remote');
    expect(screen.getByTestId('commits').textContent).toBe('0');
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(screen.getByTestId('commits').textContent).toBe('1');
    expect(state().filters.modes).toEqual(['remote']);

    cleanup();
    render(<Harness />);
    const input2 = formInput();
    await user.type(input2, 'remote');
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByTestId('commits').textContent).toBe('0');
    expect(state().filters.modes).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(screen.getByTestId('commits').textContent).toBe('0');
  });

  test('the live region is persistent and throttled to at most once per 500 ms', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = formInput();
    await user.type(input, 'senior ');
    expect(liveText()).toBe('Added Level Senior');

    await user.type(input, 'berlin ');
    expect(liveText()).toBe('Added Level Senior');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 560));
    });
    expect(liveText()).toBe('Added City Berlin');
  });

  test('a repeated addition of the same text changes the live region again (10a-2)', async () => {
    const user = userEvent.setup();
    render(<Harness withRemoveSenior />);
    const input = formInput();
    const region = document.querySelector('[data-ask-live]') as HTMLElement;
    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      seen.push(region.textContent ?? '');
    });
    observer.observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });

    await user.type(input, 'senior ');
    expect(liveText()).toBe('Added Level Senior');
    await user.click(screen.getByRole('button', { name: 'Remove Senior' }));
    await user.click(input);
    await user.type(input, 'senior ');
    expect(state().filters.levels).toEqual(['Senior']);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    observer.disconnect();

    expect(liveText()).toBe('Added Level Senior');
    expect(seen).toContain('');
    expect(seen[seen.length - 1]).toBe('Added Level Senior');
  });

  test('IME composition does not parse or rewrite the input value; one parse on compositionend (10a-3)', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = formInput();
    await user.click(input);
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'remote from spain ' } });
    expect(input.value).toBe('remote from spain ');
    expect(state().filters.modes).toEqual([]);
    expect(state().filters.remoteFrom).toEqual([]);
    expect(state().query).toBe('');
    expect(liveText()).toBe('');

    fireEvent.compositionEnd(input);
    expect(state().filters.modes).toEqual(['remote']);
    expect(state().filters.remoteFrom).toEqual(['Spain']);
    expect(input.value).toBe('');
  });

  test('loading status marks the field busy with a quiet affordance and leaves the hint and Clear usable (10a-5)', async () => {
    const user = userEvent.setup();
    render(<Harness status="loading" />);
    const input = formInput();
    expect(input.getAttribute('aria-busy')).toBe('true');
    expect(document.querySelector('[data-ask-busy]')).not.toBeNull();
    await user.type(input, 'figma');
    expect(hintText()).toBe('Searching titles and companies for “figma”.');
    expect(hintText()).not.toContain('Loading');
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(input.value).toBe('');
    expect(state().query).toBe('');
    cleanup();

    render(<Harness />);
    expect(formInput().getAttribute('aria-busy')).toBeNull();
    expect(document.querySelector('[data-ask-busy]')).toBeNull();
  });

  test('a late parent echo does not overwrite newer typing (10b-8)', async () => {
    const user = userEvent.setup({ delay: 25 });
    function LateEchoHarness({
      delay,
      trim,
    }: {
      delay: number;
      trim?: boolean;
    }) {
      const [filters, setFilters] = useState(defaultFilters('Europe'));
      const [query, setQuery] = useState('');
      return (
        <form
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          <AskField
            filters={filters}
            onFiltersChange={setFilters}
            query={query}
            onQueryChange={(next) =>
              window.setTimeout(
                () => setQuery(trim ? next.trimEnd() : next),
                delay,
              )
            }
            context={SAMPLE_ASK_CONTEXT}
          />
          <output data-testid="echo-query">{query}</output>
        </form>
      );
    }

    render(<LateEchoHarness delay={30} />);
    let input = formInput();
    await user.click(input);
    await user.type(input, 'figma design');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 180));
    });
    expect(input.value).toBe('figma design');
    cleanup();

    render(<LateEchoHarness delay={30} trim />);
    input = formInput();
    await user.click(input);
    await user.type(input, 'figma ');
    await user.type(input, 'design');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 180));
    });
    expect(input.value).toBe('figma design');
  });

  test('an external query reset while focused is adopted after the echo window when the field started empty (10bR-1)', async () => {
    const user = userEvent.setup();
    let now = 0;
    render(<ExternalQueryHarness clock={() => now} />);
    const input = formInput();
    await user.click(input);
    await user.type(input, 'figma');
    expect(input.value).toBe('figma');
    expect(state().query).toBe('figma');
    expect(document.activeElement).toBe(input);

    now += 2000;
    fireEvent.click(screen.getByRole('button', { name: 'Reset query' }));
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('');
    expect(state().query).toBe('');
  });

  test('an external query reset while focused is adopted after the echo window after Clear (10bR-1)', async () => {
    const user = userEvent.setup();
    let now = 0;
    render(<ExternalQueryHarness clock={() => now} />);
    const input = formInput();
    await user.click(input);
    await user.type(input, 'figma');
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(input.value).toBe('');
    await user.click(input);
    await user.type(input, 'figma');
    expect(input.value).toBe('figma');
    expect(state().query).toBe('figma');
    expect(document.activeElement).toBe(input);

    now += 2000;
    fireEvent.click(screen.getByRole('button', { name: 'Reset query' }));
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('');
    expect(state().query).toBe('');
  });

  test('an echo older than the echo window is adopted as an external change (10bR-1)', async () => {
    const user = userEvent.setup();
    let now = 0;
    render(<ExternalQueryHarness clock={() => now} />);
    const input = formInput();
    await user.click(input);
    await user.type(input, 'figma uabx');
    expect(input.value).toBe('figma uabx');
    expect(state().query).toBe('figma uabx');

    now += 2000;
    fireEvent.click(screen.getByRole('button', { name: 'Set query to figma' }));
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('figma');
    expect(state().query).toBe('figma');
  });

  test('external query reset updates the input and clears transient state', async () => {
    const { rerender } = render(
      <AskField
        filters={defaultFilters('Europe')}
        onFiltersChange={() => {}}
        query="figma"
        onQueryChange={() => {}}
        context={SAMPLE_ASK_CONTEXT}
      />,
    );
    const input = formInput();
    expect(input.value).toBe('figma');
    rerender(
      <AskField
        filters={defaultFilters('Europe')}
        onFiltersChange={() => {}}
        query=""
        onQueryChange={() => {}}
        context={SAMPLE_ASK_CONTEXT}
      />,
    );
    expect(input.value).toBe('');
  });
});


describe('AskField onCommit', () => {
  test('Enter commits the typed query exactly once, and a later blur is not a second commit', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    const input = formInput();
    await user.type(input, 'zzdesigner');
    expect(onCommit).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenLastCalledWith('zzdesigner');

    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  test('blur by clicking elsewhere commits when the text changed', async () => {
    const user = userEvent.setup();
    const outsideCommit = vi.fn();
    render(<Harness onCommit={outsideCommit} />);
    await user.type(formInput(), 'figma');
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(outsideCommit).toHaveBeenCalledTimes(1);
    expect(outsideCommit).toHaveBeenCalledWith('figma');
  });

  test('a blur event commits when the text changed since the last commit', async () => {
    const user = userEvent.setup();
    const blurCommit = vi.fn();
    render(<Harness onCommit={blurCommit} />);
    const input = formInput();
    await user.type(input, 'zzdesigner');
    fireEvent.blur(input);
    expect(blurCommit).toHaveBeenCalledTimes(1);
    expect(blurCommit).toHaveBeenCalledWith('zzdesigner');
  });

  test('accepting a parser chip commits once and blur afterwards does not commit again', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    const input = formInput();
    await user.type(input, 'senior ');
    expect(state().filters.levels).toEqual(['Senior']);
    expect(onCommit).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  test('never commits during IME composition (Enter or blur)', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    const input = formInput();
    await user.click(input);
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'diseñador' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
  });
});
