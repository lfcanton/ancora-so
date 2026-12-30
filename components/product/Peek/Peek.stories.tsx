import { useEffect, useRef, useState } from 'react';
import { placeText } from '../../../lib/place';
import preview from '../../../.storybook/preview';
import { Button } from '../../primitives/Button';
import { Row } from '../../primitives/Row';
import { RowList } from '../../primitives/RowList';
import {
  CLOSED_JOB,
  COUNTRY_ONLY_JOB,
  FULL_JOB,
  LONG_TITLE_JOB,
  MULTI_LOCATION_JOB,
  REMOTE_ONLY_COUNTRIES_JOB,
  REMOTE_ONLY_REGION_JOB,
} from '../FactsBody/fixtures';
import type { JobFacts, ReportState } from '../FactsBody';
import { Peek } from './Peek';

const meta = preview.meta({
  title: 'Product/Peek',
  component: Peek,
});

const DEMO_JOBS: JobFacts[] = [FULL_JOB, MULTI_LOCATION_JOB, LONG_TITLE_JOB];

function DemoPeek({
  jobs = DEMO_JOBS,
  initialIndex = 1,
  scrollTop,
  initialReportState = 'idle',
}: {
  jobs?: JobFacts[];
  initialIndex?: number;
  scrollTop?: number;
  initialReportState?: ReportState;
}) {
  const [open, setOpen] = useState(true);
  const [index, setIndex] = useState(initialIndex);
  const [reportState, setReportState] = useState<ReportState>(
    initialReportState,
  );
  const [counts, setCounts] = useState({
    prev: 0,
    next: 0,
    close: 0,
  });
  const returnFocusRef = useRef<HTMLAnchorElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const job = jobs[index] ?? jobs[0];

  useEffect(() => {
    if (scrollTop === undefined) return undefined;
    const timer = window.setTimeout(() => {
      const root =
        shellRef.current?.querySelector<HTMLElement>('[data-peek]');
      if (!root) return;
      root.scrollTop = scrollTop;
      root.dispatchEvent(new Event('scroll'));
    }, 40);
    return () => window.clearTimeout(timer);
  }, [scrollTop]);

  return (
    <div
      ref={shellRef}
      data-peek-demo={scrollTop ?? 'rest'}
      className="jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary"
    >
      <div className="jb:flex jb:items-start jb:gap-8 jb:p-16 jb:max-[900px]:block jb:max-[900px]:p-[0px]">
        <div className="jb:w-[calc(360*1px)] jb:max-w-full jb:max-[900px]:sr-only">
          <div className="jb:rounded-card jb:bg-surface-panel jb:ring-1 jb:ring-border-hairline jb:p-16">
            <input
              type="search"
              aria-label="Search roles"
              placeholder="Search roles"
              className="jb:h-(--jb-control-height-large) jb:w-full jb:rounded-pill jb:border jb:border-border-hairline jb:bg-surface-raised jb:px-12 jb:text-ui jb:text-text-primary"
            />
            <div className="jb:mt-8">
              <RowList in="panel">
                {jobs.map((item, position) => (
                  <Row
                    key={item.id}
                    density="compact"
                    href={`#job-${item.id}`}
                    title={item.title}
                    subtitle={`${item.company.name} · ${
                      placeText(
                        {
                          cities: item.locations.map((location) => location.city),
                          workMode: item.basics?.workMode,
                          remoteFrom: item.basics?.remoteFrom,
                          remoteCountries: item.basics?.remoteCountries,
                          placeCountries: item.basics?.placeCountries,
                        },
                        { maxCities: 2 },
                      ) ?? ''
                    }`}
                    selected={open && position === index}
                    linkRef={position === index ? returnFocusRef : undefined}
                    onClick={(event) => {
                      event.preventDefault();
                      setIndex(position);
                      setReportState('idle');
                      setOpen(true);
                    }}
                  />
                ))}
              </RowList>
            </div>
            {!open ? (
              <div className="jb:mt-12">
                <Button variant="secondary" onClick={() => setOpen(true)}>
                  Open role
                </Button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="jb:w-[calc(420*1px)] jb:max-w-full jb:max-[900px]:w-full">
          {open ? (
            <Peek
              job={job}
              index={index}
              total={jobs.length}
              onPrev={() => {
                setCounts((value) => ({ ...value, prev: value.prev + 1 }));
                setIndex((value) => Math.max(0, value - 1));
                setReportState('idle');
              }}
              onNext={() => {
                setCounts((value) => ({ ...value, next: value.next + 1 }));
                setIndex((value) => Math.min(jobs.length - 1, value + 1));
                setReportState('idle');
              }}
              onClose={() => {
                setCounts((value) => ({ ...value, close: value.close + 1 }));
                setOpen(false);
              }}
              returnFocusRef={returnFocusRef}
              reportState={reportState}
              onReportClosed={() => setReportState('sent')}
            />
          ) : null}
        </div>
      </div>
      <output data-peek-demo-state="" className="jb:sr-only">
        {JSON.stringify({
          open,
          index,
          total: jobs.length,
          reportState,
          counts,
        })}
      </output>
    </div>
  );
}

export const AtRest = meta.story({
  render: () => <DemoPeek />,
});

export const Compressed = meta.story({
  render: () => <DemoPeek scrollTop={96} />,
});

export const MidCompress = meta.story({
  render: () => <DemoPeek scrollTop={48} />,
});

export const FirstRole = meta.story({
  render: () => <DemoPeek initialIndex={0} />,
});

export const LastRole = meta.story({
  render: () => <DemoPeek initialIndex={2} />,
});

export const RemoteOnly = meta.story({
  render: () => (
    <DemoPeek
      jobs={[REMOTE_ONLY_COUNTRIES_JOB, REMOTE_ONLY_REGION_JOB]}
      initialIndex={0}
    />
  ),
});

export const CountryOnly = meta.story({
  render: () => (
    <DemoPeek jobs={[COUNTRY_ONLY_JOB]} initialIndex={0} />
  ),
});

export const ClosedJob = meta.story({
  render: () => <DemoPeek jobs={[CLOSED_JOB]} initialIndex={0} />,
});

export const ReportSending = meta.story({
  render: () => <DemoPeek initialReportState="sending" />,
});

export const ReportUnavailable = meta.story({
  render: () => <DemoPeek initialReportState="unavailable" />,
});

export const Unavailable = meta.story({
  render: () => (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-16 jb:font-sans jb:text-text-primary">
      <div className="jb:w-[calc(420*1px)] jb:max-w-full">
        <Peek
          unavailable={{ description: 'Last checked 10 h ago.' }}
          index={0}
          total={1}
          onPrev={() => {}}
          onNext={() => {}}
          onClose={() => {}}
          returnFocusRef={{ current: null }}
        />
      </div>
    </div>
  ),
});

export const LongTitle = meta.story({
  render: () => <DemoPeek jobs={[LONG_TITLE_JOB]} initialIndex={0} />,
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => <DemoPeek />,
});

export const Width390 = meta.story({
  render: () => <DemoPeek />,
});
