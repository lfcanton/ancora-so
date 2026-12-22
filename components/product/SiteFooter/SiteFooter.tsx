import type { ElementType, ReactNode } from 'react';
import { FOCUS_VISIBLE_RING } from '../../primitives/focusRing';

export interface SiteFooterProps {
  /** Link element for the footer links (defaults to a plain anchor). */
  LinkComponent?: ElementType;
  /** Marks About as the current page on the About page. */
  current?: 'about' | null;
  className?: string;
}

type FooterLinkComponent = ElementType<{
  href: string;
  className?: string;
  children?: ReactNode;
  'aria-current'?: 'page';
  'data-site-footer-link'?: string;
}>;

const FOOTER_CLASS =
  'jb:w-full jb:px-(--jb-page-gutter) jb:pt-(--jb-stack-section) jb:pb-32';
const LINKS_CLASS =
  'jb:flex jb:flex-wrap jb:items-center jb:gap-x-24 jb:gap-y-8';
const LINK_CLASS = [
  'jb:relative jb:inline jb:text-button-label jb:text-text-secondary jb:underline jb:underline-offset-4',
  FOCUS_VISIBLE_RING,
  // On phones the text box stays its size while the touch hit area grows to
  // 44 px tall (12 px above and below the 20 px line). ::before is the ring.
  "jb:max-[760px]:after:absolute jb:max-[760px]:after:block jb:max-[760px]:after:content-['']",
  'jb:max-[760px]:after:-left-8 jb:max-[760px]:after:-right-8 jb:max-[760px]:after:-top-12 jb:max-[760px]:after:-bottom-12',
].join(' ');

const LINKS: ReadonlyArray<{
  key: 'about' | 'privacy';
  label: string;
  href: string;
}> = [
  { key: 'about', label: 'About', href: '/about' },
  { key: 'privacy', label: 'Privacy', href: '/about#about-privacy' },
];

/**
 * Site footer (J101 O1): the page's single contentinfo landmark with two
 * quiet text links, About and Privacy. No navigation landmark, no copyright
 * year and no extra copy.
 */
export function SiteFooter({
  LinkComponent = 'a',
  current = null,
  className,
}: SiteFooterProps) {
  const Link = LinkComponent as FooterLinkComponent;

  return (
    <footer
      data-site-footer=""
      className={[FOOTER_CLASS, className].filter(Boolean).join(' ')}
    >
      <div data-site-footer-links="" className={LINKS_CLASS}>
        {LINKS.map((item) => (
          <Link
            key={item.key}
            href={item.href}
            data-site-footer-link={item.key}
            aria-current={
              item.key === 'about' && current === 'about' ? 'page' : undefined
            }
            className={LINK_CLASS}
          >
            {item.label}
          </Link>
        ))}
      </div>
    </footer>
  );
}
