import { colorRoles, contrastRatio, formatContrast } from '../../lib/tokens';
import { tokens } from './tokens';

const LIGHT = colorRoles(tokens.light);
const DARK = colorRoles(tokens.dark);
const ROLES = Object.keys(colorRoles(tokens.base));

const TEXT_ROLES = [
  'text-primary',
  'text-secondary',
  'text-tertiary',
  'text-placeholder',
  'text-destructive',
  'link',
  'accent-moment',
  'accent-moment-foreground',
];

function Swatch({ colour }: { colour: string }) {
  return (
    <span
      aria-hidden="true"
      className="jb:inline-block jb:h-24 jb:w-24 jb:shrink-0 jb:rounded-row jb:border jb:border-border-hairline"
      style={{ backgroundColor: colour }}
    />
  );
}

function ContrastTable({ mode, colours }: { mode: string; colours: Record<string, string> }) {
  return (
    <div>
      <h3 className="jb:mb-8 jb:text-section jb:font-medium">{mode}</h3>
      <table className="jb:w-full jb:border-collapse">
        <thead>
          <tr>
            <th className="jb:p-8 jb:text-left jb:text-xs jb:font-regular jb:text-text-secondary">
              Text role
            </th>
            <th className="jb:p-8 jb:text-right jb:text-xs jb:font-regular jb:text-text-secondary">
              on surface-panel
            </th>
            <th className="jb:p-8 jb:text-right jb:text-xs jb:font-regular jb:text-text-secondary">
              on fill-selected
            </th>
          </tr>
        </thead>
        <tbody>
          {TEXT_ROLES.map((role) => {
            const onPanel = contrastRatio(colours[role], colours['surface-panel']);
            const onSelected = contrastRatio(colours[role], colours['fill-selected']);
            return (
              <tr key={role}>
                <td className="jb:border-t jb:border-border-hairline jb:p-8 jb:text-xs">
                  {role}
                </td>
                <td className="jb:border-t jb:border-border-hairline jb:p-8 jb:text-right jb:text-xs jb:tabular-nums">
                  {formatContrast(onPanel)}
                </td>
                <td className="jb:border-t jb:border-border-hairline jb:p-8 jb:text-right jb:text-xs jb:tabular-nums">
                  {formatContrast(onSelected)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ColorSwatches() {
  return (
    <div className="jb:bg-surface-shell jb:font-sans jb:text-text-primary jb:min-h-screen jb:p-24">
      <div className="jb:mx-auto jb:flex jb:max-w-(--jb-measure-reading) jb:flex-col jb:gap-24">
        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Colour roles</h2>
          <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
            One swatch per sister role, with the light and dark token values.
          </p>
          <table className="jb:w-full jb:border-collapse">
            <thead>
              <tr>
                <th className="jb:p-8 jb:text-left jb:text-xs jb:font-regular jb:text-text-secondary">
                  Role
                </th>
                <th className="jb:p-8 jb:text-left jb:text-xs jb:font-regular jb:text-text-secondary">
                  Light
                </th>
                <th className="jb:p-8 jb:text-left jb:text-xs jb:font-regular jb:text-text-secondary">
                  Dark
                </th>
              </tr>
            </thead>
            <tbody>
              {ROLES.map((role) => (
                <tr key={role}>
                  <td className="jb:border-t jb:border-border-hairline jb:p-8 jb:text-xs jb:font-medium">
                    {role}
                  </td>
                  <td className="jb:border-t jb:border-border-hairline jb:p-8">
                    <span className="jb:flex jb:items-center jb:gap-8">
                      <Swatch colour={LIGHT[role]} />
                      <span className="jb:text-xs jb:text-text-secondary">{LIGHT[role]}</span>
                    </span>
                  </td>
                  <td className="jb:border-t jb:border-border-hairline jb:p-8">
                    <span className="jb:flex jb:items-center jb:gap-8">
                      <Swatch colour={DARK[role]} />
                      <span className="jb:text-xs jb:text-text-secondary">{DARK[role]}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Text contrast</h2>
          <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
            Computed WCAG 2.2 contrast for each text role on surface-panel and on fill-selected.
          </p>
          <div className="jb:grid jb:gap-24 jb:xl:grid-cols-2">
            <ContrastTable mode="Light" colours={LIGHT} />
            <ContrastTable mode="Dark" colours={DARK} />
          </div>
        </section>
      </div>
    </div>
  );
}
