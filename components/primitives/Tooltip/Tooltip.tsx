'use client';

import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEventHandler,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

export const TOOLTIP_DELAY_MS = 300;
/** Grace period that lets the pointer cross the gap from trigger to bubble. */
export const TOOLTIP_CLOSE_DELAY_MS = 120;

const VIEWPORT_MARGIN = 8;
const GAP = 6;

type TriggerProps = {
  'aria-describedby'?: string;
  'aria-label'?: string;
};

type Placement = 'top' | 'bottom';

interface Position {
  left: number;
  top: number;
  placement: Placement;
}

const useIsoLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const subscribeNoop = () => () => {};
const getClientMounted = () => true;
const getServerMounted = () => false;

export function tooltipRepeatsLabel(content: ReactNode, triggerLabel: string | undefined): boolean {
  return typeof content === 'string' && content === triggerLabel;
}

function matchesFocusVisible(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  try {
    return target.matches(':focus-visible');
  } catch {
    // Environments without :focus-visible support keep keyboard focus working.
    return true;
  }
}

export interface TooltipProps {
  /** Short label that names the control wrapped by the tooltip, or one explanation sentence. */
  content: ReactNode;
  /** The single focusable trigger (for example an icon-only Button). */
  children: ReactElement;
  /** Hover delay in milliseconds; keyboard focus shows it at once. */
  delay?: number;
}

