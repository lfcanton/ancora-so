import { useRef, useState } from 'react';
import preview from '../../../.storybook/preview';
import { Button } from '../Button';
import { Checkbox } from '../Checkbox';
import { Count } from '../Count';
import { Mark } from '../Mark';
import { TextLink } from '../TextLink';
import { Tooltip } from '../Tooltip';
import { Row, RowRaised } from './Row';
import { RowList } from '../RowList';

const meta = preview.meta({
  title: 'Primitives/Row',
  component: Row,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const PANEL = 'jb:rounded-card jb:bg-surface-panel jb:p-16';

const LOGO =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' fill='%233b5bdb'/%3E%3Ccircle cx='12' cy='12' r='5' fill='white'/%3E%3C/svg%3E";

const COL_PAD =
  'jb:w-(--jb-col-lg) jb:shrink-0 jb:text-right jb:text-xs jb:text-text-secondary';

export const List = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <RowList in="panel">
          <Row
            href="#senior-product-designer"
            lead={<Mark of="source" size={32} src={LOGO} name="Northstar Studio" />}
            title="Senior product designer"
            subtitle="Northstar Studio · Remote from Spain"
            col={<span className={COL_PAD}>Dec 18</span>}
          />
        </RowList>
      </div>
    </div>
  ),
});

export const Compact = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className="jb:w-[calc(264*1px)] jb:max-w-full">
        <RowList in="page">
          <Row
            density="compact"
            title="Senior"
            col={<Count>12</Count>}
            checkbox={{}}
          />
        </RowList>
      </div>
    </div>
  ),
});

export const Hover = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <RowList in="panel">
          <Row
            density="compact"
            title="Hover this row"
            col={<Count>12</Count>}
            checkbox={{}}
          />
        </RowList>
      </div>
    </div>
  ),
});

export const Selected = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <RowList in="panel">
          <Row
            density="compact"
            title="Selected option"
            col={<Count>12</Count>}
            selected
            checkbox={{ defaultChecked: true }}
          />
        </RowList>
      </div>
    </div>
  ),
});

export const Still = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <RowList in="panel">
          <Row density="compact" title="Still row" still />
        </RowList>
      </div>
    </div>
  ),
});

export const Muted = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className="jb:w-[calc(264*1px)] jb:max-w-full">
        <RowList in="page">
          <Row
            density="compact"
            title="Intern"
            col={<Count>0</Count>}
            muted
            checkbox={{ disabled: true }}
          />
        </RowList>
      </div>
    </div>
  ),
});

export const Loading = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className="jb:flex jb:flex-col jb:gap-(--jb-stack-block)">
        <div className={PANEL}>
          <RowList in="panel">
            <Row
              lead={<Mark of="initial" size={32} name="Northstar Studio" />}
              title="Loaded job row"
              subtitle="Northstar Studio · Remote from Spain"
            />
            <Row
              loading
              lead={<Mark of="initial" size={32} name="Northstar Studio" />}
            />
          </RowList>
        </div>
        <div className="jb:w-[calc(264*1px)] jb:max-w-full">
          <RowList in="page">
            <Row density="compact" title="Loaded option" col={<Count>12</Count>} />
            <Row density="compact" loading col={<Count>12</Count>} />
          </RowList>
        </div>
      </div>
    </div>
  ),
});

export const WrappedTitle = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={`${PANEL} jb:w-[calc(390*1px)] jb:max-w-full`}>
        <RowList in="panel">
          <Row
            href="#long-title"
            lead={<Mark of="initial" size={32} name="Northstar Studio" />}
            title="Senior product designer, growth and monetisation platforms, remote across Europe"
            subtitle="Northstar Studio · Remote from Spain"
          />
        </RowList>
      </div>
    </div>
  ),
});

export const ButtonRow = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className="jb:w-[calc(264*1px)] jb:max-w-full">
        <RowList in="page">
          <Row
            density="compact"
            title="All roles"
            col={<Count>27</Count>}
            onClick={() => {}}
          />
        </RowList>
      </div>
    </div>
  ),
});

export const LinkWithCheckbox = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <RowList in="panel">
          <Row
            href="#link-row-target"
            lead={<Mark of="initial" size={32} name="Northstar Studio" />}
            title="Senior product designer"
            subtitle="Northstar Studio · Remote from Spain"
            actions={<Checkbox aria-label="Select Senior product designer" />}
          />
        </RowList>
      </div>
    </div>
  ),
});

function LinkActionDemo() {
  const [opened, setOpened] = useState(0);
  const linkRef = useRef<HTMLAnchorElement>(null);
  return (
    <div className={SHELL}>
      <div className={`${PANEL} jb:flex jb:flex-col jb:items-start jb:gap-12`}>
        <RowList in="panel">
          <Row
            href="#link-action-target"
            linkRef={linkRef}
            onClick={(event) => {
              event.preventDefault();
              setOpened((count) => count + 1);
            }}
            lead={<Mark of="initial" size={32} name="Northstar Studio" />}
            title="Senior product designer"
            subtitle="Northstar Studio · Remote from Spain"
            col={<span className={COL_PAD}>Dec 18</span>}
          />
        </RowList>
        <p
          data-link-action-opened={String(opened)}
          className="jb:text-ui jb:text-text-secondary"
        >
          Peek opened {opened} time{opened === 1 ? '' : 's'}
        </p>
        <Button
          variant="secondary"
          size="small"
          onClick={() => linkRef.current?.focus()}
        >
          Focus title link
        </Button>
      </div>
    </div>
  );
}

export const LinkAction = meta.story({
  render: () => <LinkActionDemo />,
});

export const MetaTrigger = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <RowList in="panel">
          <Row
            href="#meta-trigger-target"
            lead={<Mark of="initial" size={32} name="Northstar Studio" />}
            title="Senior product designer"
            subtitle="Northstar Studio · Remote from Spain"
            col={
              <span className="jb:flex jb:w-(--jb-col-lg) jb:shrink-0 jb:flex-col jb:items-end jb:gap-2">
                <span className="jb:text-xs jb:text-text-primary">Dec 18</span>
                <RowRaised>
                  <Tooltip content="The employer didn't give a date; this is when we first saw it">
                    <button
                      type="button"
                      className="jb:cursor-pointer jb:border-0 jb:bg-transparent jb:p-[0px] jb:text-xs jb:font-medium jb:text-text-secondary jb:hover:text-text-primary"
                    >
                      First seen
                    </button>
                  </Tooltip>
                </RowRaised>
              </span>
            }
          />
        </RowList>
      </div>
    </div>
  ),
});

export const InnerLink = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <RowList in="panel">
          <Row
            href="#outer-link-target"
            lead={<Mark of="initial" size={32} name="Northstar Studio" />}
            title="Senior product designer"
            subtitle="Northstar Studio · Remote from Spain"
            col={
              <span className={COL_PAD}>
                <TextLink href="#inner-link-target">Inner link</TextLink>
              </span>
            }
          />
        </RowList>
      </div>
    </div>
  ),
});

export const SelectedPageLink = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className="jb:w-[calc(264*1px)] jb:max-w-full">
        <RowList in="page">
          <Row
            density="compact"
            href="#selected-page-link-target"
            title="Selected on page"
            col={<Count>12</Count>}
            selected
          />
        </RowList>
      </div>
    </div>
  ),
});
