import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';
import { Button, type ButtonVariant } from '../Button';
import type { IconName } from '../Icon/Icon';

export interface ToolbarGroupProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'children'> {
  /** Optional accessible name; renders the group with role="group". */
  label?: string;
  className?: string;
  children?: ReactNode;
}

export function ToolbarGroup({
  label,
  className,
  children,
  ...rest
}: ToolbarGroupProps) {
  return (
    <div
      data-toolbar-group=""
      role={label ? 'group' : undefined}
      aria-label={label}
      {...rest}
      className={[
        'jb:flex jb:min-w-[0px] jb:items-center jb:gap-(--jb-stack-related)',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </div>
  );
}

export interface ToolbarIconButtonProps
  extends Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    'className' | 'children' | 'aria-label'
  > {
  icon: IconName;
  /** Required accessible name; also the tooltip label. */
  label: string;
  variant?: ButtonVariant;
  className?: string;
}

export function ToolbarIconButton({
  icon,
  label,
  variant = 'ghost',
  className,
  ...rest
}: ToolbarIconButtonProps) {
  return (
    <Button
      variant={variant}
      size="icon"
      icon={icon}
      aria-label={label}
      className={className}
      {...rest}
    />
  );
}
