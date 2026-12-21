import type { Metadata } from 'next';
import { requestNow } from '@/lib/data';
import CompaniesPageClient from './CompaniesPageClient';
import { loadCompaniesView } from './load';
import { companiesMetadata } from './metadata';

// Never cached or prerendered: the page renders request-time data and must
// stay private, no-store at the framework level.
export const dynamic = 'force-dynamic';

interface CompaniesPageProps {
  searchParams: Promise<{ company?: string | string[] }>;
}

export async function generateMetadata(): Promise<Metadata> {
  return companiesMetadata();
}

export default async function Page({ searchParams }: CompaniesPageProps) {
  const params = await searchParams;
  const rawCompany = Array.isArray(params.company)
    ? params.company[0]
    : params.company;
  const now = requestNow().toISOString();
  const view = loadCompaniesView({ now });
  return (
    <CompaniesPageClient
      initialView={view}
      initialCompanyId={typeof rawCompany === 'string' ? rawCompany : null}
    />
  );
}
