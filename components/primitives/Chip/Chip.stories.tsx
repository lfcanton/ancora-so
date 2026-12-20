import { useState } from 'react';
import preview from '../../../.storybook/preview';
import { Chip } from './Chip';

const meta = preview.meta({
  title: 'Primitives/Chip',
  component: Chip,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24';

type FilterDemoItem = { id: string; property: string; value: string };

function FilterDemo({ initial }: { initial: FilterDemoItem[] }) {
  const [items, setItems] = useState(initial);
  return (
    <div
      data-chip-row=""
      className="jb:flex jb:w-[calc(390*1px)] jb:max-w-full jb:flex-wrap jb:items-center jb:gap-(--jb-stack-related)"
    >
      {items.length === 0 ? (
        <span className="jb:text-ui jb:text-text-secondary">No filters</span>
      ) : (
        items.map((item) => (
          <Chip
            key={item.id}
            as="filter"
            property={item.property}
            value={item.value}
            onRemove={() =>
              setItems((current) => current.filter((entry) => entry.id !== item.id))
            }
          />
        ))
      )}
    </div>
  );
}

export const Filter = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <h2 className="jb:mb-16 jb:text-page-title jb:font-medium">Chip · filter</h2>
        <FilterDemo
          initial={[
            { id: 'level', property: 'Level', value: 'Senior' },
            { id: 'mode', property: 'Work mode', value: 'Remote' },
            { id: 'country', property: 'Country', value: 'Spain' },
          ]}
        />
      </div>
    </div>
  ),
});

export const FilterLongValue = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={`${PANEL} jb:max-w-full`}>
        <h2 className="jb:mb-16 jb:text-page-title jb:font-medium">
          Chip · filter · long value at 390
        </h2>
        <div className="jb:w-[calc(390*1px)] jb:max-w-full">
          <Chip
            as="filter"
            property="Remote from"
            value="The United Kingdom and Ireland, excluding London and remote-first only"
            onRemove={() => {}}
          />
        </div>
      </div>
    </div>
  ),
});

export const Tag = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <h2 className="jb:mb-16 jb:text-page-title jb:font-medium">Chip · tag</h2>
        <div className="jb:flex jb:flex-wrap jb:items-center jb:gap-(--jb-stack-related)">
          <Chip as="tag">Figma</Chip>
          <Chip as="tag">Design systems</Chip>
          <Chip as="tag">User research</Chip>
          <Chip as="tag">Prototyping</Chip>
        </div>
      </div>
    </div>
  ),
});

export const Wrapped = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <h2 className="jb:mb-16 jb:text-page-title jb:font-medium">
          Chip · wrapped row (stack-related 8)
        </h2>
        <FilterDemo
          initial={[
            { id: 'level', property: 'Level', value: 'Senior' },
            { id: 'mode', property: 'Work mode', value: 'Remote' },
            { id: 'country', property: 'Country', value: 'Spain' },
            { id: 'salary', property: 'Salary', value: 'Published' },
            { id: 'type', property: 'Type', value: 'Full time' },
          ]}
        />
      </div>
    </div>
  ),
});
