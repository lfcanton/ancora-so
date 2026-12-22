import { useRef, useState } from 'react';
import preview from '../../../.storybook/preview';
import { FULL_JOB } from '../FactsBody/fixtures';
import { Peek } from '../Peek';
import { SiteFooter } from '../SiteFooter';
import { SiteHeader } from '../SiteHeader';
import { AppShell } from './AppShell';

const meta = preview.meta({
  title: 'Product/AppShell',
  component: AppShell,
});

const WIDTH_900 = 'jb:w-[calc(900*1px)] jb:max-w-full';
const WIDTH_390 = 'jb:w-[calc(390*1px)] jb:max-w-full';

const BLOCK = 'jb:h-(--jb-row-height-list) jb:rounded-row jb:bg-surface-well';

function PlaceholderRail() {
  return (
    <div
      data-app-shell-demo-rail=""
      aria-hidden="true"
      className="jb:flex jb:flex-col jb:gap-8"
    >
      {Array.from({ length: 36 }, (_, index) => (
        <div key={index} className={BLOCK} />
      ))}
    </div>
  );
}

function PlaceholderPeek() {
  return (
    <div
      data-app-shell-demo-peek=""
      aria-hidden="true"
      className="jb:flex jb:flex-col jb:gap-8 jb:rounded-card jb:bg-surface-panel jb:p-16 jb:ring-1 jb:ring-border-hairline"
    >
      {Array.from({ length: 36 }, (_, index) => (
        <div key={index} className={BLOCK} />
      ))}
    </div>
  );
}

function PlaceholderList() {
  return (
    <main
      data-app-shell-panel=""
      className="jb:rounded-card jb:bg-surface-panel jb:p-16 jb:ring-1 jb:ring-border-hairline"
    >
      <h1 className="jb:m-[0px] jb:text-page-title jb:font-medium">Roles</h1>
      <div className="jb:mt-16 jb:flex jb:flex-col jb:gap-8">
        {Array.from({ length: 40 }, (_, index) => (
          <div
            key={index}
            data-app-shell-demo-row=""
            className="jb:flex jb:h-(--jb-row-height-list) jb:items-center jb:rounded-row jb:bg-surface-panel jb:px-16 jb:text-ui jb:text-text-secondary jb:ring-1 jb:ring-border-hairline"
          >
            Placeholder role {index + 1}
          </div>
        ))}
      </div>
    </main>
  );
}

function ShellDemo({
  withRail = true,
  withPeek = true,
  initialRailOpen = true,
  withFooter = false,
  width,
}: {
  withRail?: boolean;
  withPeek?: boolean;
  initialRailOpen?: boolean;
  withFooter?: boolean;
  width?: string;
}) {
  const [railOpen, setRailOpen] = useState(initialRailOpen);

  return (
    <div className={width ? `${width} jb:mx-auto` : undefined}>
      <AppShell
        header={
          <SiteHeader
            current="roles"
            railToggle={
              withRail
                ? {
                    open: railOpen,
                    onToggle: () => setRailOpen((value) => !value),
                    controls: 'filters',
                  }
                : null
            }
          />
        }
        rail={withRail ? <PlaceholderRail /> : null}
        railOpen={railOpen}
        peek={withPeek ? <PlaceholderPeek /> : null}
        footer={withFooter ? <SiteFooter /> : undefined}
      >
        <PlaceholderList />
      </AppShell>
    </div>
  );
}

export const RailListPeek = meta.story({
  render: () => <ShellDemo />,
});

export const RailList = meta.story({
  render: () => <ShellDemo withPeek={false} />,
});

export const RailListAt900 = meta.story({
  render: () => <ShellDemo withPeek={false} width={WIDTH_900} />,
});

export const RailListAt390 = meta.story({
  render: () => <ShellDemo withPeek={false} width={WIDTH_390} />,
});

export const RailClosed = meta.story({
  render: () => <ShellDemo initialRailOpen={false} />,
});

export const NoRail = meta.story({
  render: () => <ShellDemo withRail={false} withPeek={false} />,
});

export const PeekOnly = meta.story({
  render: () => <ShellDemo withRail={false} />,
});

export const OwnPeekLandmark = meta.story({
  render: () => (
    <AppShell
      header={<SiteHeader current="roles" />}
      rail={<PlaceholderRail />}
      peek={
        <aside
          aria-label="Role details"
          data-own-peek=""
          className="jb:rounded-card jb:bg-surface-panel jb:p-16 jb:ring-1 jb:ring-border-hairline"
        >
          <div
            data-app-shell-demo-peek=""
            aria-hidden="true"
            className="jb:flex jb:flex-col jb:gap-8"
          >
            {Array.from({ length: 36 }, (_, index) => (
              <div key={index} className={BLOCK} />
            ))}
          </div>
        </aside>
      }
    >
      <PlaceholderList />
    </AppShell>
  ),
});

function RealPeekShell({ width }: { width?: string }) {
  const returnFocusRef = useRef<HTMLAnchorElement>(null);
  const [open, setOpen] = useState(true);

  return (
    <div className={width ? `${width} jb:mx-auto` : undefined}>
      <AppShell
        header={<SiteHeader current="roles" />}
        rail={<PlaceholderRail />}
        peek={
          open ? (
            <Peek
              job={FULL_JOB}
              index={0}
              total={1}
              onPrev={() => {}}
              onNext={() => {}}
              onClose={() => setOpen(false)}
              returnFocusRef={returnFocusRef}
            />
          ) : null
        }
      >
        <PlaceholderList />
      </AppShell>
    </div>
  );
}

export const RealPeek = meta.story({
  render: () => <RealPeekShell />,
});

export const RealPeekAt390 = meta.story({
  render: () => <RealPeekShell width={WIDTH_390} />,
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => <ShellDemo />,
});

export const WithFooter = meta.story({
  render: () => <ShellDemo withFooter />,
});
