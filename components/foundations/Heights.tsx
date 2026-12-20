import { tokens } from './tokens';

const HEIGHTS = [
  'control-height-small',
  'control-height',
  'control-height-large',
  'row-height-compact',
  'row-height-dialog',
  'row-height-list',
  'row-height-settings',
  'header-height',
];

const LAYOUT = [
  'panel-inset',
  'page-top',
  'page-gutter',
  'measure-reading',
  'empty-width',
  'col-sm',
  'col-md',
  'col-lg',
  'col-xl',
  'col-short',
  'col-words',
  'rail-w',
  'peek-w',
];

export function Heights() {
  return (
    <div className="jb:bg-surface-shell jb:font-sans jb:text-text-primary jb:min-h-screen jb:p-24">
      <div className="jb:mx-auto jb:flex jb:max-w-(--jb-measure-reading) jb:flex-col jb:gap-24">
        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Heights</h2>
          <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
            Control heights are sm 28 and md 36. Rows, header and layout roles keep their
            sister names.
          </p>
          <div className="jb:flex jb:flex-col">
            {HEIGHTS.map((role) => {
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
                    className="jb:block jb:w-48 jb:rounded-row jb:bg-surface-well"
                    style={{ height: value }}
                  />
                </div>
              );
            })}
          </div>
        </section>

        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Layout roles</h2>
          <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
            Inset, gutter, reading measure, empty-state width and the table meta columns.
          </p>
          <div className="jb:flex jb:flex-col">
            {LAYOUT.map((role) => {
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
                    className="jb:block jb:h-8 jb:rounded-pill jb:bg-surface-well"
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
