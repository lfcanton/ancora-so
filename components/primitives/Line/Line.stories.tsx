import preview from '../../../.storybook/preview';
import { Line } from './Line';

const meta = preview.meta({
  title: 'Primitives/Line',
  component: Line,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const STACK = 'jb:flex jb:max-w-(--jb-measure-reading) jb:flex-col jb:gap-(--jb-stack-block)';
const NARROW = 'jb:w-[calc(390*1px)] jb:max-w-full';

export const Quiet = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={STACK}>
        <Line tone="quiet">Added Level Senior</Line>
        <Line tone="quiet" wraps>
          Every role here was checked at its source in the last 8 hours. When a posting
          doesn&apos;t say something, it reads &ldquo;Not stated&rdquo;.
        </Line>
      </div>
    </div>
  ),
});

export const Notice = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={STACK}>
        <Line tone="notice" wraps>
          <strong className="jb:font-medium jb:text-text-primary">Data delayed.</strong>{' '}
          Last update 8 h ago. Roles we couldn&apos;t recheck in the last 8 hours are
          hidden.
        </Line>
      </div>
    </div>
  ),
});

export const WrappedAtNarrow = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={NARROW}>
        <Line tone="notice" wraps>
          <strong className="jb:font-medium jb:text-text-primary">Data delayed.</strong>{' '}
          Last update 8 h ago. Roles we couldn&apos;t recheck in the last 8 hours are
          hidden.
        </Line>
      </div>
    </div>
  ),
});
