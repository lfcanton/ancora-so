import preview from '../../../.storybook/preview';
import { Count } from '../Count';
import { Mark } from '../Mark';
import { Row } from '../Row';
import { RowList, type RowListGroup } from './RowList';

const meta = preview.meta({
  title: 'Primitives/RowList',
  component: RowList,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const PANEL = 'jb:rounded-card jb:bg-surface-panel jb:p-16';

const LOGO =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' fill='%233b5bdb'/%3E%3Ccircle cx='12' cy='12' r='5' fill='white'/%3E%3C/svg%3E";

const COL_PAD = 'jb:w-(--jb-col-lg) jb:shrink-0 jb:text-right jb:text-xs jb:text-text-secondary';

const COMPANY_NAMES: Record<string, string[]> = {
  unreachable: ['Atlas Forge', 'Bluebird Labs'],
  checking: ['Cinder Health'],
  checked: [
    'Dovetail Works',
    'Evergreen Studio',
    'Fieldnote',
    'Grain & Co',
    'Harbor Design',
    'Inkwell',
    'Juniper Labs',
    'Kestrel',
    'Lumen Health',
    'Marlow',
    'Northstar Studio',
    'Orchid Finance',
  ],
};

export const RailOptions = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className="jb:w-[calc(264*1px)] jb:max-w-full">
        <RowList in="page">
          <Row
            density="compact"
            title="All roles"
            col={<Count>27</Count>}
            selected
            onClick={() => {}}
          />
          <Row
            density="compact"
            title="Senior"
            col={<Count>12</Count>}
            checkbox={{ defaultChecked: true }}
          />
          <Row
            density="compact"
            title="Remote"
            col={<Count>8</Count>}
            checkbox={{}}
          />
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

export const LongLabels = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className="jb:w-[calc(264*1px)] jb:max-w-full">
        <RowList in="page">
          <Row
            density="compact"
            title="All roles"
            col={<Count>27</Count>}
            selected
            onClick={() => {}}
          />
          <Row
            density="compact"
            title="Senior product designer, growth and monetisation platforms, remote across Europe"
            col={<Count>12</Count>}
            checkbox={{}}
          />
          <Row
            density="compact"
            title="Product designer"
            col={<Count>8</Count>}
            checkbox={{}}
          />
        </RowList>
      </div>
    </div>
  ),
});

export const JobRows = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={`${PANEL} jb:flex jb:flex-col`}>
        <RowList in="panel">
          <Row
            href="#senior-product-designer"
            lead={<Mark of="source" size={32} src={LOGO} name="Northstar Studio" />}
            title="Senior product designer"
            subtitle="Northstar Studio · Remote from Spain"
            col={
              <>
                <span className={COL_PAD}>Dec 18</span>
                <span className={COL_PAD}>checked 3 h ago</span>
              </>
            }
          />
          <Row
            href="#product-designer"
            selected
            lead={<Mark of="initial" size={32} name="Northstar Studio" />}
            title="Product designer"
            subtitle="Northstar Studio · Hybrid, Berlin"
            col={
              <>
                <span className={COL_PAD}>Dec 17</span>
                <span className={COL_PAD}>checked 2 h ago</span>
              </>
            }
          />
          <Row
            loading
            lead={<Mark of="initial" size={32} name="Northstar Studio" />}
            col={
              <>
                <span className={COL_PAD}>Dec 16</span>
                <span className={COL_PAD}>checked 4 h ago</span>
              </>
            }
          />
        </RowList>
      </div>
    </div>
  ),
});

const GROUPS: RowListGroup[] = [
  {
    key: 'unreachable',
    label: 'Unreachable',
    count: COMPANY_NAMES.unreachable.length,
    items: COMPANY_NAMES.unreachable.map((name, index) => (
      <Row
        key={name}
        href={`#company-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
        lead={<Mark of="initial" size={24} name={name} />}
        title={name}
        col={<span className={COL_PAD}>{index === 0 ? '2 open' : '1 open'}</span>}
      />
    )),
  },
  {
    key: 'checking',
    label: 'Checking',
    count: COMPANY_NAMES.checking.length,
    items: COMPANY_NAMES.checking.map((name) => (
      <Row
        key={name}
        href="#company-cinder-health"
        lead={<Mark of="initial" size={24} name={name} />}
        title={name}
        col={<span className={COL_PAD}>First check pending</span>}
      />
    )),
  },
  {
    key: 'checked',
    label: 'Checked',
    count: COMPANY_NAMES.checked.length,
    items: COMPANY_NAMES.checked.map((name, index) => (
      <Row
        key={name}
        href={`#company-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
        lead={<Mark of="initial" size={24} name={name} />}
        title={name}
        col={<span className={COL_PAD}>{`checked ${(index % 6) + 1} h ago`}</span>}
      />
    )),
  },
];

export const GroupedCompanies = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={`${PANEL} jb:flex jb:flex-col`}>
        <RowList in="panel" group="key" groups={GROUPS} />
      </div>
    </div>
  ),
});
