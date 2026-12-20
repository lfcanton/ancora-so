'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ChangeEvent,
  type FocusEvent as ReactFocusEvent,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type LabelHTMLAttributes,
  type ReactNode,
} from 'react';
import { Button } from '../Button';
import { Icon } from '../Icon/Icon';
import {
  FOCUS_KEYBOARD_RING,
  FOCUS_KEYBOARD_RING_BORDERED,
  FOCUS_KEYBOARD_RING_BORDERED_DOUBLE,
  FOCUS_STATE_RING,
  FOCUS_STATE_RING_BORDERED,
  FOCUS_STATE_RING_BORDERED_DOUBLE,
  FOCUS_VISIBLE_RING,
  FOCUS_VISIBLE_RING_BORDERED,
} from '../focusRing';

export const FIELD_AS = ['inline', 'select'] as const;
export type FieldAs = (typeof FIELD_AS)[number];

export const FIELD_SIZES = ['md', 'sm'] as const;
export type FieldSize = (typeof FIELD_SIZES)[number];

export const FIELD_STATES = [
  'rest',
  'hover',
  'focus',
  'filled',
  'disabled',
  'error',
] as const;
export type FieldState = (typeof FIELD_STATES)[number];

export type FieldLabelProps = LabelHTMLAttributes<HTMLLabelElement> & {
  children?: ReactNode;
};

