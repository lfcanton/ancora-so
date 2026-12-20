import preview from '../../../.storybook/preview';
import { FactList } from './FactList';

const meta = preview.meta({
  title: 'Product/FactsBody/FactList',
  component: FactList,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const STACK = 'jb:flex jb:w-full jb:max-w-(--jb-measure-reading) jb:flex-col jb:gap-(--jb-stack-block)';
const WIDTH_390 = 'jb:mx-auto jb:w-[calc(390*1px)] jb:max-w-full';

const BASIC_ITEMS = [
  { label: 'Level', value: 'Senior' },
  { label: 'Work mode', value: 'Hybrid' },
  { label: 'Salary', value: '€75k–90k / year' },
  { label: 'Posted', value: 'Dec 18' },
  { label: 'First seen', value: 'Dec 18' },
];

const UNKNOWN_ITEMS = [
  { label: 'Level', value: null },
  { label: 'Work mode', value: 'Remote' },
  { label: 'Remote from', value: null },
  { label: 'Salary', value: null },
  { label: 'Posted', value: null },
];

export const Basics = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={STACK}>
        <FactList items={BASIC_ITEMS} />
      </div>
    </div>
  ),
});

export const WithNotStated = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={STACK}>
        <FactList items={UNKNOWN_ITEMS} />
      </div>
    </div>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <div className={SHELL}>
      <div className={STACK}>
        <FactList items={BASIC_ITEMS} />
      </div>
    </div>
  ),
});

export const Width390 = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={WIDTH_390}>
        <FactList items={BASIC_ITEMS} />
      </div>
    </div>
  ),
});
