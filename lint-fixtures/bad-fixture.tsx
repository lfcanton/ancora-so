import { clsx, cn } from './fixture-cn';

const standalone = clsx('jb:p-3', 'jb:rounded-[6px]');

function cva(...args: string[]) {
  return args.join(' ');
}

const variants = {
  sm: 'jb:p-[7px]',
  lg: 'jb:bg-lime-500',
};
const moduleBase = 'jb:rounded-[11px]';
const templateClass = `jb:gap-[11px]`;
const joinedClasses = ['jb:mt-[9px]', 'jb:text-cyan-500'].join(' ');
const concatenatedClasses = 'jb:border-[1.5px]'.concat(' jb:mb-[5px]');
const cvaClasses = cva('jb:p-[15px] jb:bg-violet-500');

export function BadFixture() {
  return (
    <div
      data-extra={standalone}
      data-variants={variants.sm}
      data-base={moduleBase}
      data-template={templateClass}
      data-joined={joinedClasses}
      data-concatenated={concatenatedClasses}
      data-cva={cvaClasses}
    >
      <p className="jb:p-[13px] jb:rounded-[10px] jb:bg-[#fff] jb:text-[rgb(35,38,43)] jb:w-[37px]" />
      <p className="jb:bg-red-500 jb:text-gray-700 jb:border-slate-200" />
      <p className="jb:bg-[var(--x)]" />
      <p className={cn('jb:p-3', 'jb:gap-[13px]', 'jb:text-sky-500')} />
      <p className={`jb:font-medium jb:mb-[14px]`} />
      <p style={{ color: '#23262b', backgroundColor: 'rgb(255, 255, 255)' }} />
      <p style={{ borderColor: 'hsl(210 10% 50%)', padding: 13, marginLeft: '12px' }} />
      <p style={{ color: 'red' }} />
      <p style={{ color: 'white' }} />
      <p style={{ color: 'black' }} />
      <p style={{ color: 'rebeccapurple' }} />
      <p style={{ color: 'transparent' }} />
      <p style={{ color: 'currentColor' }} />
      <p style={{ background: 'beige' }} />
      <p
        style={{
          gap: 8,
          width: 18,
          height: 18,
          inset: 4,
          fontSize: 14,
          lineHeight: 1.5,
          borderRadius: 8,
          borderWidth: 2,
        }}
      />
      <svg aria-hidden="true">
        <path fill="#fff" stroke="red" />
        <path fill="rgb(1, 2, 3)" color="hsl(0 0% 0%)" />
        <path fill="rebeccapurple" />
        <defs>
          <stop stopColor="#000" />
        </defs>
      </svg>
    </div>
  );
}
