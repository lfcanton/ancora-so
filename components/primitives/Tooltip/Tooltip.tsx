'use client';

import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEventHandler,
  type ReactElement,
  type ReactNode,
} from 'react';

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
  shiftX: number;
  placement: Placement;
}

const useIsoLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export function tooltipRepeatsLabel(content: ReactNode, triggerLabel: string | undefined): boolean {
  return typeof content === 'string' && content === triggerLabel;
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
  const [position, setPosition] = useState<Position>({ shiftX: 0, placement: 'top' });
  const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);
  const interaction = useRef({ trigger: false, bubble: false, focus: false });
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
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  // Backlog 49: cap the bubble width and keep it inside the viewport by
  // shifting it horizontally and flipping it below when there is no room above.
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
      setPosition({
        shiftX: clampedLeft - centeredLeft,
        placement,
      });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open]);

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
    clearShowTimer();
    if (interaction.current.focus || interaction.current.bubble) return;
    scheduleHide();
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

  const handleFocus = () => {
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

  const bubbleStyle = {
    '--jb-tooltip-shift': `${position.shiftX}px`,
  } as CSSProperties;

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
      >
        {cloned}
      </span>
      {open ? (
        <span
          ref={bubbleRef}
          id={tooltipId}
          role="tooltip"
          data-tooltip-bubble=""
          data-placement={position.placement}
          style={bubbleStyle}
          onMouseEnter={handleBubbleEnter}
          onMouseLeave={handleBubbleLeave}
          className="jb:absolute jb:bottom-full jb:left-1/2 jb:z-(--jb-z-index-tooltip) jb:mb-6 jb:w-max jb:max-w-[min(calc(var(--jb-col-xl)+var(--jb-spacing-32)*2),calc(100vw-var(--jb-spacing-32)))] jb:whitespace-normal jb:rounded-tooltip jb:border jb:border-border-float jb:bg-surface-raised jb:px-8 jb:py-4 jb:text-left jb:text-xs jb:font-medium jb:text-text-primary jb:shadow-float"
        >
          {content}
        </span>
      ) : null}
    </span>
  );
}
