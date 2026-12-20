/**
 * Pure mapper from a getJob payload to the FactsBody `JobFacts` shape (W4a).
 *
 * Server-safe by construction: the receipt carries no relative age (the client
 * derives it from verified_at against a serverNow-anchored clock) and every
 * date is absolute. Per-location `apply_url` and `loc_key` stay in the server
 * detail blob and are never copied into the client facts; ActionsRow builds
 * `/out/{id}?loc={n}` from the preserved location index order.
 *
 * Unknown fields stay null/empty so FactsBody renders "Not stated" (AC-D5).
 * `closed` stays undefined: open pages only, the closed state is W4b.
 */
import type { JobPayload } from '../data';
import type {
  JobBasics,
  JobCompany,
  JobFacts,
  JobFromPosting,
  JobLocation,
} from '../../components/product/FactsBody';
import {
  checkedFallbackLabel,
  formatDateUtcLabel,
  formatSalary,
  formatShortDateUtc,
  utcDayKey,
} from './format';

const UNKNOWN_COMPANY = 'Not stated';

function toLocations(job: JobPayload['job']): JobLocation[] {
  return job.locations.map((location) => ({
    city: location.city,
    country: location.country,
    region: location.region,
  }));
}

function toBasics(job: JobPayload['job']): JobBasics {
  const posted = formatShortDateUtc(job.posted_at);
  const sameDay =
    job.posted_at !== null &&
    utcDayKey(job.posted_at) === utcDayKey(job.first_seen_at);
  const firstSeen = sameDay ? posted : formatDateUtcLabel(job.first_seen_at);
  return {
    level: job.level,
    workMode: job.work_mode,
    remoteFrom: job.remote_from,
    salary: formatSalary(job.salary),
    posted,
    firstSeen,
  };
}

function toFromPosting(job: JobPayload['job']): JobFromPosting {
  return {
    keySkills: job.key_skills,
    experience: job.experience,
    reportsTo: job.reports_to,
    portfolio: job.portfolio,
    interviews: job.interview_process,
    equity: job.equity,
    applyBy: formatDateUtcLabel(job.apply_by),
    languages: job.languages,
    visa: job.visa,
    relocation: job.relocation,
    workingHours: job.remote_hours,
    tools: job.tools,
    employment: job.employment,
    team: job.department,
  };
}

function toCompany({ job, company }: JobPayload): JobCompany {
  return {
    name: company?.name ?? UNKNOWN_COMPANY,
    logo: company?.logo ?? null,
    website: company?.website ?? null,
    industry: company?.industry ?? null,
    founded: company?.founded ?? null,
    headquarters: company?.headquarters ?? null,
    size: company?.size ?? null,
    sizeYear: company?.size_year ?? null,
    country: company?.country_name ?? company?.country ?? null,
    hiringSystem: job.source ?? null,
  };
}

export function toJobFacts(payload: JobPayload): JobFacts {
  const { job, receipt } = payload;
  const summaryAllowed =
    job.allow_summary &&
    job.summary_confident &&
    typeof job.summary === 'string' &&
    job.summary.trim().length > 0;
  return {
    id: job.id,
    title: job.title,
    company: toCompany(payload),
    locations: toLocations(job),
    receipt: {
      checkedAgeMinutes: null,
      checkedFallback: checkedFallbackLabel(receipt.verified_at),
    },
    allowSummary: job.allow_summary,
    summary: summaryAllowed
      ? { text: job.summary as string, confident: true }
      : null,
    focusTags: job.focus_tags ?? [],
    basics: toBasics(job),
    fromPosting: toFromPosting(job),
    closed: undefined,
  };
}
