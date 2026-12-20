import { useEffect, useState } from 'react';
import preview from '../../../.storybook/preview';
import { Tabs } from '../Tabs';
import { FOCUS_VISIBLE_RING } from '../focusRing';
import { ToolbarGroup, ToolbarIconButton } from './Toolbar';

const meta = preview.meta({
  title: 'Primitives/Toolbar',
  component: ToolbarGroup,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';

export const Group = meta.story({
  render: () => (
    <div className={SHELL}>
      <ToolbarGroup label="Toolbar actions" className="jb:flex-wrap">
        <ToolbarIconButton
          icon="panel-left"
          label="Show filters"
          aria-controls="filters"
          aria-pressed={false}
        />
        <ToolbarIconButton icon="sliders-horizontal" label="More filters" />
        <ToolbarIconButton icon="bell" label="Email alerts" />
        <ToolbarIconButton icon="plus" label="Suggest a company" disabled />
      </ToolbarGroup>
      <div id="filters" hidden />
    </div>
  ),
});

function SiteHeaderDemo() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 0);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary">
      <header
        data-site-header=""
        data-scrolled={scrolled ? 'true' : 'false'}
        className={[
          'jb:sticky jb:top-[0px] jb:z-(--jb-z-index-sticky) jb:flex jb:h-(--jb-header-height) jb:items-center',
          'jb:gap-(--jb-stack-related) jb:border-b jb:bg-surface-shell jb:px-12',
          scrolled ? 'jb:border-divider' : 'jb:border-transparent',
        ].join(' ')}
      >
        <ToolbarGroup className="jb:flex-1">
          <ToolbarIconButton
            icon="panel-left"
            label="Show filters"
            aria-controls="filters"
            aria-pressed={false}
          />
          <a
            href="#home"
            className={[
              'jb:relative jb:min-w-[0px] jb:truncate jb:text-section jb:font-medium jb:text-text-primary jb:no-underline',
              FOCUS_VISIBLE_RING,
            ].join(' ')}
          >
            Job Board Europe
          </a>
        </ToolbarGroup>
        <Tabs
          label="Main"
          className="jb:shrink-0"
          items={[
            { label: 'Roles', active: true, link: '#roles' },
            { label: 'Companies', active: false, link: '#companies' },
            { label: 'About', active: false, link: '#about' },
          ]}
        />
      </header>
      <div className="jb:flex jb:flex-col jb:gap-(--jb-stack-block) jb:p-24">
        <p className="jb:m-[0px] jb:text-ui jb:text-text-secondary">
          Scroll down: the hairline appears only once content is under the header.
        </p>
        <div
          aria-hidden="true"
          className="jb:h-[calc(100vh*2)] jb:rounded-card jb:bg-surface-well"
        />
      </div>
      <div id="filters" hidden />
    </div>
  );
}

export const SiteHeader = meta.story({
  render: () => <SiteHeaderDemo />,
});
