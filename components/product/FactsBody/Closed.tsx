import { Mark } from '../../primitives/Mark';
import { Row } from '../../primitives/Row';
import { RowList } from '../../primitives/RowList';
import { TextLink } from '../../primitives/TextLink';
import type { FactsHeadingLevel, JobClosed } from './types';

export interface ClosedProps {
  companyName: string;
  closed: JobClosed;
  /** In the peek, the copy never points to a results list the peek doesn't show (R12). */
  inPeek?: boolean;
  headingLevel?: FactsHeadingLevel;
  /** "see all roles" target on the full job page; defaults to "/". */
  allRolesHref?: string;
  className?: string;
}

/**
 * AC-K13: one reason sentence, one way back on the full page (none in the
 * peek), and similar open roles as Rows. There is no Apply action here.
 */
export function Closed({
  companyName,
  closed,
  inPeek = false,
  headingLevel = 'h1',
  allRolesHref = '/',
  className,
}: ClosedProps) {
  const similarRoles = (closed.similarRoles ?? []).slice(0, 4);
  const hasSimilar = similarRoles.length > 0;
  const headingClass =
    'jb:m-[0px] jb:mt-(--jb-stack-section) jb:flex jb:items-baseline jb:gap-(--jb-inline-icon) jb:text-section jb:font-medium jb:text-text-primary';
  const headingContent = (
    <>
      Similar open roles{' '}
      <span className="jb:text-button-label jb:font-regular jb:text-text-tertiary">
        {similarRoles.length}
      </span>
    </>
  );

  return (
    <div
      data-closed=""
      className={[className].filter(Boolean).join(' ')}
    >
      <p
        data-closed-reason=""
        className="jb:m-[0px] jb:mt-(--jb-stack-block) jb:text-ui jb:text-text-secondary"
      >
        It&apos;s no longer on {companyName}&apos;s hiring page, so there is
        nothing to apply to.
        {inPeek ? (
          hasSimilar ? (
            <> Similar open roles are below.</>
          ) : null
        ) : hasSimilar ? (
          <>
            {' '}
            Similar open roles are on this page, or{' '}
            <TextLink href={allRolesHref}>see all roles</TextLink>.
          </>
        ) : (
          <>
            {' '}
            You can{' '}
            <TextLink href={allRolesHref}>see all roles</TextLink>.
          </>
        )}
      </p>

      {hasSimilar ? (
        <section
          data-closed-similar=""
          className="jb:flex jb:min-w-[0px] jb:flex-col"
        >
          {headingLevel === 'h1' ? (
            <h2 data-fsec="" className={headingClass}>
              {headingContent}
            </h2>
          ) : (
            <h3 data-fsec="" className={headingClass}>
              {headingContent}
            </h3>
          )}
          <div data-closed-similar-list="" className="jb:mt-(--jb-stack-related)">
            <RowList in="panel">
              {similarRoles.map((role) => {
                const subtitle = role.location?.trim()
                  ? `${role.company} · ${role.location.trim()}`
                  : role.company;
                return (
                  <Row
                    key={role.id}
                    density="compact"
                    href={role.href}
                    title={role.title}
                    subtitle={subtitle}
                    lead={
                      <Mark
                        of="source"
                        size={24}
                        src={role.logo ?? undefined}
                        name={role.company}
                      />
                    }
                  />
                );
              })}
            </RowList>
          </div>
        </section>
      ) : null}
    </div>
  );
}
