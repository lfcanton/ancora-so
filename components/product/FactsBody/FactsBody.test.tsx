// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { AboutCompany, wikidataCredit } from './AboutCompany';
import { ActionsRow } from './ActionsRow';
import { Closed } from './Closed';
import { FactList } from './FactList';
import { FactsBody } from './FactsBody';
import {
  CLOSED_JOB,
  COUNTRY_ONLY_JOB,
  COUNTRY_ONLY_MULTI_JOB,
  FULL_JOB,
  LONG_TITLE_JOB,
  MULTI_LOCATION_JOB,
  NOT_CONFIDENT_JOB,
  REMOTE_ONLY_COUNTRIES_JOB,
  REMOTE_ONLY_FOUR_JOB,
  REMOTE_ONLY_NONE_JOB,
  REMOTE_ONLY_REGION_JOB,
  SPARSE_JOB,
  makeJobFacts,
} from './fixtures';
import type { JobFacts, ReportState } from './types';

afterEach(() => {
  cleanup();
});

function headingTexts(container: HTMLElement): string[] {
  return Array.from(
    container.querySelectorAll('h1, h2, h3, h4, h5, h6'),
  ).map((node) => node.textContent?.trim() ?? '');
}

function headingLevels(container: HTMLElement): number[] {
  return Array.from(
    container.querySelectorAll('h1, h2, h3, h4, h5, h6'),
  ).map((node) => Number(node.tagName.slice(1)));
}

function isOrdered(levels: number[]): boolean {
  for (let index = 1; index < levels.length; index += 1) {
    if (levels[index] > levels[index - 1] + 1) return false;
  }
  return true;
}

