import preview from '../../../.storybook/preview';
import { Fuse } from './Fuse';

const meta = preview.meta({
  title: 'Product/Fuse',
  component: Fuse,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:inline-flex jb:flex-col jb:items-end jb:gap-16 jb:rounded-card jb:bg-surface-panel jb:p-16 jb:ring-1 jb:ring-border-hairline';
const RECEIPT_PANEL =
  'jb:block jb:rounded-card jb:bg-surface-panel jb:p-16 jb:ring-1 jb:ring-border-hairline';
const RECEIPT_STACK = 'jb:inline-flex jb:flex-col jb:items-start jb:gap-16';

export const TenMinutes = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <Fuse age={10 / 60} />
      </div>
    </div>
  ),
});

export const ThreeHours = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <Fuse age={3} />
      </div>
    </div>
  ),
});

export const SevenHours = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <Fuse age={7} />
      </div>
    </div>
  ),
});

export const SsrFallback = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className="jb:inline-flex jb:flex-wrap jb:items-start jb:gap-24">
        <div className={PANEL}>
          <Fuse age={null} fallback="Dec 20, 10:42 UTC" />
        </div>
        <div className={RECEIPT_PANEL}>
          <Fuse variant="receipt" age={null} fallback="Dec 20, 10:42 UTC" />
        </div>
      </div>
    </div>
  ),
});

export const ColumnAndReceipt = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className="jb:inline-flex jb:flex-wrap jb:items-start jb:gap-24">
        <div className={PANEL}>
          <Fuse age={10 / 60} />
          <Fuse age={3} />
          <Fuse age={7} />
        </div>
        <div className={RECEIPT_STACK}>
          <div className={RECEIPT_PANEL}>
            <Fuse variant="receipt" age={10 / 60} />
          </div>
          <div className={RECEIPT_PANEL}>
            <Fuse variant="receipt" age={3} />
          </div>
          <div className={RECEIPT_PANEL}>
            <Fuse variant="receipt" age={7} />
          </div>
        </div>
      </div>
    </div>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <div className={SHELL}>
      <div className="jb:inline-flex jb:flex-wrap jb:items-start jb:gap-24">
        <div className={PANEL}>
          <Fuse age={10 / 60} />
          <Fuse age={3} />
          <Fuse age={7} />
          <Fuse age={null} fallback="Dec 20, 10:42 UTC" />
        </div>
        <div className={RECEIPT_STACK}>
          <div className={RECEIPT_PANEL}>
            <Fuse variant="receipt" age={10 / 60} />
          </div>
          <div className={RECEIPT_PANEL}>
            <Fuse variant="receipt" age={3} />
          </div>
          <div className={RECEIPT_PANEL}>
            <Fuse variant="receipt" age={7} />
          </div>
        </div>
      </div>
    </div>
  ),
});
