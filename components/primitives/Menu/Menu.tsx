'use client';

import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type RefCallback,
} from 'react';
import { createPortal } from 'react-dom';
import { Count } from '../Count';
import { Field } from '../Field';
import { Icon } from '../Icon/Icon';
import { Row } from '../Row';
import { FOCUS_VISIBLE_RING } from '../focusRing';

export interface MenuItem {
  value: string;
  label: string;
  count?: number;
  disabled?: boolean;
  /** Shown only while the menu search has a query (for example countries outside the chosen region). */
  searchOnly?: boolean;
}

type MenuGroupBase = {
  /** Stable key for controlled/uncontrolled state; defaults to the index. */
  key?: string;
  /** Visual heading above the group (for example "Region"). */
  heading?: string;
  /** Accessible name for the group; defaults to the heading, then the Menu label. */
  label?: string;
  items: MenuItem[];
  /** Catalogue-only uncontrolled initial selection. */
  defaultValue?: string;
};

export type MenuGroup =
  | (MenuGroupBase & {
      selection?: 'single';
      value?: string;
      onChange?: (value: string) => void;
    })
  | (Omit<MenuGroupBase, 'defaultValue'> & {
      selection: 'multiple';
      value?: string[];
      defaultValue?: string[];
      onChange?: (value: string[]) => void;
    });

type MenuBaseProps = {
  /** Accessible name for the menu list. */
  label: string;
  /** The Field as="select" trigger (or any button). Menu wires the disclosure attributes. */
  trigger: ReactElement;
  /** Optional sm search Field at the top of the menu. */
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  /** Render the options in place in the flow (no portal), for use inside a sheet. */
  inline?: boolean;
  className?: string;
};

type FlatSingleMenuProps = MenuBaseProps & {
  items: MenuItem[];
  selection?: 'single';
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  groups?: never;
};

type FlatMultipleMenuProps = MenuBaseProps & {
  items: MenuItem[];
  selection: 'multiple';
  value?: string[];
  defaultValue?: string[];
  onChange?: (value: string[]) => void;
  groups?: never;
};

type GroupedMenuProps = MenuBaseProps & {
  /** Mixed sections in one menu, for example Region radios followed by Country checkboxes. */
  groups: MenuGroup[];
  items?: never;
  selection?: never;
  value?: never;
  defaultValue?: never;
  onChange?: never;
};

export type MenuProps = FlatSingleMenuProps | FlatMultipleMenuProps | GroupedMenuProps;

interface NormalizedGroup {
  key: string;
  heading?: string;
  label?: string;
  selection: 'single' | 'multiple';
  items: MenuItem[];
  value?: string | string[];
  defaultValue?: string | string[];
  onChange?: (value: string | string[]) => void;
}

interface MenuEntry {
  key: string;
  group: NormalizedGroup;
  groupIndex: number;
  item: MenuItem;
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function itemAccessibleName(item: MenuItem): string {
  return item.count !== undefined ? `${item.label}, ${item.count}` : item.label;
}

function isInteractiveTarget(target: Node): boolean {
  if (!(target instanceof Element)) return false;
  const control = target.closest<HTMLElement>(
    [
      'a[href]',
      'button:not(:disabled)',
      'input:not(:disabled)',
      'select:not(:disabled)',
      'textarea:not(:disabled)',
      'summary',
      '[contenteditable="true"]',
      '[tabindex]:not([tabindex="-1"])',
    ].join(', '),
  );
  if (!control) return false;
  return !control.matches(':disabled');
}

function normalizeGroups(props: MenuProps): NormalizedGroup[] {
  if ('groups' in props && Array.isArray(props.groups)) {
    return props.groups.map((group, index) => ({
      key: group.key ?? `group-${index}`,
      heading: group.heading,
      label: group.label,
      selection: group.selection ?? 'single',
      items: group.items,
      value: group.value as string | string[] | undefined,
      defaultValue: group.defaultValue as string | string[] | undefined,
      onChange: group.onChange as ((value: string | string[]) => void) | undefined,
    }));
  }
  const flat = props as FlatSingleMenuProps | FlatMultipleMenuProps;
  return [
    {
      key: 'default',
      selection: flat.selection ?? 'single',
      items: flat.items,
      value: flat.value as string | string[] | undefined,
      defaultValue: flat.defaultValue as string | string[] | undefined,
      onChange: flat.onChange as ((value: string | string[]) => void) | undefined,
    },
  ];
}

function CheckMark() {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M2.5 6.2 5 8.7 9.5 3.5" />
    </svg>
  );
}

