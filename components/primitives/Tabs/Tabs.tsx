import type { ElementType } from 'react';
import { Count } from '../Count';
import { FOCUS_VISIBLE_RING, FOCUS_VISIBLE_RING_BORDERED } from '../focusRing';

export interface TabItem {
  label: string;
  active: boolean;
  link: string;
  count?: number;
}

export interface TabsProps {
  items: TabItem[];
  label?: string;
  className?: string;
  /** Link element used for each tab; defaults to a plain anchor (pass next/link in the app). */
  LinkComponent?: ElementType;
}

export function Tabs({ items, label, className, LinkComponent = 'a' }: TabsProps) {
  const Link = LinkComponent;
  return (
    <nav
      aria-label={label}
      className={['jb:flex jb:items-center jb:gap-4', className].filter(Boolean).join(' ')}
    >
      {items.map((item) => (
        <Link
          key={item.link + item.label}
          href={item.link}
          aria-current={item.active ? 'page' : undefined}
          className={[
            'jb:relative jb:inline-flex jb:h-(--jb-control-height) jb:items-center jb:gap-(--jb-inline-icon)',
            'jb:rounded-pill jb:px-12 jb:text-button-label jb:font-medium jb:no-underline jb:whitespace-nowrap',
            item.active ? FOCUS_VISIBLE_RING_BORDERED : FOCUS_VISIBLE_RING,
            item.active
              ? 'jb:bg-surface-chosen jb:text-text-primary jb:ring-1 jb:ring-border-hairline'
              : 'jb:bg-transparent jb:text-text-secondary jb:hover:bg-fill-hover jb:hover:text-text-primary',
          ].join(' ')}
        >
          {item.label}
          {item.count !== undefined ? (
            <Count as="number">{item.count}</Count>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}
