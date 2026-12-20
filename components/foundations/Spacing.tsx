import { tokens } from './tokens';

const STEPS = ['2', '4', '6', '8', '12', '16', '24', '32', '48'];

const STACK_ROLES = [
  'page-top',
  'page-gutter',
  'bar-inset',
  'stack-related',
  'stack-block',
  'stack-section',
  'inset-card',
  'inset-row',
  'inline-icon',
  'inline-pair',
];

export function Spacing() {
  return (
    <div className="jb:bg-surface-shell jb:font-sans jb:text-text-primary jb:min-h-screen jb:p-24">
      <div className="jb:mx-auto jb:flex jb:max-w-(--jb-measure-reading) jb:flex-col jb:gap-24">
        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Spacing scale</h2>
          <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
            The sister steps only: 2, 4, 6, 8, 12, 16, 24, 32 and 48. 20 and 40 leave the
            scale; 20 lives only as page-gutter.
          </p>
          <div className="jb:flex jb:flex-col">
            {STEPS.map((step) => {
              const value = tokens.light[`spacing-${step}`];
              return (
                <div
                  key={step}
                  className="jb:grid jb:grid-cols-[var(--jb-col-lg)_minmax(0,1fr)] jb:items-center jb:gap-16 jb:border-t jb:border-border-hairline jb:py-8"
                >
                  <code className="jb:text-xs jb:font-medium">
                    {step} · {value}
                  </code>
                  <span
                    aria-hidden="true"
                    className="jb:block jb:h-8 jb:rounded-pill jb:bg-border-field"
                    style={{ width: value }}
                  />
                </div>
              );
            })}
          </div>
        </section>

        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Stack and spacing roles</h2>
          <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
            Every gap has a named role, and the role decides the step.
          </p>
          <div className="jb:flex jb:flex-col">
            {STACK_ROLES.map((role) => {
              const value = tokens.light[role];
              return (
                <div
                  key={role}
                  className="jb:grid jb:grid-cols-[var(--jb-col-xl)_minmax(0,1fr)] jb:items-center jb:gap-16 jb:border-t jb:border-border-hairline jb:py-8"
                >
                  <code className="jb:text-xs jb:font-medium">
                    {role} · {value}
                  </code>
                  <span
                    aria-hidden="true"
                    className="jb:block jb:h-8 jb:rounded-pill jb:bg-border-field"
                    style={{ width: value }}
                  />
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
