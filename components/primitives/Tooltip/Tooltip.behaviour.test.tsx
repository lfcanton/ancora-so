// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Tooltip } from './Tooltip';

const originalMatches = Element.prototype.matches;

function stubFocusVisible(result: boolean) {
  Element.prototype.matches = function matches(
    this: Element,
    selector: string,
  ) {
    if (selector === ':focus-visible') return result;
    return originalMatches.call(this, selector);
  } as unknown as typeof Element.prototype.matches;
}

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

afterEach(() => {
  Element.prototype.matches = originalMatches;
  cleanup();
  vi.restoreAllMocks();
});

function renderTooltip(content = 'Email alerts', delay?: number) {
  return render(
    <Tooltip content={content} delay={delay}>
      <button type="button" aria-label="Email alerts">
        bell
      </button>
    </Tooltip>,
  );
}

describe('Tooltip behaviour', () => {
  test('focus opens the bubble only for :focus-visible (keyboard) focus, never for mouse focus', () => {
    renderTooltip();
    const button = screen.getByRole('button', { name: 'Email alerts' });

    stubFocusVisible(false);
    act(() => {
      button.focus();
    });
    expect(document.activeElement).toBe(button);
    expect(screen.queryByRole('tooltip')).toBeNull();

    act(() => {
      button.blur();
    });
    stubFocusVisible(true);
    act(() => {
      button.focus();
    });
    expect(screen.getByRole('tooltip').textContent).toBe('Email alerts');
  });

  test('pointerdown dismisses the bubble and the next hover enter reopens it', async () => {
    const user = userEvent.setup();
    stubFocusVisible(false);
    renderTooltip('More filters', 0);
    const button = screen.getByRole('button', { name: 'Email alerts' });

    await user.hover(button);
    expect(screen.getByRole('tooltip').textContent).toBe('More filters');

    await user.pointer({ keys: '[MouseLeft>]', target: button });
    expect(screen.queryByRole('tooltip')).toBeNull();
    await user.pointer({ keys: '[/MouseLeft]', target: button });
    expect(screen.queryByRole('tooltip')).toBeNull();

    // While the pointer stays away it does not reopen on its own.
    await user.unhover(button);
    expect(screen.queryByRole('tooltip')).toBeNull();

    await user.hover(button);
    expect(screen.getByRole('tooltip').textContent).toBe('More filters');
  });

  test('click on the trigger dismisses a keyboard-opened bubble', async () => {
    const user = userEvent.setup();
    stubFocusVisible(true);
    renderTooltip();
    const button = screen.getByRole('button', { name: 'Email alerts' });

    await user.tab();
    expect(screen.getByRole('tooltip').textContent).toBe('Email alerts');

    fireEvent.click(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  test('keyboard Tab shows the bubble at once and Escape dismisses it', async () => {
    const user = userEvent.setup();
    stubFocusVisible(true);
    renderTooltip();
    const button = screen.getByRole('button', { name: 'Email alerts' });

    await user.tab();
    expect(document.activeElement).toBe(button);
    expect(screen.getByRole('tooltip').textContent).toBe('Email alerts');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  test('renders the bubble in a portal on body with fixed positioning, not inside the trigger', async () => {
    const user = userEvent.setup();
    stubFocusVisible(true);
    const { container } = renderTooltip('More filters');

    await user.tab();
    const button = screen.getByRole('button', { name: 'Email alerts' });
    const bubble = screen.getByRole('tooltip');

    expect(container.contains(button)).toBe(true);
    expect(container.contains(bubble)).toBe(false);
    expect(bubble.parentElement).toBe(document.body);
    expect(bubble.style.position).toBe('fixed');
    expect(button.getAttribute('aria-describedby')).toBe(bubble.id);
    expect(bubble.id).not.toBe('');
  });

  test('positions the fixed bubble from the trigger rect and updates it on scroll and resize', async () => {
    const user = userEvent.setup();
    stubFocusVisible(true);
    const originalRaf = globalThis.requestAnimationFrame;
    const originalCancel = globalThis.cancelAnimationFrame;
    const frames: FrameRequestCallback[] = [];
    globalThis.requestAnimationFrame = (callback) => {
      frames.push(callback);
      return frames.length;
    };
    globalThis.cancelAnimationFrame = () => {};

    try {
      renderTooltip();
      const button = screen.getByRole('button', { name: 'Email alerts' });
      const triggerWrapper = button.parentElement as HTMLElement;
      let triggerRect = makeRect(400, 500, 28, 28);
      const bubbleRect = makeRect(0, 0, 100, 26);
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
        function getBoundingClientRect(this: HTMLElement) {
          if (this.hasAttribute('data-tooltip-bubble')) return bubbleRect;
          if (this === triggerWrapper) return triggerRect;
          return makeRect(0, 0, 0, 0);
        },
      );

      await user.tab();
      const bubble = screen.getByRole('tooltip');
      expect(bubble.style.left).toBe('364px');
      expect(bubble.style.top).toBe('468px');
      expect(bubble.getAttribute('data-placement')).toBe('top');

      triggerRect = makeRect(20, 10, 28, 28);
      await act(async () => {
        window.dispatchEvent(new Event('scroll'));
        window.dispatchEvent(new Event('resize'));
      });
      expect(frames).toHaveLength(1);
      await act(async () => {
        const callback = frames.shift();
        callback?.(16);
      });

      expect(bubble.style.left).toBe('8px');
      expect(bubble.style.top).toBe('44px');
      expect(bubble.getAttribute('data-placement')).toBe('bottom');
    } finally {
      globalThis.requestAnimationFrame = originalRaf;
      globalThis.cancelAnimationFrame = originalCancel;
    }
  });
});
