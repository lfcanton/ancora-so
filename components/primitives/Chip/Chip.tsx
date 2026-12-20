'use client';

import type { ReactNode } from 'react';
import { Button } from '../Button';

type ChipFilterProps = {
  as: 'filter';
  property: string;
  value: string;
  onRemove: () => void;
  className?: string;
};

type ChipTagProps = {
  as?: 'tag';
  children: ReactNode;
  className?: string;
};

export type ChipProps = ChipFilterProps | ChipTagProps;

export function Chip(props: ChipProps) {
  if (props.as === 'filter') {
    const { property, value, onRemove, className } = props;
    const removeLabel = `Remove ${property} ${value}`;
    return (
      <span
        data-chip="filter"
        className={[
          'jb:inline-flex jb:h-(--jb-control-height) jb:max-w-full jb:items-center',
          'jb:gap-(--jb-inline-pair) jb:rounded-pill jb:bg-surface-raised jb:pl-12 jb:pr-4',
          'jb:text-button-label jb:text-text-secondary jb:ring-1 jb:ring-border-hairline',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <span className="jb:shrink-0 jb:text-text-secondary">{property}</span>
        <span className="jb:min-w-0 jb:truncate jb:text-text-primary">{value}</span>
        <span className="jb:inline-flex jb:shrink-0">
          <Button
            variant="ghost"
            size="icon-sm"
            icon="x"
            aria-label={removeLabel}
            onClick={onRemove}
            className="jb:relative jb:max-[760px]:after:absolute jb:max-[760px]:after:block jb:max-[760px]:after:content-[''] jb:max-[760px]:after:-inset-12"
          />
        </span>
      </span>
    );
  }

  const { children, className } = props;
  return (
    <span
      data-chip="tag"
      className={[
        'jb:inline-flex jb:h-(--jb-control-height-small) jb:items-center jb:rounded-pill',
        'jb:bg-surface-raised jb:px-8 jb:text-xs jb:text-text-secondary',
        'jb:ring-1 jb:ring-border-hairline',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </span>
  );
}