export function Menu(props: MenuProps) {
  const {
    label,
    trigger,
    searchable = false,
    searchPlaceholder,
    emptyText = 'No match',
    inline = false,
    className,
  } = props;
  const grouped = 'groups' in props && Array.isArray(props.groups);
  const rawGroups = normalizeGroups(props);

  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const baseId = `menu-${reactId}`;
  const panelId = `${baseId}-panel`;
  const listId = `${baseId}-list`;
  const triggerProps = (isValidElement(trigger) ? trigger.props : {}) as {
    id?: string;
    onClick?: unknown;
    onKeyDown?: unknown;
  };
  const triggerId = triggerProps.id ?? `${baseId}-trigger`;

  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [internalSelections, setInternalSelections] = useState<
    Record<string, string[]>
  >(() => {
    const initial: Record<string, string[]> = {};
    for (const group of rawGroups) {
      const raw = group.defaultValue;
      initial[group.key] =
        group.selection === 'multiple'
          ? Array.isArray(raw)
            ? [...raw]
            : []
          : typeof raw === 'string' && raw !== ''
            ? [raw]
            : [];
    }
    return initial;
  });

  const getSelectedValues = (group: NormalizedGroup): string[] => {
    if (group.value !== undefined) {
      if (group.selection === 'multiple') {
        return Array.isArray(group.value) ? group.value : [];
      }
      return group.value ? [String(group.value)] : [];
    }
    return internalSelections[group.key] ?? [];
  };

  const updateGroupSelection = (group: NormalizedGroup, next: string[]) => {
    if (group.value === undefined) {
      setInternalSelections((previous) => ({
        ...previous,
        [group.key]: next,
      }));
    }
    if (group.selection === 'multiple') {
      (group.onChange as ((value: string[]) => void) | undefined)?.(next);
    } else {
      (group.onChange as ((value: string) => void) | undefined)?.(next[0] ?? '');
    }
  };

  const triggerWrapRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const itemControls = useRef(new Map<string, HTMLElement>());
  const initialFocusRef = useRef<'default' | 'first' | 'last'>('default');
  const lastItemFocusRef = useRef<{ key: string; index: number } | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const getTriggerElement = useCallback((): HTMLElement | null => {
    const wrap = triggerWrapRef.current;
    if (!wrap) return null;
    return (
      wrap.querySelector<HTMLElement>('[data-field-control]') ??
      wrap.querySelector<HTMLElement>('button, [role="button"], input, a') ??
      (wrap.firstElementChild as HTMLElement | null)
    );
  }, []);

  const getSearchInput = useCallback((): HTMLInputElement | null => {
    return (
      panelRef.current?.querySelector<HTMLInputElement>('[data-menu-search] input') ??
      null
    );
  }, []);

  const needle = normalizeSearch(query);
  const visibleEntries: MenuEntry[] = [];
  rawGroups.forEach((group, groupIndex) => {
    for (const item of group.items) {
      if (!needle) {
        if (item.searchOnly) continue;
      } else if (!normalizeSearch(item.label).includes(needle)) {
        continue;
      }
      visibleEntries.push({
        key: `${group.key}\u0000${item.value}`,
        group,
        groupIndex,
        item,
      });
    }
  });
  const enabledEntries = visibleEntries.filter((entry) => !entry.item.disabled);
  const activeItemKey =
    activeKey && enabledEntries.some((entry) => entry.key === activeKey)
      ? activeKey
      : enabledEntries[0]?.key ?? null;

  const getItemFocusables = (): HTMLElement[] => {
    const result: HTMLElement[] = [];
    for (const entry of enabledEntries) {
      const control = itemControls.current.get(entry.key);
      if (control) result.push(control);
    }
    return result;
  };

  const focusItemAt = (index: number) => {
    const entry = enabledEntries[index];
    const target = getItemFocusables()[index];
    if (!entry || !target) return;
    setActiveKey(entry.key);
    target.focus();
  };

  const close = useCallback(
    (returnFocus: boolean) => {
      if (closeTimerRef.current !== null) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      lastItemFocusRef.current = null;
      setOpen(false);
      setQuery('');
      setActiveKey(null);
      if (returnFocus) getTriggerElement()?.focus();
    },
    [getTriggerElement],
  );

  const scheduleClose = useCallback(() => {
    if (closeTimerRef.current !== null) return;
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      close(true);
    }, 0);
  }, [close]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
    };
  }, []);

  // Position the portalled panel against the trigger and keep it in view on scroll/resize.
  useIsomorphicLayoutEffect(() => {
    if (!open || inline) return undefined;
    const updatePosition = () => {
      const triggerEl = getTriggerElement();
      const panel = panelRef.current;
      if (!triggerEl || !panel) return;
      const rect = triggerEl.getBoundingClientRect();
      const rootStyle = getComputedStyle(document.documentElement);
      const gap =
        parseFloat(rootStyle.getPropertyValue('--jb-spacing-4')) || 4;
      const margin =
        parseFloat(rootStyle.getPropertyValue('--jb-spacing-8')) || 8;
      const panelHeight = panel.offsetHeight;
      const panelWidth = panel.offsetWidth;
      let left = rect.left;
      if (typeof window !== 'undefined') {
        const maxLeft = window.innerWidth - panelWidth - margin;
        left = Math.max(margin, Math.min(left, Math.max(margin, maxLeft)));
      }
      let top = rect.bottom + gap;
      if (typeof window !== 'undefined') {
        const spaceBelow = window.innerHeight - rect.bottom - gap - margin;
        const spaceAbove = rect.top - gap - margin;
        if (panelHeight > spaceBelow && spaceAbove > spaceBelow) {
          top = Math.max(margin, rect.top - gap - panelHeight);
        }
      }
      panel.style.top = `${top}px`;
      panel.style.left = `${left}px`;
      panel.style.minWidth = `${rect.width}px`;
      if (typeof window !== 'undefined') {
        const viewportCap = Math.max(0, window.innerWidth - margin * 2);
        const classCap = parseFloat(getComputedStyle(panel).maxWidth);
        const cap = Number.isFinite(classCap)
          ? Math.min(viewportCap, Math.max(rect.width, classCap))
          : viewportCap;
        panel.style.maxWidth = `${cap}px`;
      }
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, inline, getTriggerElement, visibleEntries.length]);

  // Focus the search field or first/last item when the menu opens.
  useEffect(() => {
    if (!open) return;
    const initial = initialFocusRef.current;
    const itemFocusables = getItemFocusables();
    const searchInput = getSearchInput();
    let target: HTMLElement | null = null;
    if (initial === 'first') target = itemFocusables[0] ?? null;
    else if (initial === 'last') target = itemFocusables[itemFocusables.length - 1] ?? null;
    else target = searchInput ?? itemFocusables[0] ?? null;
    if (!target) {
      // No focusable option: fall back to the trigger with the menu collapsed.
      getTriggerElement()?.focus();
      scheduleClose();
      return;
    }
    target.focus();
    // Only on the open transition; filtering re-renders must not steal focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Keep focus valid when live data disables or removes the focused option.
  const enabledValuesKey = enabledEntries.map((entry) => entry.key).join('\u0000');
  useEffect(() => {
    if (!open) return;
    const last = lastItemFocusRef.current;
    if (!last) return;
    const panel = panelRef.current;
    if (!panel) return;
    const control = itemControls.current.get(last.key);
    const stillValid =
      enabledEntries.some((entry) => entry.key === last.key) &&
      Boolean(control) &&
      control!.isConnected &&
      !(control as HTMLButtonElement).disabled;
    if (stillValid && control) {
      if (document.activeElement === control) return;
      if (!document.activeElement || document.activeElement === document.body) {
        control.focus();
      }
      return;
    }
    const focusables = getItemFocusables();
    if (focusables.length === 0) {
      getTriggerElement()?.focus();
      scheduleClose();
      return;
    }
    const index = Math.min(last.index, focusables.length - 1);
    const nextKey = enabledEntries[index]?.key ?? enabledEntries[0]?.key ?? null;
    if (nextKey) setActiveKey(nextKey);
    focusables[index]?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, enabledValuesKey]);

  // Close on an outside press without blocking the clicked target's focus or click.
  // An inline panel collapses the flow when it closes, so wait for click: closing
  // on mousedown shifts the layout before the tap lands (backlog 48).
  useEffect(() => {
    if (!open) return undefined;
    const outsideEvent: 'click' | 'mousedown' = inline ? 'click' : 'mousedown';
    const onOutsidePress = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (triggerWrapRef.current?.contains(target)) return;
      const interactive = isInteractiveTarget(target);
      // Focusable outside targets keep their natural focus; non-focusable presses
      // return focus to the trigger.
      if (interactive) {
        close(false);
        return;
      }
      const triggerEl = getTriggerElement();
      close(true);
      // The browser's default press action on plain page text moves focus to
      // body after mousedown; restore the trigger once that has finished.
      window.setTimeout(() => {
        const active = document.activeElement;
        if (
          !active ||
          active === document.body ||
          panelRef.current?.contains(active)
        ) {
          triggerEl?.focus();
        }
      }, 0);
    };
    document.addEventListener(outsideEvent, onOutsidePress, true);
    return () => document.removeEventListener(outsideEvent, onOutsidePress, true);
  }, [open, inline, close, getTriggerElement]);

  const toggleEntry = (entry: MenuEntry) => {
    const { group, item } = entry;
    if (item.disabled) return;
    const selectedValues = getSelectedValues(group);
    if (group.selection === 'multiple') {
      const checked = selectedValues.includes(item.value);
      updateGroupSelection(
        group,
        checked
          ? selectedValues.filter((value) => value !== item.value)
          : [...selectedValues, item.value],
      );
    } else {
      updateGroupSelection(group, [item.value]);
    }
  };

  const moveFocusTo = (position: 'first' | 'last') => {
    const focusables = getItemFocusables();
    if (focusables.length === 0) return;
    focusItemAt(position === 'first' ? 0 : focusables.length - 1);
  };

  const hasEnabledOptions = () =>
    rawGroups.some((group) =>
      group.items.some((item) => !item.disabled && !item.searchOnly),
    );

  const handleTriggerClick = () => {
    if (open) {
      close(true);
      return;
    }
    if (!searchable && !hasEnabledOptions()) {
      // Every option is disabled: keep the menu collapsed on the trigger.
      return;
    }
    initialFocusRef.current = 'default';
    setQuery('');
    setActiveKey(null);
    setOpen(true);
  };

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLSpanElement>) => {
    if (event.key === 'Tab' && open) {
      // Tab away from the expanded trigger closes without moving focus back.
      close(false);
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const position = event.key === 'ArrowDown' ? 'first' : 'last';
      if (!open) {
        if (!searchable && !hasEnabledOptions()) return;
        initialFocusRef.current = position;
        setQuery('');
        setActiveKey(null);
        setOpen(true);
      } else {
        moveFocusTo(position);
      }
    }
  };

  const handleTriggerBlur = (event: ReactFocusEvent<HTMLSpanElement>) => {
    if (!open) return;
    const next = event.relatedTarget as Node | null;
    if (
      next &&
      (triggerWrapRef.current?.contains(next) || panelRef.current?.contains(next))
    ) {
      return;
    }
    lastItemFocusRef.current = null;
    close(false);
  };

  const handlePanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const inSearchField = Boolean(target?.closest('[data-menu-search]'));

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === 'Tab') {
      const panel = panelRef.current;
      if (!panel) return;
      const focusables = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'a[href], button, input, select, textarea, [tabindex]',
        ),
      ).filter((element) => {
        if (element.tabIndex < 0) return false;
        if ((element as HTMLButtonElement).disabled) return false;
        if (element.getAttribute('aria-disabled') === 'true') return false;
        return true;
      });
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        close(true);
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        close(true);
      }
      return;
    }

    if (inSearchField) {
      // Keep text editing keys (Home, End, Left, Right, Up) inside the search input.
      if (event.key === 'ArrowDown') {
        const focusables = getItemFocusables();
        if (focusables.length === 0) return;
        event.preventDefault();
        focusItemAt(0);
      }
      return;
    }

    if (
      event.key === 'ArrowDown' ||
      event.key === 'ArrowUp' ||
      event.key === 'Home' ||
      event.key === 'End'
    ) {
      const focusables = getItemFocusables();
      if (focusables.length === 0) return;
      const active = document.activeElement as HTMLElement | null;
      const index = active ? focusables.indexOf(active) : -1;

      if (event.key === 'Home') {
        event.preventDefault();
        focusItemAt(0);
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        focusItemAt(focusables.length - 1);
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        focusItemAt(index === -1 ? 0 : (index + 1) % focusables.length);
        return;
      }
      // ArrowUp from the first item returns to the search field when present.
      if (index <= 0) {
        const searchInput = getSearchInput();
        if (searchInput) {
          event.preventDefault();
          searchInput.focus();
          return;
        }
      }
      event.preventDefault();
      focusItemAt(
        index === -1
          ? focusables.length - 1
          : (index - 1 + focusables.length) % focusables.length,
      );
    }
  };

  const handlePanelBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (!next) return;
    if (panelRef.current?.contains(next)) return;
    lastItemFocusRef.current = null;
    if (triggerWrapRef.current?.contains(next)) return;
    // Tab out is handled on keydown; a blur to an outside target must not steal focus.
    close(false);
  };

  const registerItemControl =
    (key: string, multiWrapper = false): RefCallback<HTMLElement> =>
    (element) => {
      if (!element) {
        itemControls.current.delete(key);
        return;
      }
      if (multiWrapper) {
        const input = element.querySelector<HTMLElement>('input');
        if (input) {
          itemControls.current.set(key, input);
        } else {
          itemControls.current.delete(key);
        }
        return;
      }
      itemControls.current.set(key, element);
    };

  const clonedTrigger = isValidElement(trigger)
    ? cloneElement(trigger as ReactElement<Record<string, unknown>>, {
        id: triggerId,
        'aria-expanded': open,
        'aria-controls': listId,
        'data-menu-trigger': '',
      })
    : trigger;

  const anchoredPanelClasses = [
    'jb:fixed jb:z-(--jb-z-index-menu) jb:flex jb:max-h-[calc(var(--jb-spacing-48)*7)] jb:flex-col',
    'jb:overflow-hidden jb:rounded-card jb:border jb:border-border-float',
    'jb:bg-surface-raised jb:p-8 jb:shadow-float',
    'jb:min-w-[calc(var(--jb-col-xl)+var(--jb-col-lg))]',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const inlinePanelClasses = [
    'jb:relative jb:flex jb:w-full jb:max-h-[calc(var(--jb-spacing-48)*7)] jb:flex-col',
    'jb:overflow-hidden jb:rounded-card jb:border jb:border-border-float',
    'jb:bg-surface-raised jb:p-8',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const panelClasses = inline ? inlinePanelClasses : anchoredPanelClasses;

  const renderEntry = (
    entry: MenuEntry,
    group: NormalizedGroup,
    selectedValues: string[],
  ) => {
    const { item } = entry;
    if (group.selection === 'multiple') {
      const checked = selectedValues.includes(item.value);
      return (
        <div
          key={entry.key}
          ref={registerItemControl(entry.key, true)}
          data-menu-item=""
          data-value={item.value}
          className="jb:flex jb:w-full jb:shrink-0"
        >
          <Row
            density="compact"
            role="none"
            title={item.label}
            col={item.count !== undefined ? <Count>{item.count}</Count> : undefined}
            checkbox={{
              checked,
              disabled: item.disabled,
              placement: 'leading',
              tabIndex: entry.key === activeItemKey ? 0 : -1,
              onChange: () => toggleEntry(entry),
              onFocus: () => {
                setActiveKey(entry.key);
                lastItemFocusRef.current = {
                  key: entry.key,
                  index: enabledEntries.findIndex(
                    (enabled) => enabled.key === entry.key,
                  ),
                };
              },
              onKeyDown: (event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  toggleEntry(entry);
                }
              },
              'aria-label': itemAccessibleName(item),
            }}
          />
        </div>
      );
    }
    const selected = selectedValues.includes(item.value);
    return (
      <button
        key={entry.key}
        ref={registerItemControl(entry.key)}
        type="button"
        role="radio"
        aria-checked={selected}
        aria-label={itemAccessibleName(item)}
        tabIndex={entry.key === activeItemKey ? 0 : -1}
        disabled={item.disabled}
        data-menu-item=""
        data-value={item.value}
        onClick={() => toggleEntry(entry)}
        onFocus={() => {
          setActiveKey(entry.key);
          lastItemFocusRef.current = {
            key: entry.key,
            index: enabledEntries.findIndex(
              (enabled) => enabled.key === entry.key,
            ),
          };
        }}
        className={[
          'jb:relative jb:flex jb:h-(--jb-row-height-compact) jb:max-[760px]:h-(--jb-row-height-list) jb:w-full jb:shrink-0 jb:items-center',
          'jb:gap-8 jb:rounded-row jb:px-8 jb:text-left jb:text-button-label',
          FOCUS_VISIBLE_RING,
          selected
            ? 'jb:text-text-primary'
            : item.disabled
              ? 'jb:cursor-not-allowed jb:text-text-tertiary'
              : 'jb:cursor-pointer jb:text-text-secondary jb:hover:bg-surface-well',
          item.disabled ? 'jb:opacity-56' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <span className="jb:min-w-0 jb:flex-1 jb:truncate">{item.label}</span>
        {item.count !== undefined ? <Count>{item.count}</Count> : null}
        <span
          className="jb:inline-flex jb:size-12 jb:shrink-0 jb:items-center jb:justify-center"
          aria-hidden="true"
        >
          {selected ? <CheckMark /> : null}
        </span>
      </button>
    );
  };

  const isFlatSingle = !grouped && rawGroups[0]?.selection === 'single';
  const listRole = isFlatSingle ? 'radiogroup' : 'group';

  const panel = (
    <div
      id={panelId}
      ref={panelRef}
      hidden={!open}
      data-menu-panel=""
      data-menu-inline={inline ? 'true' : undefined}
      onKeyDown={handlePanelKeyDown}
      onBlur={handlePanelBlur}
      className={open ? panelClasses : undefined}
    >
      {open && searchable ? (
        <div
          data-menu-search=""
          className="jb:mb-8 jb:shrink-0 jb:max-[760px]:[&_[data-field-control]]:h-(--jb-row-height-list)"
        >
          <Field
            as="inline"
            type="search"
            size="sm"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onClear={() => setQuery('')}
            onFocus={() => {
              lastItemFocusRef.current = null;
            }}
            lead={<Icon name="search" size={14} />}
            aria-label={`Search ${label.toLowerCase()}`}
            placeholder={searchPlaceholder ?? `Search ${label.toLowerCase()}`}
          />
        </div>
      ) : null}
      <div
        id={listId}
        role={listRole}
        aria-label={label}
        className={[
          'jb:flex jb:min-h-[0px] jb:flex-1 jb:flex-col jb:overflow-y-auto',
          // Single-select item rings (and grouped menus with radio items) sit
          // outside the item; keep 4 px of room inside the scrolling clip box.
          isFlatSingle || grouped ? 'jb:scroll-p-4 jb:p-4' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {open ? (
          visibleEntries.length === 0 ? (
            <p
              role="status"
              className="jb:m-[0px] jb:px-8 jb:py-4 jb:text-button-label jb:text-text-tertiary"
            >
              {emptyText}
            </p>
          ) : grouped ? (
            rawGroups.map((group, groupIndex) => {
              const entries = visibleEntries.filter(
                (entry) => entry.groupIndex === groupIndex,
              );
              if (entries.length === 0) return null;
              const headingId = group.heading
                ? `${listId}-heading-${groupIndex}`
                : undefined;
              const selectedValues = getSelectedValues(group);
              return (
                <div
                  key={group.key}
                  role={group.selection === 'multiple' ? 'group' : 'radiogroup'}
                  aria-label={
                    group.heading ? undefined : group.label ?? label
                  }
                  aria-labelledby={headingId}
                  className="jb:flex jb:flex-col"
                >
                  {group.heading ? (
                    <div
                      id={headingId}
                      className="jb:px-8 jb:pt-8 jb:pb-4 jb:text-button-label jb:font-medium jb:text-text-primary"
                    >
                      {group.heading}
                    </div>
                  ) : null}
                  {entries.map((entry) =>
                    renderEntry(entry, group, selectedValues),
                  )}
                </div>
              );
            })
          ) : (
            visibleEntries.map((entry) =>
              renderEntry(entry, entry.group, getSelectedValues(entry.group)),
            )
          )
        ) : null}
      </div>
    </div>
  );

  return (
    <>
      <span
        ref={triggerWrapRef}
        className="jb:inline-flex jb:w-full jb:max-w-full"
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        onBlur={handleTriggerBlur}
      >
        {clonedTrigger}
      </span>
      {inline
        ? panel
        : mounted && typeof document !== 'undefined'
          ? createPortal(panel, document.body)
          : null}
    </>
  );
}
