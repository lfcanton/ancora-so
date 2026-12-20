import preview from '../../../.storybook/preview';
import { CompaniesCta } from './CompaniesCta';

const meta = preview.meta({
  title: 'Product/CompaniesCta',
  component: CompaniesCta,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:mx-auto jb:w-full jb:max-w-[calc(720*1px)] jb:bg-surface-panel jb:px-(--jb-page-gutter) jb:pt-(--jb-page-top) jb:pb-32';
const NARROW = 'jb:mx-auto jb:w-[calc(390*1px)] jb:max-w-full';

export const Primary = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <CompaniesCta onSuggest={() => {}} />
      </div>
    </div>
  ),
});

export const FormOpenSecondary = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <CompaniesCta onSuggest={() => {}} formOpen />
      </div>
    </div>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <CompaniesCta onSuggest={() => {}} />
      </div>
    </div>
  ),
});

export const Width390 = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={NARROW}>
        <div className={PANEL}>
          <CompaniesCta onSuggest={() => {}} />
        </div>
      </div>
    </div>
  ),
});
