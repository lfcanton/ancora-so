import preview from '../../../.storybook/preview';
import { SiteFooter } from './SiteFooter';

const meta = preview.meta({
  title: 'Product/SiteFooter',
  component: SiteFooter,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary';

function FooterDemo({ current = null }: { current?: 'about' | null }) {
  return (
    <div className={SHELL}>
      <main className="jb:px-(--jb-page-gutter) jb:py-(--jb-page-top)">
        <h1 className="jb:m-[0px] jb:text-page-title jb:font-medium">Roles</h1>
      </main>
      <SiteFooter current={current} />
    </div>
  );
}

export const Default = meta.story({
  render: () => <FooterDemo />,
});

export const AboutCurrent = meta.story({
  render: () => <FooterDemo current="about" />,
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => <FooterDemo />,
});

export const Width320 = meta.story({
  render: () => (
    <div className="jb:w-[calc(320*1px)] jb:max-w-full">
      <FooterDemo />
    </div>
  ),
});
