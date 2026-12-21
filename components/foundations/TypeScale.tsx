import { PRODUCT_NAME } from '../../lib/brand';
import { tokens } from './tokens';

const TYPE_STYLES = [
  { token: 'text-2xs', className: 'jb:text-2xs', sample: 'Meta and table headers' },
  { token: 'text-xs', className: 'jb:text-xs', sample: 'Checked 3 h ago · Posted 60+ days ago' },
  { token: 'text-button-label', className: 'jb:text-button-label', sample: 'Open posting' },
  { token: 'text-header-title', className: 'jb:text-header-title', sample: PRODUCT_NAME },
  { token: 'text-ui', className: 'jb:text-ui', sample: 'Product designer at Northstar Studio' },
  { token: 'text-section', className: 'jb:text-section', sample: 'Roles 27' },
  { token: 'text-page-title', className: 'jb:text-page-title', sample: 'Roles in Spain' },
];

export function TypeScale() {
  return (
    <div className="jb:bg-surface-shell jb:font-sans jb:text-text-primary jb:min-h-screen jb:p-24">
      <div className="jb:mx-auto jb:flex jb:max-w-(--jb-measure-reading) jb:flex-col jb:gap-24">
        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Type scale</h2>
          <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
            Weights 400 and 500 only. Text uses the system stack with self-hosted Inter
            (Latin, 400 and 500) as fallback.
          </p>
          <div className="jb:flex jb:flex-col">
            {TYPE_STYLES.map((style) => (
              <div
                key={style.token}
                className="jb:grid jb:grid-cols-[var(--jb-col-xl)_minmax(0,1fr)] jb:items-baseline jb:gap-16 jb:border-t jb:border-border-hairline jb:py-16"
              >
                <div className="jb:flex jb:flex-col jb:gap-4">
                  <code className="jb:text-xs jb:font-medium">{style.token}</code>
                  <span className="jb:text-xs jb:text-text-tertiary">
                    {tokens.light[style.token]} /{' '}
                    {tokens.light[`${style.token}--line-height`]}
                  </span>
                </div>
                <p className={`${style.className} jb:m-0 jb:truncate`}>
                  {style.sample}
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
