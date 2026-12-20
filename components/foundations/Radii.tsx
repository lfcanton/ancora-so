import { tokens } from './tokens';

const RADII = [
  { role: 'base', className: 'jb:rounded-base', use: 'Panels' },
  { role: 'row', className: 'jb:rounded-row', use: 'Items inside a list' },
  { role: 'card', className: 'jb:rounded-card', use: 'Cards and menus' },
  { role: 'dialog', className: 'jb:rounded-dialog', use: 'Dialogs' },
  { role: 'pill', className: 'jb:rounded-pill', use: 'Buttons, icon buttons, chips, fields, tabs' },
  { role: 'tooltip', className: 'jb:rounded-tooltip', use: 'Tooltips' },
];

export function Radii() {
  return (
    <div className="jb:bg-surface-shell jb:font-sans jb:text-text-primary jb:min-h-screen jb:p-24">
      <div className="jb:mx-auto jb:flex jb:max-w-(--jb-measure-reading) jb:flex-col jb:gap-24">
        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Radii</h2>
          <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
            What you press or type into is a pill; list items are radius 8; surfaces are
            radius 12.
          </p>
          <div className="jb:flex jb:flex-wrap jb:gap-24">
            {RADII.map((radius) => (
              <div key={radius.role} className="jb:flex jb:w-32 jb:flex-col jb:gap-8">
                <div
                  className={`jb:h-48 jb:w-32 jb:border jb:border-border-hairline jb:bg-surface-raised ${radius.className}`}
                />
                <code className="jb:text-xs jb:font-medium">radius-{radius.role}</code>
                <span className="jb:text-xs jb:text-text-tertiary">
                  {tokens.light[`radius-${radius.role}`]}
                </span>
                <span className="jb:text-xs jb:text-text-secondary">{radius.use}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
