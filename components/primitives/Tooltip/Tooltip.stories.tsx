import { useState } from 'react';
import preview from '../../../.storybook/preview';
import { Button } from '../Button';
import { FOCUS_VISIBLE_RING_BORDERED } from '../focusRing';
import { Tooltip } from './Tooltip';

const meta = preview.meta({
  title: 'Primitives/Tooltip',
  component: Tooltip,
});

export const Default = meta.story({
  render: () => (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary">
      <div className="jb:flex jb:flex-col jb:gap-24">
        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Tooltip</h2>
          <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
            Names an icon-only control. Hover shows it after a short delay; keyboard focus
            shows it at once; Esc closes it. It is linked through aria-describedby.
          </p>
          <div className="jb:flex jb:flex-wrap jb:items-center jb:gap-16">
            <Button
              variant="ghost"
              size="icon"
              icon="bell"
              aria-label="Email alerts"
            />
            <Button variant="ghost" size="icon" icon="sliders-horizontal" aria-label="More filters" />
            <Button variant="ghost" size="icon-sm" icon="x" aria-label="Close" />
            <Tooltip content="Standalone tooltip">
              <button
                type="button"
                className={[
                  'jb:relative jb:inline-flex jb:h-(--jb-control-height) jb:items-center jb:rounded-pill jb:border jb:border-border-hairline jb:bg-surface-raised jb:px-12 jb:text-button-label jb:font-medium jb:text-text-primary',
                  FOCUS_VISIBLE_RING_BORDERED,
                ].join(' ')}
              >
                Hover or focus me
              </button>
            </Tooltip>
          </div>
        </section>
      </div>
    </div>
  ),
});

function AfterClickClosedDemo() {
  const [collapsed, setCollapsed] = useState(false);
  const label = collapsed ? 'Show filters' : 'Hide filters';
  return (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary">
      <section className="jb:max-w-[calc(var(--jb-col-xl)+var(--jb-col-lg)*2)] jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
        <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">
          Tooltip · after click (closed)
        </h2>
        <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
          A mouse press or click on the trigger dismisses the bubble; moving the pointer
          away leaves it closed. The next hover enter shows it again after the delay.
        </p>
        <div className="jb:flex jb:flex-wrap jb:items-center jb:gap-16">
          <Tooltip content={label}>
            <Button
              variant="ghost"
              size="icon"
              icon="panel-left"
              aria-label={label}
              onClick={() => setCollapsed((value) => !value)}
            />
          </Tooltip>
          <span className="jb:text-ui jb:text-text-secondary">
            {collapsed ? 'Rail collapsed' : 'Rail open'} · bubble closed
          </span>
        </div>
      </section>
    </div>
  );
}

export const AfterClickClosed = meta.story({
  name: 'after click (closed)',
  render: () => <AfterClickClosedDemo />,
});

export const InsideOverflowHiddenParent = meta.story({
  name: 'inside an overflow-hidden parent',
  render: () => (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary">
      <section className="jb:max-w-[calc(var(--jb-col-xl)+var(--jb-col-lg)*2)] jb:overflow-hidden jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
        <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">
          Tooltip · inside an overflow-hidden parent
        </h2>
        <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
          The trigger sits inside an overflow-hidden box. The bubble renders in a fixed
          body portal, so sticky bars and clipping ancestors never cut it off.
        </p>
        <div className="jb:flex jb:flex-wrap jb:items-center jb:gap-16">
          <Tooltip content="Show filters">
            <Button
              variant="ghost"
              size="icon"
              icon="panel-left"
              aria-label="Show filters"
            />
          </Tooltip>
          <Tooltip content="More filters">
            <Button
              variant="ghost"
              size="icon"
              icon="sliders-horizontal"
              aria-label="More filters"
            />
          </Tooltip>
        </div>
      </section>
    </div>
  ),
});
