import preview from '../../../.storybook/preview';
import { Icon } from '../Icon/Icon';
import {
  Field,
  FIELD_SIZES,
  FIELD_STATES,
  type FieldSize,
  type FieldState,
} from './Field';

const meta = preview.meta({
  title: 'Primitives/Field',
  component: Field,
});

type Kind = 'text' | 'search' | 'select';
const KINDS: Kind[] = ['text', 'search', 'select'];

const KIND_LABELS: Record<Kind, string> = {
  text: 'inline · text',
  search: 'inline · search',
  select: 'select',
};

const LABELS: Record<Kind, string> = {
  text: 'Careers page',
  search: 'Search',
  select: 'Country',
};

function FieldCell({
  kind,
  size,
  state,
}: {
  kind: Kind;
  size: FieldSize;
  state: FieldState;
}) {
  const label = LABELS[kind];
  const lead =
    kind === 'search' ? (
      <Icon name="search" size={size === 'md' ? 16 : 14} />
    ) : undefined;

  if (kind === 'select') {
    const selectProps =
      state === 'filled'
        ? { value: 'Germany', 'data-state': 'filled' as const }
        : state === 'error'
          ? { value: 'Germany', error: 'Choose a country.' }
          : state === 'hover' || state === 'focus'
            ? { placeholder: 'Any', 'data-state': state }
            : { placeholder: 'Any' };
    return (
      <Field
        as="select"
        size={size}
        label={label}
        hint={state === 'rest' ? 'Filter by country' : undefined}
        disabled={state === 'disabled'}
        {...selectProps}
      />
    );
  }

  const common = {
    as: 'inline' as const,
    type: kind === 'search' ? ('search' as const) : ('text' as const),
    size,
    label,
    lead,
    placeholder:
      kind === 'search' ? 'Search or describe a role…' : 'https://jobs.example.com…',
    hint: state === 'rest' ? 'Shown under the field' : undefined,
  };

  if (state === 'filled') {
    return (
      <Field
        {...common}
        defaultValue={
          kind === 'search' ? 'Product designer' : 'https://jobs.example.com'
        }
        data-state="filled"
      />
    );
  }
  if (state === 'error') {
    return (
      <Field
        {...common}
        defaultValue={kind === 'search' ? 'design' : 'jobs.acme'}
        error={
          kind === 'search'
            ? 'Search is unavailable.'
            : "That doesn't look like a web address."
        }
      />
    );
  }
  if (state === 'hover' || state === 'focus') {
    return <Field {...common} data-state={state} />;
  }
  if (state === 'disabled') {
    return <Field {...common} disabled />;
  }
  return <Field {...common} />;
}

export const FocusRingEdges = meta.story({
  render: () => (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary">
      <section className="jb:max-w-[calc(var(--jb-measure-reading))] jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
        <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Field · focus ring edges</h2>
        <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
          Controls whose edge is a 1 px border or box-shadow ring keep the 1 px gap
          between that edge and the keyboard focus ring.
        </p>
        <div className="jb:flex jb:flex-col jb:gap-16">
          <div data-ring-cell="select-rest">
            <Field as="select" size="md" label="Rest select" placeholder="Any" />
          </div>
          <div data-ring-cell="select-filled">
            <Field as="select" size="md" label="Filled select" value="Germany" />
          </div>
          <div data-ring-cell="select-expanded">
            <Field
              as="select"
              size="md"
              label="Expanded select"
              placeholder="Any"
              aria-expanded={true}
            />
          </div>
          <div data-ring-cell="select-error">
            <Field
              as="select"
              size="md"
              label="Error select"
              value="Germany"
              error="Choose a country."
            />
          </div>
          <div data-ring-cell="select-forced-error">
            <Field
              as="select"
              size="md"
              label="Forced error select"
              placeholder="Any"
              data-state="error"
            />
          </div>
          <div data-ring-cell="search-error">
            <Field
              as="inline"
              type="search"
              size="md"
              label="Error search"
              error="Search is unavailable."
            />
          </div>
          <div data-ring-cell="search-forced-error">
            <Field
              as="inline"
              type="search"
              size="md"
              label="Forced error search"
              data-state="error"
            />
          </div>
          <div data-ring-cell="text-error">
            <Field
              as="inline"
              size="md"
              label="Error text"
              error="Enter a web address."
            />
          </div>
          <div data-ring-cell="text-forced-error">
            <Field
              as="inline"
              size="md"
              label="Forced error text"
              data-state="error"
            />
          </div>
        </div>
      </section>
    </div>
  ),
});

export const AllStates = meta.story({
  render: () => (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary">
      <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
        <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Field</h2>
        <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
          Inline text and search fields and the select trigger, at md (36) and sm (28),
          across rest, hover, focus, filled, disabled and error. Search rests on
          fill-soft, is a pill, and shows the Clear button whenever it has text. The
          select trigger is a dropdown button with its value and a chevron. Use the
          theme toolbar to check light and dark.
        </p>
        <div className="jb:overflow-x-auto">
          <table className="jb:w-full jb:border-collapse">
            <thead>
              <tr>
                <th className="jb:p-8 jb:text-left jb:text-xs jb:font-regular jb:text-text-secondary">
                  Kind · size
                </th>
                {FIELD_STATES.map((state) => (
                  <th
                    key={state}
                    className="jb:p-8 jb:text-left jb:text-xs jb:font-regular jb:text-text-secondary"
                  >
                    {state}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {KINDS.map((kind) =>
                FIELD_SIZES.map((size) => (
                  <tr key={`${kind}-${size}`}>
                    <td className="jb:border-t jb:border-border-hairline jb:p-8 jb:text-xs jb:text-text-tertiary">
                      {KIND_LABELS[kind]} · {size}
                    </td>
                    {FIELD_STATES.map((state) => (
                      <td
                        key={state}
                        data-cell-kind={kind}
                        data-cell-size={size}
                        data-cell-state={state}
                        className="jb:min-w-[calc(var(--jb-col-xl)+var(--jb-col-md))] jb:border-t jb:border-border-hairline jb:p-8 jb:align-top"
                      >
                        <FieldCell kind={kind} size={size} state={state} />
                      </td>
                    ))}
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  ),
});
