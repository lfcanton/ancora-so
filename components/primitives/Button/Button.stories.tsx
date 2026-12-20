import preview from '../../../.storybook/preview';
import { Checkbox } from '../Checkbox';
import { Tabs } from '../Tabs';
import {
  Button,
  BUTTON_SIZES,
  BUTTON_VARIANTS,
  type ButtonSize,
  type ButtonState,
  type ButtonVariant,
} from './Button';

const meta = preview.meta({
  title: 'Primitives/Button',
  component: Button,
});

const SIZE_LABELS: Record<ButtonSize, string> = {
  default: 'Default · 28',
  small: 'Small · 24',
  large: 'Large · 36',
  icon: 'Icon · 28',
  'icon-sm': 'Icon sm · 24',
};

const VARIANT_LABELS: Record<ButtonVariant, string> = {
  primary: 'Open posting',
  secondary: 'Report as closed',
  ghost: 'Reset',
  link: 'See all roles',
};

const STATES: ButtonState[] = ['rest', 'hover', 'active', 'focus'];

const ALL_STATES: Array<ButtonState | 'disabled' | 'loading'> = [
  ...STATES,
  'disabled',
  'loading',
];

export const Default = meta.story({
  render: () => (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary">
      <div className="jb:flex jb:flex-col jb:gap-24">
        {BUTTON_VARIANTS.map((variant) => (
          <section
            key={variant}
            className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24"
          >
            <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">
              Button · {variant}
            </h2>
            <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
              Variant {variant} across every size and state (rest, hover, active, focus,
              disabled, loading). Use the theme toolbar to check light and dark.
            </p>
            <div className="jb:overflow-x-auto">
              <table className="jb:w-full jb:border-collapse">
                <thead>
                  <tr>
                    <th className="jb:p-8 jb:text-left jb:text-xs jb:font-regular jb:text-text-secondary">
                      State
                    </th>
                    {BUTTON_SIZES.map((size) => (
                      <th
                        key={size}
                        className="jb:p-8 jb:text-left jb:text-xs jb:font-regular jb:text-text-secondary"
                      >
                        {SIZE_LABELS[size]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ALL_STATES.map((state) => (
                    <tr key={state}>
                      <td className="jb:border-t jb:border-border-hairline jb:p-8 jb:text-xs jb:text-text-tertiary">
                        {state}
                      </td>
                      {BUTTON_SIZES.map((size) => {
                        const forced =
                          state === 'hover' ||
                          state === 'active' ||
                          state === 'focus'
                            ? state
                            : undefined;
                        return (
                          <td
                            key={size}
                            data-cell-variant={variant}
                            data-cell-size={size}
                            data-cell-state={state}
                            className="jb:border-t jb:border-border-hairline jb:p-8"
                          >
                            <Button
                              variant={variant}
                              size={size}
                              icon="plus"
                              aria-label={VARIANT_LABELS[variant]}
                              data-state={forced}
                              disabled={state === 'disabled'}
                              loading={state === 'loading'}
                            >
                              {VARIANT_LABELS[variant]}
                            </Button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </div>
    </div>
  ),
});

export const TooltipHints = meta.story({
  render: () => (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary">
      <div className="jb:flex jb:flex-wrap jb:items-center jb:gap-(--jb-inline-pair)">
        <Button
          variant="ghost"
          size="icon"
          icon="chevron-up"
          aria-label="Previous role"
          tooltip="Previous (K)"
        />
        <Button
          variant="ghost"
          size="icon"
          icon="bell"
          aria-label="Email alerts"
        />
      </div>
    </div>
  ),
});

export const FocusOrder = meta.story({
  render: () => (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary">
      <div className="jb:flex jb:flex-wrap jb:items-center jb:gap-16">
        <Button variant="secondary">Focus button</Button>
        <Tabs
          label="Focus tabs"
          items={[
            { label: 'Roles', active: true, link: '#roles' },
            { label: 'Companies', active: false, link: '#companies' },
          ]}
        />
        <Checkbox label="Focus checkbox" />
      </div>
    </div>
  ),
});
