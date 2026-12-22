// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { FULL_JOB } from '../FactsBody/fixtures';
import { Peek } from '../Peek';
import { AppShell } from './AppShell';

afterEach(() => {
  cleanup();
});

function Header() {
  return <header data-testid="header">Header</header>;
}

describe('AppShell', () => {
  test('renders the header, rail aside, content wrapper and peek aside landmarks', () => {
    render(
      <AppShell
        header={<Header />}
        rail={<div>Filter controls</div>}
        peek={<div>Role facts</div>}
      >
        <main data-testid="content-main">List</main>
      </AppShell>,
    );

    expect(screen.getByRole('banner')).toBeTruthy();
    const rail = screen.getByRole('complementary', { name: 'Filters' });
    expect(rail.id).toBe('filters');
    expect(rail.textContent).toContain('Filter controls');

    const peek = screen.getByRole('complementary', { name: 'Role details' });
    expect(peek.textContent).toContain('Role facts');

    const main = screen.getByRole('main');
    expect(main.getAttribute('data-testid')).toBe('content-main');
    expect(main.parentElement?.tagName).toBe('DIV');
    expect(main.parentElement?.getAttribute('data-app-shell-content')).not.toBeNull();
  });

  test('uses the rail id prop so the header toggle can control the aside', () => {
    render(
      <AppShell
        header={<Header />}
        rail={<div>Filters</div>}
        railId="rail-panel"
      >
        <main>List</main>
      </AppShell>,
    );
    expect(
      screen.getByRole('complementary', { name: 'Filters' }).id,
    ).toBe('rail-panel');
  });

  test('renders no rail column when rail is null or railOpen is false', () => {
    const { rerender } = render(
      <AppShell header={<Header />} rail={null}>
        <main>List</main>
      </AppShell>,
    );
    expect(screen.queryByRole('complementary', { name: 'Filters' })).toBeNull();

    rerender(
      <AppShell header={<Header />} rail={<div>Filters</div>} railOpen={false}>
        <main>List</main>
      </AppShell>,
    );
    expect(screen.queryByRole('complementary', { name: 'Filters' })).toBeNull();
  });

  test('does not wrap a peek that renders its own aside landmark', () => {
    render(
      <AppShell
        header={<Header />}
        peek={
          <aside aria-label="Role details" data-own-aside="">
            Own panel
          </aside>
        }
      >
        <main>List</main>
      </AppShell>,
    );

    const asides = document.querySelectorAll('aside');
    expect(asides).toHaveLength(1);
    expect(asides[0].getAttribute('data-own-aside')).not.toBeNull();
    expect(document.querySelector('aside aside')).toBeNull();
    expect(
      screen.getByRole('complementary', { name: 'Role details' }).textContent,
    ).toContain('Own panel');
  });

  test('does not wrap Peek in another landmark', () => {
    render(
      <AppShell
        header={<Header />}
        peek={
          <Peek
            job={FULL_JOB}
            index={0}
            total={1}
            onPrev={() => {}}
            onNext={() => {}}
            onClose={() => {}}
            returnFocusRef={{ current: null }}
          />
        }
      >
        <main>List</main>
      </AppShell>,
    );

    const asides = document.querySelectorAll('aside');
    expect(asides).toHaveLength(1);
    expect(asides[0].getAttribute('aria-label')).toBe('Role details');
    expect(document.querySelector('aside aside')).toBeNull();
  });

  test('peekLandmark="own" does not wrap a wrapper component around Peek', () => {
    function WrappedPeek() {
      return (
        <Peek
          job={FULL_JOB}
          index={0}
          total={1}
          onPrev={() => {}}
          onNext={() => {}}
          onClose={() => {}}
          returnFocusRef={{ current: null }}
        />
      );
    }

    render(
      <AppShell header={<Header />} peek={<WrappedPeek />} peekLandmark="own">
        <main>List</main>
      </AppShell>,
    );

    const asides = document.querySelectorAll('aside');
    expect(asides).toHaveLength(1);
    expect(asides[0].getAttribute('aria-label')).toBe('Role details');
    expect(asides[0].hasAttribute('data-peek')).toBe(true);
    expect(document.querySelector('aside aside')).toBeNull();
  });

  test('renders an optional footer after the grid inside the shell, outside every landmark', () => {
    const { container } = render(
      <AppShell
        header={<Header />}
        rail={<div>Filter controls</div>}
        peek={<div>Role facts</div>}
        footer={<footer data-testid="page-footer">About Privacy</footer>}
      >
        <main>List</main>
      </AppShell>,
    );
    const shell = container.querySelector('[data-app-shell]');
    const grid = container.querySelector('[data-app-shell-grid]');
    const footer = screen.getByRole('contentinfo');
    expect(footer.getAttribute('data-testid')).toBe('page-footer');
    expect(shell?.lastElementChild).toBe(footer);
    expect(footer.previousElementSibling).toBe(grid);
    expect(footer.closest('main')).toBeNull();
    expect(footer.closest('aside')).toBeNull();
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
  });

  test('peekLandmark="wrap" wraps the peek in the Role details landmark', () => {
    render(
      <AppShell
        header={<Header />}
        peek={
          <aside aria-label="Role details" data-own-aside="">
            Own panel
          </aside>
        }
        peekLandmark="wrap"
      >
        <main>List</main>
      </AppShell>,
    );

    const asides = document.querySelectorAll('aside');
    expect(asides).toHaveLength(2);
    expect(asides[0].getAttribute('data-own-aside')).toBeNull();
    expect(asides[0].hasAttribute('data-app-shell-peek')).toBe(true);
    expect(asides[1].getAttribute('data-own-aside')).not.toBeNull();
  });
});
