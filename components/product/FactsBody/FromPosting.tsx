import { Chip } from '../../primitives/Chip';
import { FactList, type FactItem } from './FactList';
import {
  NOTE_CLASSES,
  SECTION_HEADING_CLASSES,
  formatExperience,
  joinList,
} from './format';
import type { FactsHeadingLevel, FactsWorkMode, JobFromPosting } from './types';

export interface FromPostingProps {
  fromPosting?: JobFromPosting | null;
  workMode?: FactsWorkMode | null;
  headingLevel?: FactsHeadingLevel;
  className?: string;
}

/**
 * "From the posting" (AC-K24): key skills as label Chips, then the extracted
 * facts. Every absent field reads "Not stated"; Apply by is only shown when
 * given and Working hours only for remote roles. One line says they are extracted.
 */
export function FromPosting({
  fromPosting,
  workMode,
  headingLevel = 'h1',
  className,
}: FromPostingProps) {
  const facts = fromPosting ?? {};
  const headingClass = SECTION_HEADING_CLASSES;
  const skills = (facts.keySkills ?? [])
    .map((skill) => skill.trim())
    .filter(Boolean);
  const applyBy = facts.applyBy?.trim();

  const items: FactItem[] = [
    {
      label: 'Experience',
      value: formatExperience(facts.experience),
    },
    { label: 'Reports to', value: facts.reportsTo },
    { label: 'Portfolio', value: facts.portfolio },
    { label: 'Interviews', value: facts.interviews },
    { label: 'Equity', value: facts.equity },
    ...(applyBy ? [{ label: 'Apply by', value: applyBy }] : []),
    { label: 'Languages', value: joinList(facts.languages) },
    { label: 'Visa', value: facts.visa },
    { label: 'Relocation', value: facts.relocation },
    ...(workMode === 'remote'
      ? [{ label: 'Working hours', value: facts.workingHours }]
      : []),
    { label: 'Tools named', value: joinList(facts.tools) },
    { label: 'Employment', value: facts.employment },
    { label: 'Team', value: facts.team },
  ];

  return (
    <section data-from-posting="" className={className}>
      {headingLevel === 'h1' ? (
        <h2 data-fsec="" className={headingClass}>
          From the posting
        </h2>
      ) : (
        <h3 data-fsec="" className={headingClass}>
          From the posting
        </h3>
      )}

      <div
        data-key-skills=""
        className="jb:mt-(--jb-stack-related) jb:flex jb:flex-wrap jb:items-center jb:gap-(--jb-inline-pair)"
      >
        <span className="jb:mr-(--jb-inline-pair) jb:text-button-label jb:text-text-secondary">
          Key skills
        </span>
        {skills.length > 0 ? (
          skills.map((skill) => (
            <Chip as="tag" key={skill}>
              {skill}
            </Chip>
          ))
        ) : (
          <span
            data-not-stated=""
            className="jb:text-button-label jb:text-text-tertiary"
          >
            Not stated
          </span>
        )}
      </div>

      <FactList items={items} className="jb:mt-(--jb-stack-related)" />

      <p
        data-extracted-note=""
        className={['jb:m-[0px] jb:mt-(--jb-stack-related)', NOTE_CLASSES].join(' ')}
      >
        Extracted from the posting. Anything it doesn&apos;t say reads “Not stated”.
      </p>
    </section>
  );
}
