import preview from '../../../.storybook/preview';
import { Button } from '../Button';
import { Section } from './Section';

const meta = preview.meta({
  title: 'Primitives/Section',
  component: Section,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const STACK = 'jb:flex jb:max-w-(--jb-measure-reading) jb:flex-col jb:gap-(--jb-stack-block)';

export const PageLevel = meta.story({
  render: () => (
    <div className={SHELL}>
      <Section
        level="page"
        title="Senior product designer"
        description="Remote from Spain · Full time"
      />
    </div>
  ),
});

export const GroupLevel = meta.story({
  render: () => (
    <div className={SHELL}>
      <Section level="group" title="The basics" />
    </div>
  ),
});

export const Quiet = meta.story({
  render: () => (
    <div className={SHELL}>
      <Section level="group" title="The basics" quiet />
    </div>
  ),
});

export const LabelLevel = meta.story({
  render: () => (
    <div className={SHELL}>
      <Section level="label" title="Missing a company?" />
    </div>
  ),
});

export const WithCount = meta.story({
  render: () => (
    <div className={SHELL}>
      <Section
        level="group"
        title="Level"
        count={27}
        description="Individual contributor and management roles."
      />
    </div>
  ),
});

export const WithActions = meta.story({
  render: () => (
    <div className={SHELL}>
      <Section
        level="group"
        title="Filters"
        actions={
          <Button variant="ghost" size="small">
            Reset
          </Button>
        }
      />
    </div>
  ),
});

export const RolesHeader = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={STACK}>
        <Section
          level="group"
          title="Roles"
          count={27}
          description="Every role here was checked at its source in the last 8 hours. When a posting doesn't say something, it reads “Not stated”."
        />
      </div>
    </div>
  ),
});