export function FieldLabel({ className, children, ...rest }: FieldLabelProps) {
  return (
    <label
      {...rest}
      className={[
        'jb:block jb:text-button-label jb:font-medium jb:text-text-secondary',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </label>
  );
}

export type FieldHintProps = HTMLAttributes<HTMLParagraphElement> & {
  children?: ReactNode;
};

export function FieldHint({ className, children, ...rest }: FieldHintProps) {
  return (
    <p
      {...rest}
      className={[
        'jb:m-[0px] jb:text-xs jb:font-regular jb:text-text-secondary',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </p>
  );
}

export type FieldErrorProps = HTMLAttributes<HTMLParagraphElement> & {
  children?: ReactNode;
};

export function FieldError({ className, children, ...rest }: FieldErrorProps) {
  return (
    <p
      {...rest}
      className={[
        'jb:m-[0px] jb:text-xs jb:font-regular jb:text-text-destructive',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </p>
  );
}

type FieldCommonProps = {
  size?: FieldSize;
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** Decorative leading icon slot, for example the search glass (Icon 14/16). */
  lead?: ReactNode;
  id?: string;
  className?: string;
  /** Catalogue-only forced state. Real hover, focus, filled, disabled and error are prop/CSS-driven. */
  'data-state'?: FieldState;
};

type FieldInlineProps = FieldCommonProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'className' | 'id'> & {
    as?: 'inline';
    /** Called after the clear button empties the field with the cleared value (''), to cancel pending parsing. */
    onClear?: (value: string) => void;
    /** Called with the new value on every edit and when cleared. */
    onValueChange?: (value: string) => void;
    clearLabel?: string;
  };

type FieldSelectProps = FieldCommonProps &
  Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    'size' | 'className' | 'id' | 'value' | 'aria-haspopup' | 'aria-expanded'
  > & {
    as: 'select';
    /** Current value shown at the right of the trigger. */
    value?: ReactNode;
    placeholder?: ReactNode;
    'aria-expanded'?: boolean;
  };

export type FieldProps = FieldInlineProps | FieldSelectProps;

function FieldRoot(props: FieldProps) {
  const generatedId = useId();
  const fieldId = props.id ?? `field-${generatedId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const labelSpanId = `${fieldId}-label`;
  const valueId = `${fieldId}-value`;

  const inputRef = useRef<HTMLInputElement>(null);
  const controlRef = useRef<HTMLDivElement>(null);
  const keyboardFocusRef = useRef(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const [internalValue, setInternalValue] = useState(() =>
    (props.as ?? 'inline') === 'inline' ? (props.defaultValue ?? '') : '',
  );
  const inlineDefaultValue =
    (props.as ?? 'inline') === 'inline'
      ? ((props as FieldInlineProps).defaultValue ?? '')
      : '';
  const inlineControlled =
    (props.as ?? 'inline') === 'inline' &&
    (props as FieldInlineProps).value !== undefined;
  const inlineOnValueChange =
    (props.as ?? 'inline') === 'inline'
      ? (props as FieldInlineProps).onValueChange
      : undefined;

  useEffect(() => {
    if ((props.as ?? 'inline') !== 'inline' || inlineControlled) {
      return undefined;
    }
    const input = inputRef.current;
    const form = input?.form;
    if (!form) return undefined;
    let resetTimer: number | null = null;
    const handleReset = () => {
      // The native reset event fires before the browser restores the input's
      // default value. Restore the React-owned uncontrolled state afterwards
      // so an uncontrolled Field does not ignore form.reset().
      if (resetTimer !== null) window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        resetTimer = null;
        setInternalValue(inlineDefaultValue);
        inlineOnValueChange?.(String(inlineDefaultValue));
      }, 0);
    };
    form.addEventListener('reset', handleReset);
    return () => {
      form.removeEventListener('reset', handleReset);
      if (resetTimer !== null) window.clearTimeout(resetTimer);
    };
  }, [inlineControlled, inlineDefaultValue, inlineOnValueChange, props.as]);

  useEffect(() => {
    const handlePointerDown = () => {
      keyboardFocusRef.current = false;
    };
    const handleKeyDown = () => {
      keyboardFocusRef.current = true;
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, []);

  const {
    as = 'inline',
    size = 'md',
    label,
    hint,
    error,
    className,
    'data-state': dataState,
  } = props;
  const hasError = Boolean(error);
  const describedBy =
    [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;
  const rootClasses = [
    'jb:flex jb:w-full jb:flex-col jb:gap-(--jb-inline-pair)',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  const sizeClass =
    size === 'md' ? 'jb:h-(--jb-control-height-large)' : 'jb:h-(--jb-control-height)';
  const typeClass = size === 'md' ? 'jb:text-ui' : 'jb:text-button-label';
  const paddingClass = size === 'md' ? 'jb:px-16' : 'jb:px-12';

  if (as === 'select') {
    const {
      as: _as,
      size: _size,
      label: _label,
      hint: _hint,
      error: _error,
      lead: _lead,
      className: _className,
      'data-state': _dataState,
      id: _id,
      value,
      placeholder,
      disabled,
      type: _type,
      'aria-describedby': ariaDescribedBy,
      'aria-invalid': ariaInvalid,
      'aria-expanded': ariaExpanded = false,
      'aria-labelledby': ariaLabelledBy,
      ...buttonRest
    } = props as FieldSelectProps;
    void _as;
    void _size;
    void _label;
    void _hint;
    void _error;
    void _lead;
    void _className;
    void _dataState;
    void _id;
    void _type;

    const filled = value !== undefined && value !== null && value !== '';
    const display = filled ? value : placeholder;
    const expanded = ariaExpanded === true;
    // Filled, expanded and error selects draw their 1 px edge as a box-shadow
    // ring; the focus ring must clear it to keep the 1 px gap.
    const selectHasRingEdge =
      filled ||
      expanded ||
      dataState === 'filled' ||
      dataState === 'error' ||
      hasError;
    const selectClasses = [
      'jb:group jb:relative jb:flex jb:w-full jb:items-center jb:gap-8 jb:rounded-row',
      'jb:px-8 jb:text-left',
      sizeClass,
      typeClass,
      'jb:bg-transparent jb:text-text-secondary',
      disabled ? '' : 'jb:hover:bg-surface-well',
      selectHasRingEdge ? FOCUS_VISIBLE_RING_BORDERED : FOCUS_VISIBLE_RING,
      disabled ? '' : 'jb:data-[state=hover]:bg-surface-well',
      selectHasRingEdge ? FOCUS_STATE_RING_BORDERED : FOCUS_STATE_RING,
      'jb:aria-expanded:bg-surface-raised jb:aria-expanded:text-text-primary jb:aria-expanded:ring-1 jb:aria-expanded:ring-border-hairline',
      'jb:data-[filled=true]:bg-surface-raised jb:data-[filled=true]:text-text-primary jb:data-[filled=true]:ring-1 jb:data-[filled=true]:ring-border-hairline',
      'jb:data-[state=filled]:bg-surface-raised jb:data-[state=filled]:text-text-primary jb:data-[state=filled]:ring-1 jb:data-[state=filled]:ring-border-hairline',
      'jb:disabled:cursor-not-allowed jb:disabled:opacity-56',
      'jb:data-[state=error]:ring-1 jb:data-[state=error]:ring-text-destructive',
      hasError ? 'jb:ring-1 jb:ring-text-destructive' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const resolvedLabelledBy = label
      ? [ariaLabelledBy, labelSpanId, valueId].filter(Boolean).join(' ')
      : ariaLabelledBy;

    return (
      <div
        data-field=""
        data-field-as="select"
        data-field-size={size}
        className={rootClasses}
      >
        {label ? (
          <FieldLabel htmlFor={fieldId} className="jb:sr-only">
            {label}
          </FieldLabel>
        ) : null}
        <button
          {...buttonRest}
          id={fieldId}
          type="button"
          disabled={disabled}
          data-field-control=""
          data-state={dataState}
          data-filled={filled ? 'true' : undefined}
          aria-expanded={ariaExpanded}
          aria-labelledby={resolvedLabelledBy || undefined}
          aria-describedby={
            [ariaDescribedBy, describedBy].filter(Boolean).join(' ') || undefined
          }
          {...{ 'aria-invalid': hasError ? true : ariaInvalid }}
          className={selectClasses}
        >
          {label ? (
            <span
              id={labelSpanId}
              className={[
                'jb:shrink-0',
                filled || expanded
                  ? 'jb:text-text-primary'
                  : 'jb:text-text-secondary',
              ].join(' ')}
            >
              {label}
            </span>
          ) : null}
          {label ? ' ' : null}
          <span
            id={valueId}
            className={[
              'jb:min-w-0 jb:flex-1 jb:truncate jb:text-right',
              filled || expanded
                ? 'jb:text-text-primary'
                : 'jb:text-text-tertiary',
            ].join(' ')}
          >
            {display}
          </span>
          <span
            aria-hidden="true"
            data-field-chevron=""
            className={[
              'jb:inline-flex jb:shrink-0 jb:items-center jb:text-text-tertiary',
              'jb:transition-transform jb:duration-(--jb-motion-fast)',
              'jb:motion-reduce:transition-none jb:motion-reduce:duration-0',
              expanded ? 'jb:rotate-180' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <Icon name="chevron-down" size={12} />
          </span>
        </button>
        {hint ? <FieldHint id={hintId}>{hint}</FieldHint> : null}
        {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      </div>
    );
  }

  const {
    as: _as,
    size: _size,
    label: _label,
    hint: _hint,
    error: _error,
    lead: leadNode,
    className: _className,
    'data-state': _dataState,
    id: _id,
    type = 'text',
    value,
    defaultValue: _defaultValue,
    onChange,
    onFocus,
    onBlur,
    onClear,
    onValueChange,
    clearLabel = 'Clear',
    disabled,
    'aria-describedby': ariaDescribedBy,
    'aria-invalid': ariaInvalid,
    ...inputRest
  } = props as FieldInlineProps;
  void _as;
  void _size;
  void _label;
  void _hint;
  void _error;
  void _className;
  void _dataState;
  void _id;
  void _defaultValue;

  const search = type === 'search';
  const controlled = value !== undefined;
  const currentValue = controlled ? value : internalValue;
  const hasText = String(currentValue ?? '').length > 0;
  const filled = hasText;

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (!controlled) setInternalValue(event.target.value);
    onChange?.(event);
    onValueChange?.(event.target.value);
  };

  const handleClear = () => {
    const input = inputRef.current;
    if (input) input.value = '';
    if (!controlled) setInternalValue('');
    if (input) {
      onChange?.({
        target: input,
        currentTarget: input,
      } as ChangeEvent<HTMLInputElement>);
    }
    onValueChange?.('');
    onClear?.('');
    inputRef.current?.focus();
  };

  const handleControlBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    // The Clear button is part of the compound control: moving focus between
    // the input and Clear is not an exit and must not commit a pending value.
    if (next && controlRef.current?.contains(next)) return;
    setKeyboardFocus(false);
    if (!onBlur) return;
    const input = inputRef.current;
    if (!input) {
      onBlur(event as unknown as ReactFocusEvent<HTMLInputElement>);
      return;
    }
    // Focus can leave from Clear; report the exit as the input's blur with the
    // input as target and currentTarget so consumers can read the current value.
    onBlur(
      Object.create(event, {
        target: { value: input, enumerable: true },
        currentTarget: { value: input, enumerable: true },
      }) as ReactFocusEvent<HTMLInputElement>,
    );
  };

  // Search fields draw an error edge as a 1 px box-shadow ring; text fields
  // always have a 1 px border (and a forced error adds a shadow ring too).
  const searchRingEdge = search && (hasError || dataState === 'error');
  const textDoubleRingEdge = !search && dataState === 'error';
  const keyboardRing = search
    ? searchRingEdge
      ? FOCUS_KEYBOARD_RING_BORDERED
      : FOCUS_KEYBOARD_RING
    : textDoubleRingEdge
      ? FOCUS_KEYBOARD_RING_BORDERED_DOUBLE
      : FOCUS_KEYBOARD_RING_BORDERED;
  const stateRing = search
    ? searchRingEdge
      ? FOCUS_STATE_RING_BORDERED
      : FOCUS_STATE_RING
    : textDoubleRingEdge
      ? FOCUS_STATE_RING_BORDERED_DOUBLE
      : FOCUS_STATE_RING_BORDERED;

  const inlineClasses = [
    'jb:relative jb:flex jb:w-full jb:items-center jb:gap-(--jb-inline-icon) jb:rounded-pill',
    sizeClass,
    paddingClass,
    typeClass,
    search
      ? [
          'jb:bg-surface-well jb:text-text-secondary',
          disabled ? '' : 'jb:hover:bg-fill-selected',
          'jb:focus-within:bg-surface-raised',
          disabled ? '' : 'jb:data-[state=hover]:bg-fill-selected',
          'jb:data-[state=focus]:bg-surface-raised',
        ].join(' ')
      : [
          'jb:border jb:border-border-field jb:bg-surface-raised jb:text-text-primary',
          disabled ? '' : 'jb:hover:bg-fill-hover',
          'jb:focus-within:bg-surface-raised',
          disabled ? '' : 'jb:data-[state=hover]:bg-fill-hover',
          'jb:data-[state=focus]:bg-surface-raised',
        ].join(' '),
    keyboardRing,
    stateRing,
    'jb:data-[state=error]:ring-1 jb:data-[state=error]:ring-text-destructive',
    hasError
      ? search
        ? 'jb:ring-1 jb:ring-text-destructive'
        : 'jb:border-text-destructive'
      : '',
    disabled ? 'jb:cursor-not-allowed jb:opacity-56' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      data-field=""
      data-field-as="inline"
      data-field-size={size}
      className={rootClasses}
    >
      {label ? <FieldLabel htmlFor={fieldId}>{label}</FieldLabel> : null}
      <div
        ref={controlRef}
        data-field-control=""
        data-state={dataState}
        data-keyboard-focus={keyboardFocus ? 'true' : undefined}
        data-filled={filled ? 'true' : undefined}
        onBlur={handleControlBlur}
        className={inlineClasses}
      >
        {leadNode ? (
          <span
            aria-hidden="true"
            className="jb:pointer-events-none jb:inline-flex jb:shrink-0 jb:items-center jb:text-text-tertiary"
          >
            {leadNode}
          </span>
        ) : null}
        <input
          {...inputRest}
          ref={inputRef}
          id={fieldId}
          type={type}
          value={currentValue}
          onChange={handleChange}
          disabled={disabled}
          aria-describedby={
            [ariaDescribedBy, describedBy].filter(Boolean).join(' ') || undefined
          }
          aria-invalid={hasError ? true : ariaInvalid}
          onFocus={(event) => {
            setKeyboardFocus(keyboardFocusRef.current);
            onFocus?.(event);
          }}
          onBlur={() => {
            setKeyboardFocus(false);
          }}
          className="jb:h-full jb:min-w-0 jb:flex-1 jb:border-0 jb:bg-transparent jb:p-[0px] jb:text-text-primary jb:outline-none jb:placeholder:text-text-placeholder jb:disabled:cursor-not-allowed jb:[&::-webkit-search-cancel-button]:appearance-none"
        />
        {search && hasText ? (
          <span className="jb:inline-flex jb:shrink-0">
            <Button
              variant="ghost"
              size="icon-sm"
              icon="x"
              aria-label={clearLabel}
              onClick={handleClear}
              disabled={disabled}
            />
          </span>
        ) : null}
      </div>
      {hint ? <FieldHint id={hintId}>{hint}</FieldHint> : null}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </div>
  );
}

export const Field = Object.assign(FieldRoot, {
  Label: FieldLabel,
  Hint: FieldHint,
  Error: FieldError,
});
