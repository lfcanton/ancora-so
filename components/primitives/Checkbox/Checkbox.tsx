'use client';

import {
  useCallback,
  useState,
  type ChangeEvent,
  type ChangeEventHandler,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { FOCUS_STATE_RING, FOCUS_VISIBLE_HAS_INPUT_RING } from '../focusRing';

type CheckboxBaseProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  | 'type'
  | 'checked'
  | 'defaultChecked'
  | 'onChange'
  | 'className'
  | 'children'
  | 'aria-label'
  | 'aria-labelledby'
> & {
  checked?: boolean;
  defaultChecked?: boolean;
  indeterminate?: boolean;
  onChange?: ChangeEventHandler<HTMLInputElement>;
  className?: string;
  /** Catalogue-only forced focus. Real keyboard focus is CSS-driven. */
  'data-state'?: 'focus';
};

type CheckboxNameProps =
  | { label: ReactNode; 'aria-label'?: string; 'aria-labelledby'?: string }
  | { label?: undefined; 'aria-label': string; 'aria-labelledby'?: string }
  | { label?: undefined; 'aria-label'?: string; 'aria-labelledby': string };

export type CheckboxProps = CheckboxBaseProps & CheckboxNameProps;

export type CheckboxControlProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'checked' | 'defaultChecked' | 'onChange' | 'className' | 'children'
> & {
  checked?: boolean;
  defaultChecked?: boolean;
  indeterminate?: boolean;
  onChange?: ChangeEventHandler<HTMLInputElement>;
  /** Catalogue-only forced focus. Real keyboard focus is CSS-driven. */
  'data-state'?: 'focus';
};

/**
 * The native checkbox and its 14 px visual box. Shared by Checkbox and the
 * whole-row label of Row's checkbox option, so both expose exactly one input.
 */
export function CheckboxControl({
  checked,
  defaultChecked,
  indeterminate = false,
  onChange,
  disabled,
  'data-state': dataState,
  ...rest
}: CheckboxControlProps) {
  const controlled = checked !== undefined;
  const [internalChecked, setInternalChecked] = useState(Boolean(defaultChecked));
  const currentChecked = controlled ? Boolean(checked) : internalChecked;
  const on = indeterminate || currentChecked;
  // Commit the DOM indeterminate property with the node so it always matches
  // aria-checked="mixed" (including before effects run after hydration).
  const setInputRef = useCallback(
    (node: HTMLInputElement | null) => {
      if (node) node.indeterminate = Boolean(indeterminate);
    },
    [indeterminate],
  );

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (!controlled) setInternalChecked(event.target.checked);
    onChange?.(event);
  };

  return (
    <span
      data-checkbox-control=""
      data-state={dataState}
      className={[
        'jb:relative jb:inline-flex jb:shrink-0 jb:items-center jb:justify-center',
        FOCUS_VISIBLE_HAS_INPUT_RING,
        FOCUS_STATE_RING,
      ].join(' ')}
    >
      <input
        ref={setInputRef}
        type="checkbox"
        checked={currentChecked}
        onChange={handleChange}
        disabled={disabled}
        data-state={dataState}
        data-indeterminate={indeterminate ? 'true' : undefined}
        {...rest}
        aria-checked={indeterminate ? 'mixed' : rest['aria-checked']}
        className={[
          'jb:relative jb:m-[0px] jb:size-12 jb:box-content jb:appearance-none jb:rounded-tooltip',
          'jb:border jb:p-[0px] jb:cursor-pointer jb:disabled:cursor-not-allowed',
          'jb:focus-visible:outline-none',
          on ? 'jb:border-primary jb:bg-primary' : 'jb:border-border-field jb:bg-surface-raised',
        ].join(' ')}
      />
      {indeterminate ? (
        <span
          aria-hidden="true"
          className="jb:pointer-events-none jb:absolute jb:inset-[0px] jb:flex jb:items-center jb:justify-center jb:text-primary-foreground"
        >
          <svg
            width={10}
            height={10}
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            aria-hidden="true"
            focusable="false"
          >
            <path d="M3 6h6" />
          </svg>
        </span>
      ) : currentChecked ? (
        <span
          aria-hidden="true"
          className="jb:pointer-events-none jb:absolute jb:inset-[0px] jb:flex jb:items-center jb:justify-center jb:text-primary-foreground"
        >
          <svg
            width={10}
            height={10}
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
        </span>
      ) : null}
    </span>
  );
}

export function Checkbox({
  checked,
  defaultChecked,
  indeterminate = false,
  label,
  onChange,
  className,
  'data-state': dataState,
  disabled,
  ...rest
}: CheckboxProps) {
  const control = (
    <CheckboxControl
      checked={checked}
      defaultChecked={defaultChecked}
      indeterminate={indeterminate}
      onChange={onChange}
      data-state={dataState}
      disabled={disabled}
      {...rest}
    />
  );

  const classes = [
    'jb:group jb:inline-flex jb:items-center jb:gap-(--jb-inline-icon)',
    'jb:text-ui jb:text-text-primary',
    disabled ? 'jb:cursor-not-allowed jb:opacity-56' : 'jb:cursor-pointer',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  if (label) {
    return (
      <label className={classes}>
        {control}
        <span>{label}</span>
      </label>
    );
  }

  return <span className={classes}>{control}</span>;
}
