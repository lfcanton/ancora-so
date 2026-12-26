import preview from '../../../.storybook/preview';
import { Button } from '../../primitives/Button';
import { EmptyState } from '../../primitives/EmptyState';
import { Line } from '../../primitives/Line';
import {
  REMOTE_ONLY_ROWS,
  SAMPLE_NOW,
  SAMPLE_ROWS,
  makeRoleRow,
} from '../JobRow/fixtures';
import { RolesList } from './RolesList';

const meta = preview.meta({
  title: 'Product/RolesList',
  component: RolesList,
});

const PADDED_SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const FLUSH_SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary';
const WIDE = 'jb:w-[calc(1180*1px)] jb:max-w-full';
const W_1280 = 'jb:w-[calc(1280*1px)] jb:max-w-full';
const W_900 = 'jb:w-[calc(900*1px)] jb:max-w-full';
const W_390 = 'jb:w-[calc(390*1px)] jb:max-w-full';

const TYPICAL_ROWS = SAMPLE_ROWS.slice(0, 5);

export const Ready = meta.story({
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList
          rows={TYPICAL_ROWS}
          selectedId="p2"
          matchedLocations={{ p4: 'Amsterdam' }}
          now={SAMPLE_NOW}
        />
      </div>
    </div>
  ),
});

export const EveryKindOfUnknown = meta.story({
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList
          rows={[
            SAMPLE_ROWS[5],
            makeRoleRow({
              id: 'unknown-remote',
              title: 'Product Designer',
              company: 'Kettle Studio',
              logo: null,
              locations: [],
              workMode: 'remote',
              remoteFrom: null,
              level: null,
              salary: null,
              postedAt: '2026-12-18T09:00:00Z',
              checkedAgeMinutes: 25,
            }),
          ]}
          now={SAMPLE_NOW}
        />
      </div>
    </div>
  ),
});

export const Overdue = meta.story({
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList rows={[SAMPLE_ROWS[4]]} now={SAMPLE_NOW} />
      </div>
    </div>
  ),
});

export const NoPostedDate = meta.story({
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList rows={[SAMPLE_ROWS[2]]} now={SAMPLE_NOW} />
      </div>
    </div>
  ),
});

export const MergedLocations = meta.story({
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList
          rows={[SAMPLE_ROWS[3]]}
          matchedLocations={{ p4: 'Amsterdam' }}
          now={SAMPLE_NOW}
        />
      </div>
    </div>
  ),
});

export const RemoteEligibility = meta.story({
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList
          rows={[
            SAMPLE_ROWS[1],
            SAMPLE_ROWS[6],
            SAMPLE_ROWS[7],
            SAMPLE_ROWS[8],
            SAMPLE_ROWS[0],
            SAMPLE_ROWS[5],
          ]}
          now={SAMPLE_NOW}
        />
      </div>
    </div>
  ),
});

export const RemoteOnlyPlaces = meta.story({
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList rows={REMOTE_ONLY_ROWS} now={SAMPLE_NOW} />
      </div>
    </div>
  ),
});

export const Selected = meta.story({
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList rows={TYPICAL_ROWS} selectedId="p2" now={SAMPLE_NOW} />
      </div>
    </div>
  ),
});

export const Loading = meta.story({
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList status="loading" now={SAMPLE_NOW} />
      </div>
    </div>
  ),
});

export const Empty = meta.story({
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList
          status="empty"
          count={0}
          now={SAMPLE_NOW}
          emptyDescription="Removing the level filter would show 4 roles."
          emptyActions={
            <>
              <Button variant="secondary">Clear all filters</Button>
              <Button variant="primary">Clear level</Button>
            </>
          }
        />
      </div>
    </div>
  ),
});

export const Error = meta.story({
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList status="error" onRetry={() => {}} now={SAMPLE_NOW} />
      </div>
    </div>
  ),
});

export const DelayedUnavailableNoList = meta.story({
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList
          status="empty"
          count={null}
          now={SAMPLE_NOW}
          delayedBanner={
            <Line tone="notice">
              Data delayed, last update Dec 20, 05:00 UTC
            </Line>
          }
          emptyState={
            <EmptyState
              icon="rotate-cw"
              title="Roles can't be confirmed right now"
              description="Data delayed, last update Dec 20, 05:00 UTC."
            />
          }
        />
      </div>
    </div>
  ),
});

export const DataDelayed = meta.story({
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList
          rows={TYPICAL_ROWS}
          now={SAMPLE_NOW}
          delayedBanner={
            <Line tone="notice">
              <strong className="jb:font-medium">Data delayed.</strong> Last
              update 7 h ago. Roles we couldn&apos;t recheck in the last 8 hours
              are hidden.
            </Line>
          }
        />
      </div>
    </div>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <div className={PADDED_SHELL}>
      <div className={WIDE}>
        <RolesList
          rows={TYPICAL_ROWS}
          selectedId="p1"
          matchedLocations={{ p4: 'Amsterdam' }}
          now={SAMPLE_NOW}
        />
      </div>
    </div>
  ),
});

export const Container1280 = meta.story({
  render: () => (
    <div className={FLUSH_SHELL}>
      <div className={W_1280}>
        <RolesList
          rows={SAMPLE_ROWS}
          matchedLocations={{ p4: 'Amsterdam' }}
          now={SAMPLE_NOW}
        />
      </div>
    </div>
  ),
});

export const Container900 = meta.story({
  render: () => (
    <div className={FLUSH_SHELL}>
      <div className={W_900}>
        <RolesList
          rows={SAMPLE_ROWS}
          matchedLocations={{ p4: 'Amsterdam' }}
          now={SAMPLE_NOW}
        />
      </div>
    </div>
  ),
});

export const Container390 = meta.story({
  render: () => (
    <div className={FLUSH_SHELL}>
      <div className={W_390}>
        <RolesList
          rows={SAMPLE_ROWS}
          matchedLocations={{ p4: 'Amsterdam' }}
          now={SAMPLE_NOW}
        />
      </div>
    </div>
  ),
});
