import preview from '../../../.storybook/preview';
import {
  Mark,
  MARK_SIZES,
  MARK_STATUSES,
  type MarkSize,
  type MarkStatus,
} from './Mark';

const meta = preview.meta({
  title: 'Primitives/Mark',
  component: Mark,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24';

const LOGO =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' fill='%233b5bdb'/%3E%3Ccircle cx='12' cy='12' r='5' fill='white'/%3E%3C/svg%3E";

const STATUS_LABELS: Record<MarkStatus, string> = {
  fresh: 'Fresh',
  delayed: 'Delayed',
  closed: 'Closed',
  checking: 'Checking',
};

function SizeLabel({ size }: { size: MarkSize }) {
  return <code className="jb:text-xs jb:text-text-secondary">{size}</code>;
}

function Gallery() {
  return (
    <div className="jb:flex jb:flex-col jb:gap-24">
      {(['source', 'initial', 'broken'] as const).map((kind) => (
        <section key={kind} className={PANEL}>
          <h2 className="jb:mb-12 jb:text-section jb:font-medium">
            {kind === 'source'
              ? 'Source · raster logo'
              : kind === 'initial'
                ? 'Initial · grey tile'
                : 'Broken image · falls back to initial'}
          </h2>
          <div className="jb:flex jb:items-end jb:gap-24">
            {MARK_SIZES.map((size) => (
              <div key={size} className="jb:flex jb:flex-col jb:items-center jb:gap-8">
                {kind === 'initial' ? (
                  <Mark of="initial" size={size} name="Northstar Studio" />
                ) : (
                  <Mark
                    of="source"
                    size={size}
                    name="Northstar Studio"
                    src={kind === 'broken' ? '/missing-company-logo.png' : LOGO}
                  />
                )}
                <SizeLabel size={size} />
              </div>
            ))}
          </div>
        </section>
      ))}
      <section className={PANEL}>
        <h2 className="jb:mb-12 jb:text-section jb:font-medium">Status dots</h2>
        <div className="jb:flex jb:items-center jb:gap-24">
          {MARK_STATUSES.map((status) => (
            <div
              key={status}
              className="jb:flex jb:flex-col jb:items-center jb:gap-8"
            >
              <Mark of="status" size={24} status={status} />
              <code className="jb:text-xs jb:text-text-secondary">
                {STATUS_LABELS[status]}
              </code>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function SizesStory({ kind }: { kind: 'source' | 'initial' | 'broken' }) {
  return (
    <div className={SHELL}>
      <div className={PANEL}>
        <h2 className="jb:mb-16 jb:text-page-title jb:font-medium">
          Mark · {kind}
        </h2>
        <div className="jb:flex jb:items-end jb:gap-24">
          {MARK_SIZES.map((size) => (
            <div key={size} className="jb:flex jb:flex-col jb:items-center jb:gap-8">
              {kind === 'initial' ? (
                <Mark of="initial" size={size} name="Northstar Studio" />
              ) : (
                <Mark
                  of="source"
                  size={size}
                  name="Northstar Studio"
                  src={kind === 'broken' ? '/missing-company-logo.png' : LOGO}
                />
              )}
              <SizeLabel size={size} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export const Source = meta.story({
  globals: { theme: 'light' },
  render: () => <SizesStory kind="source" />,
});

export const Initial = meta.story({
  globals: { theme: 'light' },
  render: () => <SizesStory kind="initial" />,
});

export const BrokenImage = meta.story({
  globals: { theme: 'light' },
  render: () => <SizesStory kind="broken" />,
});

export const Status = meta.story({
  globals: { theme: 'light' },
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <h2 className="jb:mb-16 jb:text-page-title jb:font-medium">Mark · status</h2>
        <div className="jb:flex jb:items-center jb:gap-24">
          {MARK_STATUSES.map((status) => (
            <div
              key={status}
              className="jb:flex jb:flex-col jb:items-center jb:gap-8"
            >
              <Mark of="status" size={16} status={status} />
              <code className="jb:text-xs jb:text-text-secondary">
                {STATUS_LABELS[status]}
              </code>
            </div>
          ))}
        </div>
      </div>
    </div>
  ),
});

export const Light = meta.story({
  globals: { theme: 'light' },
  render: () => (
    <div className={SHELL}>
      <Gallery />
    </div>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <div className={SHELL}>
      <Gallery />
    </div>
  ),
});
