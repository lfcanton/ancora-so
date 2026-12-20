import { clsx, cn } from './fixture-cn';

const standalone = clsx('jb:p-3', 'jb:rounded-pill');

function cva(...args: string[]) {
  return args.join(' ');
}

const variants = {
  sm: 'jb:p-3',
  lg: 'jb:bg-surface-panel',
};
const moduleBase = 'jb:rounded-pill';
const templateClass = `jb:gap-2`;
const joinedClasses = ['jb:mt-2', 'jb:text-text-secondary'].join(' ');
const concatenatedClasses = 'jb:border-hairline'.concat(' jb:mb-2');
const cvaClasses = cva('jb:p-3 jb:rounded-pill');
const plainText = 'Box office: p-[13px] bg-red-500 without the jb prefix';

export function GoodFixture({ active }: { active: boolean }) {
  return (
    <div
      data-extra={standalone}
      data-variants={variants.sm}
      data-base={moduleBase}
      data-template={templateClass}
      data-joined={joinedClasses}
      data-concatenated={concatenatedClasses}
      data-cva={cvaClasses}
      data-plain={plainText}
    >
      <p className="jb:bg-surface-panel jb:text-text-primary jb:rounded-pill" />
      <p className="jb:p-3 jb:gap-2 jb:font-medium" />
      <p className="jb:w-[calc(100%-264px)] jb:grid-cols-[minmax(0,1fr)_auto]" />
      <p className="jb:bg-(--x) jb:bg-surface-panel" />
      <p className={active ? 'jb:bg-surface-panel' : 'jb:p-0'} />
      <p className={cn('jb:p-3', active && 'jb:gap-2', `jb:font-medium`)} />
      <p style={{ margin: 0, padding: '0px', color: 'inherit' }} />
      <p
        style={{
          color: 'var(--jb-color-text-primary)',
          backgroundColor: 'var(--jb-color-surface-panel)',
          borderColor: 'var(--jb-color-border-hairline)',
        }}
      />
      <p className="jb:p-[0px] jb:rounded-[0]" />
      <svg aria-hidden="true" color="currentColor">
        <path fill="currentColor" stroke="none" />
        <defs>
          <stop stopColor="var(--jb-color-accent-moment)" />
        </defs>
      </svg>
    </div>
  );
}
