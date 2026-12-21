'use client';

import { useEffect, useState, type ElementType, type ReactNode } from 'react';
import { PRODUCT_NAME } from '../../../lib/brand';
import { Tabs } from '../../primitives/Tabs';
import { ToolbarGroup, ToolbarIconButton } from '../../primitives/Toolbar';
import { FOCUS_VISIBLE_RING } from '../../primitives/focusRing';

export { PRODUCT_NAME } from '../../../lib/brand';

export const SITE_HEADER_SECTIONS = ['roles', 'companies', 'about'] as const;
export type SiteHeaderSection = (typeof SITE_HEADER_SECTIONS)[number];

export interface SiteHeaderRailToggle {
  open: boolean;
  onToggle(): void;
  controls: string;
}

export interface SiteHeaderProps {
  /** The current page section; null on the job page and not-found. */
  current: SiteHeaderSection | null;
  /** Rail toggle descriptor, or null/omitted on pages without a rail (renders a spacer). */
  railToggle?: SiteHeaderRailToggle | null;
  /** Overrides PRODUCT_NAME, mainly for the 16-character width test (AC-K21). */
  name?: string;
  /** Link element for the product name and nav tabs (defaults to a plain anchor). */
  LinkComponent?: ElementType;
  className?: string;
}

const NAV_ITEMS: ReadonlyArray<{
  section: SiteHeaderSection;
  label: string;
  link: string;
}> = [
  { section: 'roles', label: 'Roles', link: '/' },
  { section: 'companies', label: 'Companies', link: '/companies' },
  { section: 'about', label: 'About', link: '/about' },
];

type NameLinkComponent = ElementType<{
  href: string;
  className?: string;
  children?: ReactNode;
  'data-site-header-name'?: string;
}>;

export function SiteHeader({
  current,
  railToggle = null,
  name = PRODUCT_NAME,
  LinkComponent = 'a',
  className,
}: SiteHeaderProps) {
  const [scrolled, setScrolled] = useState(false);
  const NameLink = LinkComponent as NameLinkComponent;

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 0);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const toggleLabel = railToggle?.open ? 'Hide filters' : 'Show filters';

  return (
    <header
      data-site-header=""
      data-scrolled={scrolled ? 'true' : 'false'}
      className={[
        'jb:sticky jb:top-[0px] jb:z-(--jb-z-index-sticky)',
        'jb:h-(--jb-header-height) jb:bg-surface-shell',
        'jb:font-sans jb:text-text-primary',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="jb:flex jb:h-full jb:w-full jb:items-center jb:gap-(--jb-stack-related) jb:pl-12 jb:pr-16">
      <ToolbarGroup className="jb:flex-1">
        {railToggle ? (
          <span
            data-site-header-rail-toggle=""
            className="jb:inline-flex jb:shrink-0"
          >
            <ToolbarIconButton
              icon="panel-left"
              label={toggleLabel}
              aria-pressed={railToggle.open}
              aria-controls={railToggle.controls}
              onClick={railToggle.onToggle}
            />
          </span>
        ) : (
          <span
            data-site-header-rail-toggle=""
            data-site-header-spacer=""
            aria-hidden="true"
            className="jb:inline-block jb:size-(--jb-control-height) jb:shrink-0"
          />
        )}
        <NameLink
          href="/"
          data-site-header-name=""
          className={[
            'jb:relative jb:inline-flex jb:min-w-[0px] jb:items-center jb:gap-(--jb-inline-icon) jb:whitespace-nowrap',
            'jb:mr-16 jb:text-brand jb:font-brand jb:font-bold jb:tracking-brand jb:text-text-primary jb:no-underline',
            FOCUS_VISIBLE_RING,
          ].join(' ')}
        >
          <svg
            data-site-header-mark=""
            viewBox="0 0 340 340"
            aria-hidden="true"
            focusable="false"
            fill="var(--jb-color-brand-mark)"
            className="jb:h-(--jb-brand-mark-height) jb:w-auto jb:shrink-0"
          >
            <path d="M1,170 A169,169 0 0 0 170,339 L170,281 A111,111 0 0 1 59,170 Z" />
            <path d="M170,281 A169,169 0 0 0 339,112 L281,112 A111,111 0 0 1 170,223 Z" />
            <polygon points="196,0 254,0 199,250 141,250" />
            <polygon points="96,98 128,52 240,52 208,98" />
          </svg>
          <span
            data-site-header-name-text=""
            className="jb:block jb:min-w-[0px] jb:truncate"
          >
            {name}
          </span>
        </NameLink>
      </ToolbarGroup>
      <Tabs
        label="Main"
        className="jb:shrink-0"
        LinkComponent={LinkComponent}
        items={NAV_ITEMS.map((item) => ({
          label: item.label,
          active: current === item.section,
          link: item.link,
        }))}
      />
      </div>
    </header>
  );
}
