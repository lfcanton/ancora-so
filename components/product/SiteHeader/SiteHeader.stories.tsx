import { useEffect, useState } from 'react';
import preview from '../../../.storybook/preview';
import { SiteHeader, type SiteHeaderSection } from './SiteHeader';

const meta = preview.meta({
  title: 'Product/SiteHeader',
  component: SiteHeader,
});

const SHELL = 'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary';
const TALL = 'jb:min-h-[calc(200vh)] jb:p-24';

function HeaderDemo({
  initialOpen = true,
  current = 'roles',
  name,
  hasRail = true,
  scrolled = false,
}: {
  initialOpen?: boolean;
  current?: SiteHeaderSection | null;
  name?: string;
  hasRail?: boolean;
  scrolled?: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);

  useEffect(() => {
    window.scrollTo(0, 0);
    if (!scrolled) return undefined;
    const timer = window.setTimeout(() => window.scrollTo(0, 400), 30);
    return () => window.clearTimeout(timer);
  }, [scrolled]);

  return (
    <div className={SHELL}>
      <SiteHeader
        current={current}
        name={name}
        railToggle={
          hasRail
            ? {
                open,
                onToggle: () => setOpen((value) => !value),
                controls: 'filters',
              }
            : null
        }
      />
      {hasRail ? <div id="filters" hidden /> : null}
      <main data-site-header-demo="" className={TALL}>
        <h1 className="jb:m-[0px] jb:text-page-title jb:font-medium">Roles</h1>
        <p className="jb:mt-8 jb:text-ui jb:text-text-secondary">
          Scroll down: the hairline appears only once content is under the header.
        </p>
        <div
          aria-hidden="true"
          className="jb:mt-16 jb:h-[calc(160vh)] jb:rounded-card jb:bg-surface-well"
        />
      </main>
    </div>
  );
}

export const RolesCurrent = meta.story({
  render: () => <HeaderDemo current="roles" />,
});

export const CompaniesCurrent = meta.story({
  render: () => <HeaderDemo current="companies" />,
});

export const NoRailToggle = meta.story({
  render: () => <HeaderDemo current={null} hasRail={false} />,
});

export const LongName = meta.story({
  render: () => <HeaderDemo current="roles" name="Northstar Studio" />,
});

export const RailOpen = meta.story({
  render: () => <HeaderDemo initialOpen current="roles" />,
});

export const RailClosed = meta.story({
  render: () => <HeaderDemo initialOpen={false} current="roles" />,
});

export const ScrolledHairline = meta.story({
  render: () => <HeaderDemo current="roles" scrolled />,
});

export const Narrow320 = meta.story({
  render: () => (
    <div className="jb:w-[calc(320*1px)] jb:max-w-full">
      <HeaderDemo current="roles" name="Northstar Studio" />
    </div>
  ),
});

export const BrandLockupLight = meta.story({
  globals: { theme: 'light' },
  render: () => <HeaderDemo current="roles" hasRail={false} />,
});

export const BrandLockupDark = meta.story({
  globals: { theme: 'dark' },
  render: () => <HeaderDemo current="roles" hasRail={false} />,
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => <HeaderDemo current="roles" />,
});
