import preview from '../../../.storybook/preview';
import { Button } from '../Button';
import { TextLink } from '../TextLink';
import { EmptyState } from './EmptyState';

const meta = preview.meta({
  title: 'Primitives/EmptyState',
  component: EmptyState,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';

export const NoMatch = meta.story({
  render: () => (
    <div className={SHELL}>
      <EmptyState
        icon="search"
        title="No roles match"
        description="Removing the level filter would show 4 roles."
        actions={
          <>
            <Button variant="secondary">Clear all filters</Button>
            <Button variant="primary">Clear level</Button>
          </>
        }
      />
    </div>
  ),
});

export const OnlyPrimary = meta.story({
  render: () => (
    <div className={SHELL}>
      <EmptyState
        icon="search"
        title="No roles match"
        description="No single filter is the cause. Try a wider search."
        actions={<Button variant="primary">Clear all filters</Button>}
      />
    </div>
  ),
});

export const DelayedEmpty = meta.story({
  render: () => (
    <div className={SHELL}>
      <EmptyState
        icon="rotate-cw"
        title="Nothing we can vouch for right now"
        description="Our last update is late, and no role in this view was rechecked in the last 8 hours, so none are shown. This page updates by itself when the next check lands."
      />
    </div>
  ),
});

export const Error = meta.story({
  render: () => (
    <div className={SHELL}>
      <EmptyState
        role="alert"
        icon="rotate-cw"
        title="Roles could not load"
        description="You see nothing rather than something out of date. Try again in a moment."
        actions={<Button variant="primary">Try again</Button>}
      />
    </div>
  ),
});

export const Gone = meta.story({
  render: () => (
    <div className={SHELL}>
      <EmptyState
        kind="gone"
        icon="search"
        title="This role has closed"
        description="The company closed this posting on Dec 12, so it is no longer open."
        actions={
          <TextLink href="#roles">see all roles</TextLink>
        }
      />
    </div>
  ),
});
