import preview from '../../../.storybook/preview';
import { Surface } from './Surface';

const meta = preview.meta({
  title: 'Primitives/Surface',
  component: Surface,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const STACK = 'jb:flex jb:max-w-(--jb-measure-reading) jb:flex-col jb:gap-(--jb-stack-block)';
const BODY = 'jb:p-(--jb-inset-card) jb:text-ui jb:text-text-secondary';

function SurfaceSample({ label }: { label: string }) {
  return (
    <Surface tone="raised" className={BODY}>
      {label}
    </Surface>
  );
}

export const Raised = meta.story({
  render: () => (
    <div className={SHELL}>
      <Surface tone="raised" className={BODY}>
        Raised surface: radius 12, hairline ring, no layout border.
      </Surface>
    </div>
  ),
});

export const Well = meta.story({
  render: () => (
    <div className={SHELL}>
      <Surface tone="well" className={BODY}>
        Well surface: fill soft with no border.
      </Surface>
    </div>
  ),
});

export const Selected = meta.story({
  render: () => (
    <div className={SHELL}>
      <Surface tone="raised" selected className={BODY}>
        Selected surface: fill selected inside a panel.
      </Surface>
    </div>
  ),
});

export const Light = meta.story({
  globals: { theme: 'light' },
  render: () => (
    <div className={SHELL}>
      <div className={STACK}>
        <SurfaceSample label="Raised · light" />
        <Surface tone="well" className={BODY}>
          Well · light
        </Surface>
        <Surface tone="raised" selected className={BODY}>
          Selected · light
        </Surface>
      </div>
    </div>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <div className={SHELL}>
      <div className={STACK}>
        <SurfaceSample label="Raised · dark" />
        <Surface tone="well" className={BODY}>
          Well · dark
        </Surface>
        <Surface tone="raised" selected className={BODY}>
          Selected · dark
        </Surface>
      </div>
    </div>
  ),
});
