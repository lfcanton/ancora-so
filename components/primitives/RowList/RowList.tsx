'use client';

import type { AriaRole, HTMLAttributes, ReactNode } from 'react';
import { RowContext, type RowIn } from '../Row/Row';
import { Section } from '../Section';

export const ROW_LIST_IN = ['panel', 'page'] as const;
export type RowListIn = (typeof ROW_LIST_IN)[number];

export const ROW_LIST_GROUP = ['none', 'key'] as const;
export type RowListGroupMode = (typeof ROW_LIST_GROUP)[number];

export interface RowListGroup {
  key: string;
  label: ReactNode;
  count?: number;
  items: ReactNode;
}

export interface RowListProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'children'> {
  /** Placement: inside a panel (fill-selected) or on the page ground (raised + hairline). */
  in?: RowListIn;
  /** None for a plain list, key for a Section group header per key with a count. */
  group?: RowListGroupMode;
  groups?: RowListGroup[];
  /** Default is ul/li; override for a table/grid later. */
  role?: AriaRole;
  className?: string;
  children?: ReactNode;
}

const LIST_CLASSES = 'jb:m-[0px] jb:flex jb:w-full jb:flex-col jb:list-none jb:p-[0px]';

export function RowList({
  in: placement = 'panel',
  group = 'none',
  groups = [],
  role,
  className,
  children,
  ...rest
}: RowListProps) {
  const context = {
    in: placement as RowIn,
    rowRole:
      role === 'table' || role === 'grid' ? ('row' as AriaRole) : undefined,
  };
  const listClasses = [LIST_CLASSES, className].filter(Boolean).join(' ');

  if (group === 'key') {
    return (
      <RowContext.Provider value={context}>
        <div
          data-row-list=""
          data-in={placement}
          data-group="key"
          {...rest}
          className={[
            'jb:flex jb:w-full jb:flex-col jb:gap-(--jb-stack-block)',
            className,
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {groups.map((item) => (
            <div
              key={item.key}
              data-row-group={item.key}
              className="jb:flex jb:flex-col"
            >
              <Section level="group" title={item.label} count={item.count} />
              {role ? (
                <div role={role} data-row-group-list="" className={LIST_CLASSES}>
                  {item.items}
                </div>
              ) : (
                <ul data-row-group-list="" className={LIST_CLASSES}>
                  {item.items}
                </ul>
              )}
            </div>
          ))}
        </div>
      </RowContext.Provider>
    );
  }

  if (role) {
    return (
      <RowContext.Provider value={context}>
        <div
          data-row-list=""
          data-in={placement}
          data-group="none"
          role={role}
          {...rest}
          className={listClasses}
        >
          {children}
        </div>
      </RowContext.Provider>
    );
  }

  return (
    <RowContext.Provider value={context}>
      <ul
        data-row-list=""
        data-in={placement}
        data-group="none"
        {...(rest as HTMLAttributes<HTMLUListElement>)}
        className={listClasses}
      >
        {children}
      </ul>
    </RowContext.Provider>
  );
}