export function Tooltip({ content, children, delay = TOOLTIP_DELAY_MS }: TooltipProps) {
  const [open, setOpen] = useState(false);
  // False on the server and during hydration; the portal mounts only after.
  const mounted = useSyncExternalStore(
    subscribeNoop,
    getClientMounted,
    getServerMounted,
  );
  const [position, setPosition] = useState<Position>({
    left: 0,
    top: 0,
    placement: 'top',
  });
  const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);
  const interaction = useRef({
    trigger: false,
    bubble: false,
    focus: false,
    suppressed: false,
  });
  const reactId = useId();
  const tooltipId = `tooltip-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const clearShowTimer = () => {
    if (showTimer.current !== null) {
      clearTimeout(showTimer.current);
      showTimer.current = null;
    }
  };

  const clearHideTimer = () => {
    if (hideTimer.current !== null) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  };

  const dismiss = () => {
    clearShowTimer();
    clearHideTimer();
    interaction.current.bubble = false;
    setOpen(false);
  };

  useEffect(() => {
    return () => {
      if (showTimer.current !== null) clearTimeout(showTimer.current);
      if (hideTimer.current !== null) clearTimeout(hideTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (showTimer.current !== null) {
          clearShowTimer();
        }
        if (hideTimer.current !== null) {
          clearHideTimer();
        }
        interaction.current.bubble = false;
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  // Backlog 49: cap the bubble width and keep it inside the viewport by
  // shifting it horizontally and flipping it below when there is no room above.
  // The bubble lives in a body portal with fixed positioning, so sticky bars
  // and overflow-hidden ancestors never clip it; scroll and resize updates are
  // coalesced into one requestAnimationFrame to avoid layout thrash.
  useIsoLayoutEffect(() => {
    if (!open) return undefined;
    const update = () => {
      const trigger = triggerRef.current;
      const bubble = bubbleRef.current;
      if (!trigger || !bubble) return;
      const triggerRect = trigger.getBoundingClientRect();
      const bubbleRect = bubble.getBoundingClientRect();
      if (bubbleRect.width === 0 && bubbleRect.height === 0) return;
      const viewportWidth =
        document.documentElement.clientWidth || window.innerWidth;
      const viewportHeight =
        document.documentElement.clientHeight || window.innerHeight;
      const centeredLeft =
        triggerRect.left + triggerRect.width / 2 - bubbleRect.width / 2;
      const maxLeft = Math.max(
        VIEWPORT_MARGIN,
        viewportWidth - VIEWPORT_MARGIN - bubbleRect.width,
      );
      const clampedLeft = Math.min(
        Math.max(centeredLeft, VIEWPORT_MARGIN),
        maxLeft,
      );
      const spaceAbove = triggerRect.top - VIEWPORT_MARGIN;
      const spaceBelow = viewportHeight - triggerRect.bottom - VIEWPORT_MARGIN;
      const placement: Placement =
        spaceAbove < bubbleRect.height + GAP && spaceBelow > spaceAbove
          ? 'bottom'
          : 'top';
      const top =
        placement === 'bottom'
          ? triggerRect.bottom + GAP
          : triggerRect.top - GAP - bubbleRect.height;
      setPosition((current) =>
        current.left === clampedLeft &&
        current.top === top &&
        current.placement === placement
          ? current
          : { left: clampedLeft, top, placement },
      );
    };
    let frame: number | null = null;
    const scheduleUpdate = () => {
      if (typeof requestAnimationFrame !== 'function') {
        update();
        return;
      }
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        update();
      });
    };
    update();
    window.addEventListener('resize', scheduleUpdate);
    window.addEventListener('scroll', scheduleUpdate, true);
    return () => {
      window.removeEventListener('resize', scheduleUpdate);
      window.removeEventListener('scroll', scheduleUpdate, true);
      if (frame !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frame);
      }
    };
  }, [open, content]);

  if (!isValidElement(children)) return children;

  const trigger = children as ReactElement<TriggerProps>;
  const existingDescription = trigger.props['aria-describedby'];
  const repeatsLabel = tooltipRepeatsLabel(content, trigger.props['aria-label']);
  const describedBy = open && !repeatsLabel
    ? [existingDescription, tooltipId].filter(Boolean).join(' ')
    : existingDescription;

  const cloned = cloneElement(trigger, {
    'aria-describedby': describedBy || undefined,
  });

  const scheduleHide = () => {
    clearHideTimer();
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null;
      const state = interaction.current;
      if (!state.trigger && !state.bubble && !state.focus) setOpen(false);
    }, TOOLTIP_CLOSE_DELAY_MS);
  };

  const handleTriggerEnter = () => {
    interaction.current.trigger = true;
    clearHideTimer();
    if (interaction.current.suppressed) return;
    if (open) return;
    clearShowTimer();
    if (delay <= 0) {
      setOpen(true);
      return;
    }
    showTimer.current = setTimeout(() => {
      showTimer.current = null;
      setOpen(true);
    }, delay);
  };

  const handleTriggerLeave = () => {
    interaction.current.trigger = false;
    interaction.current.suppressed = false;
    clearShowTimer();
    if (interaction.current.focus || interaction.current.bubble) return;
    scheduleHide();
  };

  const handleTriggerPress = () => {
    if (interaction.current.trigger) interaction.current.suppressed = true;
    interaction.current.focus = false;
    dismiss();
  };

  const handleBubbleEnter = () => {
    interaction.current.bubble = true;
    clearHideTimer();
    setOpen(true);
  };

  const handleBubbleLeave = () => {
    interaction.current.bubble = false;
    if (interaction.current.focus || interaction.current.trigger) return;
    scheduleHide();
  };

  const handleFocus = (event: ReactFocusEvent<HTMLSpanElement>) => {
    if (!matchesFocusVisible(event.target)) return;
    interaction.current.focus = true;
    clearShowTimer();
    clearHideTimer();
    setOpen(true);
  };

  const handleBlur = () => {
    interaction.current.focus = false;
    clearShowTimer();
    clearHideTimer();
    if (interaction.current.trigger || interaction.current.bubble) return;
    setOpen(false);
  };

  const handleKeyDown: KeyboardEventHandler<HTMLSpanElement> = (event) => {
    if (event.key === 'Escape') dismiss();
  };

  const bubbleStyle: CSSProperties = {
    position: 'fixed',
    left: position.left,
    top: position.top,
    margin: 0,
    transform: 'none',
  };

  const bubble = (
    <span
      ref={bubbleRef}
      id={tooltipId}
      role="tooltip"
      data-tooltip-bubble=""
      data-placement={position.placement}
      style={bubbleStyle}
      onMouseEnter={handleBubbleEnter}
      onMouseLeave={handleBubbleLeave}
      className="jb:fixed jb:z-(--jb-z-index-tooltip) jb:w-max jb:max-w-[min(calc(var(--jb-col-xl)+var(--jb-spacing-32)*2),calc(100vw-var(--jb-spacing-32)))] jb:whitespace-normal jb:rounded-tooltip jb:border jb:border-border-float jb:bg-surface-raised jb:px-8 jb:py-4 jb:text-left jb:text-xs jb:font-medium jb:text-text-primary jb:shadow-float"
    >
      {content}
    </span>
  );

  return (
    <span
      className="jb:relative jb:inline-flex"
      onFocus={handleFocus}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    >
      <span
        ref={triggerRef}
        className="jb:inline-flex"
        onMouseEnter={handleTriggerEnter}
        onMouseLeave={handleTriggerLeave}
        onPointerDown={handleTriggerPress}
        onClick={handleTriggerPress}
      >
        {cloned}
      </span>
      {open && mounted && typeof document !== 'undefined'
        ? createPortal(bubble, document.body)
        : null}
    </span>
  );
}