describe('FactsBody open job', () => {
  test('renders heading, company, places, receipt, summary, tags, basics and sections', () => {
    const { container } = render(<FactsBody job={FULL_JOB} />);
    expect(
      screen.getByRole('heading', { level: 1, name: FULL_JOB.title }),
    ).toBeTruthy();
    expect(screen.getByText('Lumen Health · Berlin')).toBeTruthy();
    const receipt = container.querySelector('[data-receipt="open"]') as HTMLElement;
    expect(receipt.textContent).toContain('Open ·');
    expect(receipt.textContent).toContain('checked 2 h ago');
    expect(receipt.textContent).toContain('at Greenhouse');
    // J205 O2: the dot is its own leading column; the receipt text line holds
    // the Fuse text and the bar sits on its own line under that text.
    const dot = receipt.querySelector('[data-mark=""]') as HTMLElement;
    const line = receipt.querySelector('[data-receipt-line]') as HTMLElement;
    expect(dot).not.toBeNull();
    expect(line).not.toBeNull();
    expect(dot.nextElementSibling).toBe(line);
    const fuse = line.querySelector('[data-fuse="receipt"]') as HTMLElement;
    expect(fuse).not.toBeNull();
    const fuseLine = fuse.querySelector('[data-fuse-bar-line]') as HTMLElement;
    expect(fuseLine).not.toBeNull();
    expect(line.contains(fuseLine)).toBe(true);
    expect(
      fuseLine.querySelector('[data-fuse-bar]')?.getAttribute('aria-hidden'),
    ).toBe('true');
    expect(fuse.querySelector('[data-fuse-text]')?.textContent).toBe(
      'checked 2 h ago',
    );

    expect(
      screen.getByText(
        "Design the patient app's booking and results flows with a PM and four engineers.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText('Summary by ancora, from the posting.'),
    ).toBeTruthy();
    const tags = container.querySelector('[data-focus-tags]') as HTMLElement;
    for (const tag of ['Mobile', 'Health', 'B2C']) {
      expect(within(tags).getByText(tag)).toBeTruthy();
    }

    expect(screen.getByText('The basics')).toBeTruthy();
    expect(screen.getByText('From the posting')).toBeTruthy();
    expect(screen.getByText('About Lumen Health')).toBeTruthy();
    expect(screen.getByText('Senior')).toBeTruthy();
    expect(screen.getByText('Hybrid')).toBeTruthy();
    expect(screen.getByText('€75k–90k / year')).toBeTruthy();
    expect(screen.getByText('Dec 18')).toBeTruthy();

    // Same posted and first-seen date: no extra First seen row (R14).
    const labels = Array.from(container.querySelectorAll('dt')).map(
      (node) => node.textContent,
    );
    expect(labels.filter((label) => label === 'First seen')).toHaveLength(0);
    expect(labels).toContain('Experience');
    expect(labels).toContain('Reports to');
    expect(labels).toContain('Team');
    expect(labels).not.toContain('Apply by');
    expect(labels).not.toContain('Working hours');

    expect(
      screen.getByText(
        "Extracted from the posting. Anything it doesn't say reads “Not stated”.",
      ),
    ).toBeTruthy();
  });

  test('the open receipt reads as one sentence with single spaces', () => {
    const { container } = render(<FactsBody job={MULTI_LOCATION_JOB} />);
    const receipt = container.querySelector('[data-receipt="open"]') as HTMLElement;
    expect(receipt.textContent).toBe('Open · checked 2 h ago at Lever');
  });

  test('shows First seen when it differs from Posted, and Remote from only for remote roles', () => {
    const job = makeJobFacts({
      basics: {
        level: 'Senior',
        workMode: 'remote',
        remoteFrom: 'Europe',
        salary: null,
        posted: 'Dec 18',
        firstSeen: 'Dec 14',
        },
      fromPosting: { workingHours: 'Within UTC−1 to UTC+3' },
    });
    render(<FactsBody job={job} />);
    expect(
      screen.getByText('Dec 14', { selector: 'dd' }),
    ).toBeTruthy();
    expect(screen.getByText('Remote from')).toBeTruthy();
    expect(screen.getByText('Europe')).toBeTruthy();
    expect(screen.getByText('Working hours')).toBeTruthy();
    expect(screen.getByText('Within UTC−1 to UTC+3')).toBeTruthy();
  });

  test('shows the summary only when allowSummary and confident, and hides it otherwise', () => {
    const { rerender } = render(
      <FactsBody job={makeJobFacts({ allowSummary: false })} />,
    );
    expect(screen.queryByText(/booking and results flows/)).toBeNull();
    expect(
      screen.queryByText('Summary by ancora, from the posting.'),
    ).toBeNull();

    rerender(<FactsBody job={NOT_CONFIDENT_JOB} />);
    expect(screen.queryByText(/guessed summary/)).toBeNull();

    rerender(<FactsBody job={FULL_JOB} />);
    expect(screen.getByText(/booking and results flows/)).toBeTruthy();
    expect(
      screen.getByText('Summary by ancora, from the posting.'),
    ).toBeTruthy();
  });

  test('every absent optional field reads "Not stated" and is never blank (AC-D5)', () => {
    const { container } = render(<FactsBody job={SPARSE_JOB} />);
    expect(screen.getByText('Product Designer')).toBeTruthy();
    expect(screen.getByText('Kettle Studio · Stockholm')).toBeTruthy();
    const values = Array.from(container.querySelectorAll('dd'));
    expect(values.length).toBeGreaterThan(10);
    for (const value of values) {
      expect((value.textContent ?? '').trim().length).toBeGreaterThan(0);
    }
    // Key skills absent still reads Not stated.
    const skills = container.querySelector('[data-key-skills]') as HTMLElement;
    expect(skills.textContent).toContain('Key skills');
    expect(skills.textContent).toContain('Not stated');
    // Apply by is omitted when not given; Working hours is shown for remote as Not stated.
    const labels = Array.from(container.querySelectorAll('dt')).map(
      (node) => node.textContent,
    );
    expect(labels).not.toContain('Apply by');
    expect(labels).toContain('Working hours');
    // Sparse remote job has a Remote from row reading Not stated.
    expect(labels).toContain('Remote from');
    expect(labels).toContain('First seen');
    // Company block: all fields Not stated, no credit, no other roles.
    expect(labels).toContain('Industry');
    expect(labels).toContain('Founded');
    expect(labels).toContain('Headquarters');
    expect(labels).toContain('Size');
    expect(labels).toContain('Country');
    expect(labels).toContain('Hiring system');
    expect(screen.queryByText(/from Wikidata/)).toBeNull();
    expect(
      screen.getByText('No other open design roles here right now.'),
    ).toBeTruthy();
    expect(screen.queryByText(/Summary by ancora/)).toBeNull();
    expect(screen.queryByText(/Incomplete/)).toBeNull();
  });

  test('headings stay in order on the page and in the peek', () => {
    const { container, rerender } = render(<FactsBody job={FULL_JOB} />);
    const pageLevels = headingLevels(container);
    expect(pageLevels[0]).toBe(1);
    expect(pageLevels.slice(1).every((level) => level === 2)).toBe(true);
    expect(isOrdered(pageLevels)).toBe(true);
    expect(headingTexts(container)).toEqual([
      'Senior Product Designer',
      'The basics',
      'From the posting',
      'About Lumen Health',
    ]);

    rerender(<FactsBody job={FULL_JOB} headingLevel="h2" />);
    const peekLevels = headingLevels(container);
    expect(peekLevels[0]).toBe(2);
    expect(peekLevels.slice(1).every((level) => level === 3)).toBe(true);
    expect(isOrdered(peekLevels)).toBe(true);
  });

  test('remote-only jobs show the new place text in the location line and do not repeat the region', () => {
    const cases = [
      [REMOTE_ONLY_COUNTRIES_JOB, 'Lumen Health · Remote · Germany, France'],
      [REMOTE_ONLY_REGION_JOB, 'Lumen Health · Remote · Europe'],
      [REMOTE_ONLY_NONE_JOB, 'Lumen Health · Remote · Not stated'],
      [REMOTE_ONLY_FOUR_JOB, 'Lumen Health · Remote · Germany, Spain, France +1'],
    ] as const;
    for (const [job, header] of cases) {
      const { container, unmount } = render(<FactsBody job={job} />);
      expect(screen.getByText(header)).toBeTruthy();
      const headText = container.querySelector('[data-ph-main]')?.textContent ?? '';
      expect(headText).toContain(header);
      // The place line carries remote_from when there are no countries, so
      // the region is shown once on the screen.
      const regionJob = job === REMOTE_ONLY_REGION_JOB;
      const labels = Array.from(container.querySelectorAll('dt')).map(
        (node) => node.textContent,
      );
      expect(labels.includes('Remote from'), job.id).toBe(!regionJob && job.id !== 'p33');
      if (regionJob) {
        expect(
          container.querySelector('[data-basics]')?.textContent ?? '',
        ).not.toContain('Europe');
        expect(
          (container.querySelector('[data-fsub]')?.textContent?.match(/Europe/g) ?? [])
            .length,
        ).toBe(1);
      }
      unmount();
    }
  });

  test('country-only jobs show the country names with no Remote prefix, work mode as stated, and Open posting without loc', () => {
    const { container, unmount } = render(<FactsBody job={COUNTRY_ONLY_JOB} />);
    expect(screen.getByText('Lumen Health · Poland')).toBeTruthy();
    const labels = Array.from(container.querySelectorAll('dt')).map(
      (node) => node.textContent,
    );
    expect(labels).toContain('Work mode');
    const workModeValue = Array.from(container.querySelectorAll('dt'))
      .find((node) => node.textContent === 'Work mode')
      ?.nextElementSibling?.textContent;
    expect(workModeValue).toBe('Not stated');
    expect(labels).not.toContain('Remote from');
    expect(container.querySelector('[data-fsub]')?.textContent).toBe(
      'Lumen Health · Poland',
    );
    const apply = screen.getByRole('link', { name: 'Open posting' });
    expect(apply.getAttribute('href')).toBe('/out/p35');
    expect(container.querySelector('[data-also]')).toBeNull();
    unmount();

    render(<FactsBody job={COUNTRY_ONLY_MULTI_JOB} />);
    expect(screen.getByText(/United States, Canada/)).toBeTruthy();
    expect(screen.getByText('Hybrid')).toBeTruthy();
  });

  test('remote-only Apply has no loc query and there is no Also-in line', () => {
    const { container } = render(
      <FactsBody job={REMOTE_ONLY_COUNTRIES_JOB} />,
    );
    const primary = screen.getByRole('link', { name: 'Open posting' });
    expect(primary.getAttribute('href')).toBe('/out/p31');
    expect(container.querySelector('[data-also]')).toBeNull();
  });

  test('long titles stay full for assistive tech and wrap rather than truncate', () => {
    render(<FactsBody job={LONG_TITLE_JOB} />);
    const heading = screen.getByRole('heading', {
      level: 1,
      name: LONG_TITLE_JOB.title,
    });
    expect(heading.textContent).toBe(LONG_TITLE_JOB.title);
  });
});

describe('ActionsRow and ReportClosed', () => {
  test('puts the matched location primary first in DOM and preserves /out indexes', () => {
    const { container } = render(
      <FactsBody job={MULTI_LOCATION_JOB} />,
    );
    const primary = screen.getByRole('link', {
      name: 'Open posting · Berlin',
    });
    expect(primary.getAttribute('href')).toBe('/out/p4?loc=1');
    const positions = Array.from(
      container.querySelectorAll('a, button'),
    ).map((node) => node.textContent?.trim() ?? '');
    expect(positions[0]).toBe('Open posting · Berlin');
    expect(positions.indexOf('Report as closed')).toBeGreaterThan(0);

    const also = container.querySelector('[data-also]') as HTMLElement;
    expect(also.textContent).toContain('Also in');
    const links = within(also).getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute('href')).toBe('/out/p4?loc=0');
    expect(links[1].getAttribute('href')).toBe('/out/p4?loc=2');
    expect(links[0].textContent).toContain('London');
    expect(links[1].textContent).toContain('Amsterdam');
    for (const link of links) {
      expect(link.getAttribute('rel')).toBe('nofollow noopener noreferrer');
      expect(link.getAttribute('target')).toBe('_blank');
    }
    expect(primary.getAttribute('rel')).toBe('nofollow noopener');
    expect(primary.getAttribute('target')).toBeNull();
    // Outward links come before the tertiary line.
    const reportLine = container.querySelector('[data-report-line]') as HTMLElement;
    expect(
      also.compareDocumentPosition(reportLine) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  test('single location omits the city suffix and has no Also-in line', () => {
    const { container } = render(<FactsBody job={FULL_JOB} />);
    const primary = screen.getByRole('link', { name: 'Open posting' });
    expect(primary.getAttribute('href')).toBe('/out/p1?loc=0');
    expect(container.querySelector('[data-also]')).toBeNull();
  });

  test('reports once per press, then the status line takes focus and replaces the link', async () => {
    const user = userEvent.setup();
    const onReport = vi.fn();
    function Harness() {
      const [state, setState] = useState<ReportState>('idle');
      return (
        <>
          <ActionsRow
            jobId="p1"
            companyName="Lumen Health"
            locations={[{ city: 'Berlin', matched: true }]}
            reportState={state}
            onReportClosed={() => {
              onReport();
              setState('sent');
            }}
          />
          <button type="button">Elsewhere</button>
        </>
      );
    }
    const { container } = render(<Harness />);
    const line = container.querySelector('[data-report-line]') as HTMLElement;
    expect(line.textContent).toBe(
      "The full description is on Lumen Health's site · Report as closed",
    );
    const trigger = screen.getByRole('button', { name: 'Report as closed' });
    expect(trigger.tagName).toBe('BUTTON');
    fireEvent.click(trigger);
    expect(onReport).toHaveBeenCalledTimes(1);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe("Thanks. We'll recheck this role.");
    expect(document.activeElement).toBe(status);
    expect(status.getAttribute('tabindex')).toBe('-1');
    expect(screen.queryByRole('button', { name: 'Report as closed' })).toBeNull();

    // Keyboard activation works too.
    cleanup();
    const keyboardOnReport = vi.fn();
    render(
      <ActionsRow
        jobId="p1"
        companyName="Lumen Health"
        locations={[{ city: 'Berlin', matched: true }]}
        onReportClosed={keyboardOnReport}
      />,
    );
    const keyboardTrigger = screen.getByRole('button', {
      name: 'Report as closed',
    });
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Open posting' }));
    await user.tab();
    expect(document.activeElement).toBe(keyboardTrigger);
    await user.keyboard('{Enter}');
    expect(keyboardOnReport).toHaveBeenCalledTimes(1);
  });

  test('without a report callback the action is disabled with the honest note and claims nothing', () => {
    const { container } = render(<FactsBody job={FULL_JOB} />);
    const trigger = screen.getByRole('button', { name: 'Report as closed' });
    expect((trigger as HTMLButtonElement).disabled).toBe(true);
    const note = container.querySelector('[data-report-note]') as HTMLElement;
    expect(note.textContent).toBe(
      "Reporting a closed job is coming soon. We haven't saved anything.",
    );
    fireEvent.click(trigger);
    expect(screen.queryByRole('status')).toBeNull();
    expect(container.textContent).not.toContain(
      "Thanks. We'll recheck this role.",
    );
    expect(container.textContent).not.toContain('queued');
  });

  test('null check age never shows the green fresh dot or "checked time not stated at X"', () => {
    const withFallback = render(
      <FactsBody
        job={makeJobFacts({
          receipt: {
            checkedAgeMinutes: null,
            checkedFallback: 'Dec 20, 10:42 UTC',
          },
        })}
      />,
    );
    let receipt = withFallback.container.querySelector(
      '[data-receipt="open"]',
    ) as HTMLElement;
    expect(receipt.textContent).toContain('Open ·');
    expect(receipt.textContent).toContain('checked Dec 20, 10:42 UTC');
    expect(receipt.textContent).not.toContain('time not stated');
    expect(receipt.textContent).not.toContain('ago');
    expect(receipt.querySelector('[data-mark-status="fresh"]')).toBeNull();
    expect(receipt.querySelector('[data-fuse="receipt"]')).not.toBeNull();
    expect(receipt.querySelector('[data-mark=""]')).toBeNull();
    cleanup();

    const withoutFallback = render(
      <FactsBody
        job={makeJobFacts({
          receipt: { checkedAgeMinutes: null, checkedFallback: undefined },
        })}
      />,
    );
    receipt = withoutFallback.container.querySelector(
      '[data-receipt="open"]',
    ) as HTMLElement;
    expect(receipt.textContent).toBe('Open · check time not stated');
    expect(receipt.textContent).not.toContain('checked time not stated at');
    expect(receipt.querySelector('[data-mark-status="fresh"]')).toBeNull();
  });

  test('limited and error copies come from reportState; mounting already reported takes no focus', () => {
    const { rerender } = render(
      <FactsBody job={FULL_JOB} reportState="limited" />,
    );
    const limited = screen.getByRole('status');
    expect(limited.textContent).toBe(
      "You've reported a lot today. Try again tomorrow.",
    );
    expect(document.activeElement).not.toBe(limited);

    rerender(<FactsBody job={FULL_JOB} reportState="error" />);
    const error = screen.getByRole('status');
    expect(error.textContent).toBe(
      "That didn't go through. We haven't saved anything. Try again.",
    );
    expect(document.activeElement).not.toBe(error);

    rerender(<FactsBody job={FULL_JOB} reportState="sending" />);
    const sending = screen.getByRole('status');
    expect(sending.textContent).toBe('Sending…');
    expect(document.activeElement).not.toBe(sending);

    rerender(<FactsBody job={FULL_JOB} reportState="unavailable" />);
    const unavailable = screen.getByRole('status');
    expect(unavailable.textContent).toBe(
      "Reporting a closed job is coming soon. We haven't saved anything.",
    );
    expect(document.activeElement).not.toBe(unavailable);

    rerender(<FactsBody job={FULL_JOB} reportState="sent" />);
    const sent = screen.getByRole('status');
    expect(sent.textContent).toBe("Thanks. We'll recheck this role.");
    expect(document.activeElement).not.toBe(sent);
  });

  test('focus moves to the status line only after the report press, including to limited', () => {
    const onReportClosed = vi.fn();
    const { rerender } = render(
      <FactsBody
        job={FULL_JOB}
        reportState="idle"
        onReportClosed={onReportClosed}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Report as closed' }));
    expect(onReportClosed).toHaveBeenCalledTimes(1);
    rerender(
      <FactsBody
        job={FULL_JOB}
        reportState="limited"
        onReportClosed={onReportClosed}
      />,
    );
    expect(document.activeElement).toBe(screen.getByRole('status'));
  });
});

describe('Closed state', () => {
  test('page receipt, reason sentence, one way back, similar roles as Rows, no Apply', () => {
    const { container } = render(
      <FactsBody job={CLOSED_JOB} allRolesHref="#results" />,
    );
    const receipt = container.querySelector('[data-receipt="closed"]') as HTMLElement;
    expect(receipt.textContent).toBe(
      'Closed on Dec 17 · no longer at Pantry & Co',
    );
    expect(screen.queryByRole('link', { name: /Open posting/ })).toBeNull();
    expect(screen.queryByText('Report as closed')).toBeNull();

    const reason = container.querySelector('[data-closed-reason]') as HTMLElement;
    expect(reason.textContent).toContain(
      "It's no longer on Pantry & Co's hiring page, so there is nothing to apply to.",
    );
    expect(reason.textContent).toContain('Similar open roles are on this page, or see all roles.');
    const allRoles = screen.getByRole('link', { name: 'see all roles' });
    expect(allRoles.getAttribute('href')).toBe('#results');

    expect(screen.getByRole('heading', { name: 'Similar open roles 3' })).toBeTruthy();
    const similar = container.querySelector('[data-closed-similar]') as HTMLElement;
    const list = within(similar);
    expect(list.getAllByRole('listitem')).toHaveLength(3);
    expect(
      list.getByRole('link', { name: 'Senior Product Designer' }).getAttribute('href'),
    ).toBe('#job-p1');
    expect(
      list.getByRole('link', { name: 'Product Designer, Payments' }),
    ).toBeTruthy();
    expect(
      list.getByRole('link', { name: 'Senior UX Researcher' }),
    ).toBeTruthy();

    // The shared facts are still shown for a closed role.
    expect(screen.getByText('The basics')).toBeTruthy();
    expect(screen.getByText('From the posting')).toBeTruthy();
    expect(screen.getByText('About Pantry & Co')).toBeTruthy();
  });

  test('in the peek the copy does not point to a list it does not show', () => {
    const { container } = render(
      <FactsBody
        job={CLOSED_JOB}
        inPeek
        headingLevel="h2"
        allRolesHref="#results"
      />,
    );
    const reason = container.querySelector('[data-closed-reason]') as HTMLElement;
    expect(reason.textContent).not.toContain('see all roles');
    expect(reason.textContent).not.toContain('on this page');
    expect(screen.queryByRole('link', { name: 'see all roles' })).toBeNull();
    expect(
      screen.getByRole('heading', { level: 2, name: CLOSED_JOB.title }),
    ).toBeTruthy();
    expect(container.querySelector('[data-peek-head]')).not.toBeNull();
    expect(isOrdered(headingLevels(container))).toBe(true);
  });

  test('closed without similar roles still offers the way back on the page', () => {
    render(
      <Closed
        companyName="Lumen Health"
        closed={{ closedOn: 'Dec 17', similarRoles: [] }}
        allRolesHref="#results"
      />,
    );
    expect(screen.getByRole('link', { name: 'see all roles' }).getAttribute('href')).toBe(
      '#results',
    );
    expect(screen.queryByText('Similar open roles')).toBeNull();
  });
});

describe('FactList and AboutCompany', () => {
  test('FactList is a semantic dl with label/value pairs and muted Not stated', () => {
    const { container } = render(
      <FactList
        items={[
          { label: 'Level', value: 'Senior' },
          { label: 'Salary', value: null },
          { label: 'Languages', value: ['English', 'German'] },
        ]}
      />,
    );
    const dl = container.querySelector('dl');
    expect(dl).not.toBeNull();
    expect(dl?.getAttribute('data-fact-list')).toBe('');
    const terms = screen.getAllByText(/Level|Salary|Languages/);
    expect(terms).toHaveLength(3);
    expect(container.querySelectorAll('dt')).toHaveLength(3);
    expect(container.querySelectorAll('dd')).toHaveLength(3);
    const missing = container.querySelector('[data-not-stated]') as HTMLElement;
    expect(missing.textContent).toBe('Not stated');
    expect(missing.parentElement?.textContent).toBe('Not stated');
  });

  test('AboutCompany credits only the Wikidata fields supplied and links out with rel', () => {
    expect(wikidataCredit(FULL_JOB.company)).toBe(
      'Founded, headquarters and size from Wikidata (CC0), size as of 2025.',
    );
    const onlyFounded = makeJobFacts({
      company: {
        ...FULL_JOB.company,
        headquarters: null,
        size: null,
        sizeYear: null,
      },
    });
    expect(wikidataCredit(onlyFounded.company)).toBe(
      'Founded from Wikidata (CC0).',
    );
    const none = makeJobFacts({
      company: {
        ...FULL_JOB.company,
        founded: null,
        headquarters: null,
        size: null,
        sizeYear: null,
      },
    });
    expect(wikidataCredit(none.company)).toBeNull();

    const { container } = render(
      <AboutCompany company={FULL_JOB.company} jobId="p1" />,
    );
    expect(screen.getByText('Founded, headquarters and size from Wikidata (CC0), size as of 2025.')).toBeTruthy();
    const links = container.querySelectorAll('[data-company-links] a');
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute('href')).toBe('https://lumenhealth.example');
    expect(links[1].getAttribute('href')).toContain('glassdoor.com');
    for (const link of Array.from(links)) {
      expect(link.getAttribute('rel')).toBe('nofollow noopener noreferrer');
      expect(link.getAttribute('target')).toBe('_blank');
    }
    const other = container.querySelector('[data-other-roles]') as HTMLElement;
    expect(other.textContent).toContain('Also open here:');
    expect(within(other).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Product Designer, Patient App',
      'UX Researcher',
    ]);
    // A role that is the current job is never repeated.
    const self = render(
      <AboutCompany
        company={{
          ...FULL_JOB.company,
          otherRoles: [{ id: 'p1', title: 'This role' }],
        }}
        jobId="p1"
      />,
    );
    expect(within(self.container).getByText('No other open design roles here right now.')).toBeTruthy();
  });
});

describe('FactsBody controlled props', () => {
  test('accepts every ReportState value without changing the rest of the body', () => {
    for (const state of [
      'sending',
      'sent',
      'limited',
      'error',
      'unavailable',
    ] as const) {
      const job: JobFacts = FULL_JOB;
      const { unmount } = render(
        <FactsBody job={job} reportState={state} />,
      );
      expect(screen.getByRole('status')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Open posting' })).toBeTruthy();
      unmount();
    }
  });
});

describe('ReportClosed W7 copy, focus and disabled note', () => {
  test('the server render has the trigger disabled until hydrated, and it is enabled once React has attached', () => {
    const html = renderToString(
      <FactsBody job={FULL_JOB} reportState="idle" onReportClosed={() => {}} />,
    );
    const tag = /<button[^>]*data-report-trigger[^>]*>/.exec(html)?.[0] ?? '';
    expect(tag, 'trigger is in the server HTML').not.toBe('');
    expect(tag).toMatch(/\sdisabled(=|\s|>)/);
    // After hydration (the client render) the same trigger is enabled.
    render(
      <FactsBody job={FULL_JOB} reportState="idle" onReportClosed={() => {}} />,
    );
    expect(
      (screen.getByRole('button', { name: 'Report as closed' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  test('fresh press moves focus to the status text in every state and never to body', () => {
    const states = [
      ['sending', 'Sending…'],
      ['sent', "Thanks. We'll recheck this role."],
      ['limited', "You've reported a lot today. Try again tomorrow."],
      ['error', "That didn't go through. We haven't saved anything. Try again."],
      [
        'unavailable',
        "Reporting a closed job is coming soon. We haven't saved anything.",
      ],
    ] as const;
    for (const [state, copy] of states) {
      const { rerender } = render(
        <FactsBody job={FULL_JOB} reportState="idle" onReportClosed={() => {}} />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Report as closed' }));
      rerender(
        <FactsBody
          job={FULL_JOB}
          reportState={state}
          onReportClosed={() => {}}
        />,
      );
      const status = screen.getByRole('status');
      expect(status.textContent, state).toBe(copy);
      expect(document.activeElement, state).toBe(status);
      expect(document.activeElement, state).not.toBe(document.body);
      cleanup();
    }
  });

  test('after error the quiet Report as closed button returns beside the status text as the next tab stop', async () => {
    const user = userEvent.setup();
    const onReportClosed = vi.fn();
    const { container, rerender } = render(
      <FactsBody job={FULL_JOB} reportState="idle" onReportClosed={onReportClosed} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Report as closed' }));
    expect(onReportClosed).toHaveBeenCalledTimes(1);
    rerender(
      <FactsBody job={FULL_JOB} reportState="error" onReportClosed={onReportClosed} />,
    );
    const status = screen.getByRole('status');
    expect(status.textContent).toBe(
      "That didn't go through. We haven't saved anything. Try again.",
    );
    expect(document.activeElement).toBe(status);
    const retry = screen.getByRole('button', { name: 'Report as closed' });
    expect((retry as HTMLButtonElement).disabled).toBe(false);
    expect(retry.getAttribute('tabindex')).toBeNull();
    const line = container.querySelector('[data-report-line]') as HTMLElement;
    expect(line.contains(status)).toBe(true);
    expect(line.contains(retry)).toBe(true);
    expect(line.textContent).toContain('Try again. · Report as closed');

    await user.tab();
    expect(document.activeElement).toBe(retry);
    fireEvent.click(retry);
    expect(onReportClosed).toHaveBeenCalledTimes(2);
  });

  test('after sent, limited, sending and unavailable the retry button stays gone', () => {
    for (const state of ['sent', 'limited', 'sending', 'unavailable'] as const) {
      const { unmount } = render(
        <FactsBody job={FULL_JOB} reportState={state} onReportClosed={() => {}} />,
      );
      expect(screen.getByRole('status'), state).toBeTruthy();
      expect(
        screen.queryByRole('button', { name: 'Report as closed' }),
        state,
      ).toBeNull();
      unmount();
    }
  });

  test('disabled note has a separator and is referenced by aria-describedby', () => {
    const { container } = render(<FactsBody job={FULL_JOB} />);
    const trigger = screen.getByRole('button', { name: 'Report as closed' });
    expect((trigger as HTMLButtonElement).disabled).toBe(true);
    const note = container.querySelector('[data-report-note]') as HTMLElement;
    expect(note.id).toBeTruthy();
    expect(trigger.getAttribute('aria-describedby')).toBe(note.id);
    const line = container.querySelector('[data-report-line]') as HTMLElement;
    expect(line.textContent).toContain('Report as closed · ');
    expect(line.textContent).toContain(
      "Reporting a closed job is coming soon. We haven't saved anything.",
    );
  });
});
