import type { ReactNode } from 'react';
import preview from '../../../.storybook/preview';
import { RowList } from '../../primitives/RowList';
import { Surface } from '../../primitives/Surface';
import { JobRow } from './JobRow';
import { COUNTRY_ONLY_ROWS, makeRoleRow, REMOTE_ONLY_ROWS, SAMPLE_LOGO, SAMPLE_NOW, SAMPLE_ROWS } from './fixtures';

const meta = preview.meta({
  title: 'Product/JobRow',
  component: JobRow,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const WIDE = 'jb:w-[calc(1180*1px)] jb:max-w-full';
const NARROW = 'jb:w-[calc(390*1px)] jb:max-w-full';

function Frame({
  width = WIDE,
  children,
}: {
  width?: string;
  children: ReactNode;
}) {
  return (
    <div className={SHELL}>
      <div data-roles-container="" className={width}>
        <Surface tone="raised">
          <RowList in="panel">{children}</RowList>
        </Surface>
      </div>
    </div>
  );
}

export const Default = meta.story({
  render: () => (
    <Frame>
      <JobRow row={SAMPLE_ROWS[0]} now={SAMPLE_NOW} />
    </Frame>
  ),
});

export const Unknowns = meta.story({
  render: () => (
    <Frame>
      <JobRow row={SAMPLE_ROWS[5]} now={SAMPLE_NOW} />
    </Frame>
  ),
});

export const Overdue = meta.story({
  render: () => (
    <Frame>
      <JobRow row={SAMPLE_ROWS[4]} now={SAMPLE_NOW} />
    </Frame>
  ),
});

export const NoPostedDate = meta.story({
  render: () => (
    <Frame>
      <JobRow row={SAMPLE_ROWS[2]} now={SAMPLE_NOW} />
    </Frame>
  ),
});

export const MergedLocation = meta.story({
  render: () => (
    <Frame>
      <JobRow
        row={SAMPLE_ROWS[3]}
        matchedLocation="Amsterdam"
        now={SAMPLE_NOW}
      />
    </Frame>
  ),
});

export const RemoteEligibility = meta.story({
  render: () => (
    <Frame>
      {[
        SAMPLE_ROWS[1],
        SAMPLE_ROWS[6],
        SAMPLE_ROWS[7],
        SAMPLE_ROWS[8],
        SAMPLE_ROWS[0],
        SAMPLE_ROWS[5],
      ].map((row) => (
        <JobRow key={row.id} row={row} now={SAMPLE_NOW} />
      ))}
    </Frame>
  ),
});

export const RemoteOnlyPlaces = meta.story({
  render: () => (
    <Frame>
      {REMOTE_ONLY_ROWS.map((row) => (
        <JobRow key={row.id} row={row} now={SAMPLE_NOW} />
      ))}
    </Frame>
  ),
});

export const CountryOnlyPlaces = meta.story({
  render: () => (
    <Frame>
      {COUNTRY_ONLY_ROWS.map((row) => (
        <JobRow key={row.id} row={row} now={SAMPLE_NOW} />
      ))}
    </Frame>
  ),
});

export const Selected = meta.story({
  render: () => (
    <Frame>
      <JobRow row={SAMPLE_ROWS[0]} selected now={SAMPLE_NOW} />
    </Frame>
  ),
});

export const WrappedTitle = meta.story({
  render: () => (
    <Frame width={NARROW}>
      <JobRow row={SAMPLE_ROWS[7]} now={SAMPLE_NOW} />
    </Frame>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <Frame>
      <JobRow row={SAMPLE_ROWS[0]} now={SAMPLE_NOW} />
      <JobRow row={SAMPLE_ROWS[2]} now={SAMPLE_NOW} />
      <JobRow row={SAMPLE_ROWS[4]} now={SAMPLE_NOW} />
      <JobRow
        row={makeRoleRow({
          id: 'dark-logo',
          title: 'Design Systems Lead',
          company: 'Verdant Energy',
          logo: SAMPLE_LOGO,
          locations: ['Amsterdam'],
          workMode: 'remote',
          remoteFrom: 'Europe',
          level: 'Staff',
          salary: '€90k–110k / year',
          postedAt: '2026-12-18T09:00:00Z',
          checkedAgeMinutes: 45,
        })}
        selected
        now={SAMPLE_NOW}
      />
    </Frame>
  ),
});
