'use client';

import { useEffect, useRef } from 'react';
import { Button } from '../../primitives/Button';
import { Count } from '../../primitives/Count';
import { Field } from '../../primitives/Field';
import { Menu, type MenuGroup, type MenuItem } from '../../primitives/Menu';
import { Row } from '../../primitives/Row';
import { RowList } from '../../primitives/RowList';
import { Section } from '../../primitives/Section';
import {
  LEVEL_NOT_STATED,
  LEVEL_SECTIONS,
  addCountry,
  allRolesFilters,
  countryRegionsFromFacets,
  differsFromDefault,
  isAllRoles,
  levelSectionState,
  reset,
  resolveRegionFromLocation,
  regionLabel,
  regionOptionLabel,
  setCountries,
  setPosted,
  setRegion,
  setValues,
  toggleLevelSection,
  toggleSalaryOnly,
  toggleValue,
  REGIONS,
  type FacetOption,
  type FilterFacets,
  type FilterMenuMode,
  type FilterState,
  type FilterStatus,
  type LevelSectionId,
  type PostedRange,
} from '../../../lib/filters';

export interface FilterRailProps {
  value: FilterState;
  onChange: (next: FilterState) => void;
  facets: FilterFacets;
  status: FilterStatus;
  /** The region from the visitor's location; unknown means Worldwide. */
  regionFromLocation?: string | null;
  /** Sheet close action; row 8 passes this and wraps the rail in the sheet. */
  onClose?: () => void;
  /** Anchored menus for the desktop rail; inline Menus inside the phone sheet. */
  menuMode?: FilterMenuMode;
  /**
   * True (default) renders the rail as its own Filters landmark (`aside`).
   * False renders a plain element for use inside AppShell's rail aside so
   * landmarks are never nested.
   */
  landmark?: boolean;
  /** Reset action; when provided it replaces `onChange(reset(regionFromLocation))`. */
  onReset?: () => void;
  /**
   * Whether Reset is available. Defaults to `differsFromDefault`; the roles
   * page passes whether the controller state differs from the entry (a
   * shared link's own filters are its default).
   */
  canReset?: boolean;
}

interface MultiTriggerConfig {
  key: 'remoteFrom' | 'cities' | 'industries' | 'types' | 'sources';
  label: string;
  options: FacetOption[];
}

const TOUCH_HIT_BASE_CLASS =
  "jb:relative jb:max-[900px]:after:absolute jb:max-[900px]:after:block jb:max-[900px]:after:content-['']";
// Reset is wider than 44 px on its own; only its height grows to 44 px.
const RESET_TOUCH_HIT_CLASS = `${TOUCH_HIT_BASE_CLASS} jb:max-[900px]:after:left-[0px] jb:max-[900px]:after:right-[0px] jb:max-[900px]:after:-top-8 jb:max-[900px]:after:-bottom-8`;
// The 28 px Close button grows to 46 × 44 px; its left edge stops 2 px short of
// Reset's hit area instead of extending 8 px into it across the 4 px gap.
const CLOSE_TOUCH_HIT_CLASS = `${TOUCH_HIT_BASE_CLASS} jb:max-[900px]:after:-top-8 jb:max-[900px]:after:-bottom-8 jb:max-[900px]:after:-left-2 jb:max-[900px]:after:-right-16`;

function optionLabel(options: FacetOption[], value: string): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

function multiTriggerValue(
  options: FacetOption[],
  selected: readonly string[],
): string | undefined {
  if (selected.length === 0) return undefined;
  if (selected.length === 1) return optionLabel(options, selected[0]);
  return `${selected.length} selected`;
}

export function FilterRail({
  value,
  onChange,
  facets,
  status,
  regionFromLocation,
  onClose,
  menuMode = 'anchored',
  landmark = true,
  onReset,
  canReset,
}: FilterRailProps) {
  const showCounts = status === 'ready';
  const showReset = canReset ?? differsFromDefault(value, regionFromLocation);
  const firstControlRef = useRef<HTMLDivElement>(null);
  const resetFocusPendingRef = useRef(false);

  useEffect(() => {
    if (showReset || !resetFocusPendingRef.current) return;
    resetFocusPendingRef.current = false;
    firstControlRef.current
      ?.querySelector<HTMLElement>(
        'button:not([disabled]), [role="button"], a[href], input:not([disabled])',
      )
      ?.focus({ preventScroll: true });
  }, [showReset]);

  const handleReset = () => {
    resetFocusPendingRef.current = true;
    if (onReset) onReset();
    else onChange(reset(regionFromLocation));
  };
  const defaultRegion = resolveRegionFromLocation(regionFromLocation);
  const countryRegions = countryRegionsFromFacets(facets);
  const inline = menuMode === 'inline';
  const inSheet = Boolean(onClose);
  const menuClassName = inline
    ? undefined
    : 'jb:max-w-[calc(var(--jb-col-xl)+var(--jb-col-lg))]';
  const triggerFieldClassName =
    'jb:max-[900px]:[&>[data-field-control]]:h-(--jb-row-height-list)';

  const isZero = (count: number, checked: boolean) =>
    showCounts && count === 0 && !checked;

  const renderOptionRow = (
    option: FacetOption,
    checked: boolean,
    onToggle: () => void,
    indent = false,
  ) => {
    const zero = isZero(option.count, checked);
    const title = indent ? (
      <span className="jb:block jb:pl-16 jb:break-words">{option.label}</span>
    ) : (
      option.label
    );
    return (
      <Row
        key={option.value}
        density="compact"
        title={title}
        col={showCounts ? <Count>{option.count}</Count> : undefined}
        muted={zero}
        checkbox={{
          checked,
          disabled: zero,
          onChange: onToggle,
        }}
      />
    );
  };

  const renderOptionList = (
    options: FacetOption[],
    selected: readonly string[],
    onToggle: (option: FacetOption) => void,
  ) => (
    <RowList in="page">
      {options.map((option) =>
        renderOptionRow(
          option,
          selected.includes(option.value),
          () => onToggle(option),
        ),
      )}
    </RowList>
  );

  const toMenuItems = (options: FacetOption[], selected: readonly string[]): MenuItem[] =>
    options.map((option) => {
      const disabled = isZero(option.count, selected.includes(option.value));
      return {
        value: option.value,
        label: option.label,
        count: showCounts ? option.count : undefined,
        disabled,
      };
    });

  const multiGroups: MultiTriggerConfig[] = [
    {
      key: 'remoteFrom',
      label: 'Remote open to',
      options: facets.remoteFrom,
    },
    { key: 'cities', label: 'City', options: facets.cities },
    { key: 'industries', label: 'Industry', options: facets.industries },
    { key: 'types', label: 'Type', options: facets.types },
    { key: 'sources', label: 'Source', options: facets.sources },
  ];

  const renderMultiMenu = (config: MultiTriggerConfig) => {
    const selected = value[config.key];
    const triggerValue = multiTriggerValue(config.options, selected);
    return (
      <div
        key={config.key}
        data-filter-menu={config.key}
        className="jb:w-full"
      >
        <Menu
          label={config.label}
          selection="multiple"
          items={toMenuItems(config.options, selected)}
          value={[...selected]}
          onChange={(next) => onChange(setValues(value, config.key, next))}
          searchable={config.options.length > 8}
          inline={inline}
          className={menuClassName}
          trigger={
            <Field
              as="select"
              size="sm"
              label={config.label}
              placeholder="Any"
              value={triggerValue}
              className={triggerFieldClassName}
            />
          }
        />
      </div>
    );
  };

  const renderCountryMenu = () => {
    const regionValues = [...REGIONS, 'all'] as const;
    const regionOptions = regionValues.map((region) => {
      const count =
        facets.regions.find((option) => option.value === region)?.count ?? 0;
      return { value: region, label: region, count };
    });
    const regionItems: MenuItem[] = regionOptions.map((option) => {
      const selected = value.region === option.value;
      return {
        value: option.value,
        label: regionOptionLabel(option.value),
        count: showCounts ? option.count : undefined,
        disabled: isZero(option.count, selected),
      };
    });

    const sortedCountries = [...facets.countries].sort((a, b) =>
      showCounts
        ? b.count - a.count || a.label.localeCompare(b.label)
        : a.label.localeCompare(b.label),
    );
    const countryHeading =
      value.region === 'all'
        ? 'Countries'
        : `Countries in ${
            facets.regions.find((option) => option.value === value.region)
              ?.label ?? regionLabel(value.region)
          }`;
    const countryItems: MenuItem[] = sortedCountries.map((country) => {
      const selected = value.countries.includes(country.value);
      const outsideRegion =
        value.region !== 'all' && country.region !== value.region;
      return {
        value: country.value,
        label: country.label,
        count: showCounts ? country.count : undefined,
        disabled: isZero(country.count, selected),
        searchOnly: outsideRegion && !selected,
      };
    });

    const groups: MenuGroup[] = [
      {
        key: 'region',
        heading: 'Region',
        label: 'Region',
        selection: 'single',
        items: regionItems,
        value: value.region,
        onChange: (next) =>
          onChange(setRegion(value, next as string, countryRegions)),
      },
      {
        key: 'countries',
        heading: countryHeading,
        label: countryHeading,
        selection: 'multiple',
        items: countryItems,
        value: [...value.countries],
        onChange: (next) => {
          const nextCountries = next as string[];
          const added = nextCountries.find(
            (country) => !value.countries.includes(country),
          );
          if (added) {
            // Adding a country follows the parser's AC-K22 rule 4 semantics.
            onChange(addCountry(value, added, countryRegions));
            return;
          }
          // Removing a country keeps the current region. Removing the country
          // that caused Worldwide does not restore the earlier region
          // (backlog 57(b); the Lead decided: not restored; the region chip
          // stays editable).
          onChange(setCountries(value, nextCountries, countryRegions));
        },
      },
    ];

    const countryValue =
      value.countries.length > 0
        ? value.countries.length === 1
          ? optionLabel(
              facets.countries,
              value.countries[0],
            )
          : `${value.countries.length} selected`
        : regionOptionLabel(value.region);
    const countryIsDefault =
      value.countries.length === 0 && value.region === defaultRegion;

    return (
      <div data-filter-menu="country" className="jb:w-full">
        <Menu
          label="Country"
          groups={groups}
          searchable
          searchPlaceholder="Search country…"
          inline={inline}
          className={menuClassName}
          trigger={
            <Field
              as="select"
              size="sm"
              label="Country"
              placeholder={countryValue}
              value={countryIsDefault ? undefined : countryValue}
              className={triggerFieldClassName}
            />
          }
        />
      </div>
    );
  };

  const renderPostedMenu = () => {
    const selectedLabel = facets.posted.find(
      (option) => option.value === value.posted,
    )?.label;
    const items: MenuItem[] = facets.posted.map((option) => ({
      value: option.value,
      label: option.label,
      count: showCounts ? option.count : undefined,
      disabled: isZero(option.count, value.posted === option.value),
    }));
    return (
      <div data-filter-menu="posted" className="jb:w-full">
        <Menu
          label="Date posted"
          selection="single"
          items={items}
          value={value.posted}
          onChange={(next) => onChange(setPosted(value, next as PostedRange))}
          inline={inline}
          className={menuClassName}
          trigger={
            <Field
              as="select"
              size="sm"
              label="Date posted"
              placeholder="Any time"
              value={value.posted === 'any' ? undefined : selectedLabel}
              className={triggerFieldClassName}
            />
          }
        />
      </div>
    );
  };

  const resetButton = showReset ? (
    <Button
      variant="ghost"
      className={inSheet ? RESET_TOUCH_HIT_CLASS : undefined}
      onClick={handleReset}
    >
      Reset
    </Button>
  ) : null;

  const headerActions =
    resetButton || onClose ? (
      <div className="jb:flex jb:items-center jb:gap-(--jb-inline-pair)">
        {resetButton}
        {onClose ? (
          <Button
            variant="ghost"
            size="icon"
            icon="x"
            aria-label="Close filters"
            className={CLOSE_TOUCH_HIT_CLASS}
            onClick={onClose}
          />
        ) : null}
      </div>
    ) : undefined;

  const renderLevelSection = (sectionId: LevelSectionId) => {
    const section = LEVEL_SECTIONS.find((item) => item.id === sectionId);
    if (!section) return null;
    const sectionState = levelSectionState(value, sectionId);
    const sectionOptions: FacetOption[] = section.levels.map((level) => ({
      value: level,
      label: level,
      count:
        facets.levels.find((option) => option.value === level)?.count ?? 0,
    }));
    const sectionCount = sectionOptions.reduce(
      (total, option) => total + option.count,
      0,
    );
    const checked = sectionState === 'all';
    const indeterminate = sectionState === 'mixed';
    return (
      <>
        <Row
          key={section.id}
          density="compact"
          title={
            <span className="jb:font-medium">{section.label}</span>
          }
          col={showCounts ? <Count>{sectionCount}</Count> : undefined}
          checkbox={{
            checked,
            indeterminate,
            onChange: () =>
              onChange(toggleLevelSection(value, sectionId)),
          }}
        />
        {sectionOptions.map((option) =>
          renderOptionRow(
            option,
            value.levels.includes(option.value),
            () =>
              onChange(toggleValue(value, 'levels', option.value)),
            true,
          ),
        )}
      </>
    );
  };

  const notStatedLevel: FacetOption = {
    value: LEVEL_NOT_STATED,
    label: LEVEL_NOT_STATED,
    count:
      facets.levels.find((option) => option.value === LEVEL_NOT_STATED)
        ?.count ?? 0,
  };

  const fieldsetClasses =
    'jb:m-[0px] jb:mt-(--jb-stack-section) jb:min-w-0 jb:border-0 jb:p-[0px]';
  const legendClasses =
    'jb:block jb:w-full jb:p-[0px] jb:pb-4 jb:pl-8 jb:pr-8 jb:text-button-label jb:font-medium jb:text-text-primary';

  const allRolesTitle = showCounts ? (
    <>
      All roles
      <span className="jb:sr-only"> {facets.total}</span>
    </>
  ) : (
    'All roles'
  );

  const Root = landmark ? 'aside' : 'div';

  return (
    <Root
      aria-label={landmark ? 'Filters' : undefined}
      data-filter-rail=""
      data-status={status}
      className={
        inSheet
          ? 'jb:flex jb:w-full jb:min-w-0 jb:flex-col jb:px-(--jb-spacing-16) jb:pb-(--jb-spacing-24) jb:pt-0'
          : 'jb:flex jb:w-full jb:min-w-0 jb:flex-col jb:pb-(--jb-spacing-48) jb:pl-(--jb-panel-inset) jb:pr-(--jb-inset-row) jb:pt-(--jb-inset-row)'
      }
    >
      <div
        data-filter-rail-head=""
        className={
          inSheet
            ? 'jb:sticky jb:top-[0px] jb:z-(--jb-z-index-sticky) jb:-mx-(--jb-spacing-16) jb:flex jb:min-h-[calc(var(--jb-control-height)+var(--jb-inset-row)*2)] jb:items-center jb:bg-surface-raised jb:px-(--jb-spacing-16) jb:py-(--jb-inset-row)'
            : 'jb:mt-(--jb-inline-pair) jb:min-h-(--jb-control-height) jb:pl-8'
        }
      >
        <Section
          level="group"
          quiet
          title="Filters"
          actions={headerActions}
          className={inSheet ? 'jb:w-full' : undefined}
        />
      </div>

      <div
        ref={firstControlRef}
        data-filter-rail-first=""
        className="jb:mt-(--jb-inline-pair)"
      >
        <RowList in="page">
          <Row
            density="compact"
            title={allRolesTitle}
            col={
              showCounts ? (
                <span aria-hidden="true">
                  <Count>{facets.total}</Count>
                </span>
              ) : undefined
            }
            selected={isAllRoles(value)}
            pressed={isAllRoles(value)}
            onClick={() => onChange(allRolesFilters())}
          />
        </RowList>
      </div>

      <div className="jb:mt-(--jb-inline-pair)">
        <RowList in="page">
          {renderOptionRow(
            {
              value: 'salary',
              label: 'Salary published',
              count: facets.salary,
            },
            value.salaryOnly,
            () => onChange(toggleSalaryOnly(value)),
          )}
        </RowList>
      </div>

      <fieldset className={fieldsetClasses}>
        <legend className={legendClasses}>Work mode</legend>
        {renderOptionList(facets.modes, value.modes, (option) =>
          onChange(toggleValue(value, 'modes', option.value)),
        )}
      </fieldset>

      <fieldset className={fieldsetClasses}>
        <legend className={legendClasses}>Role</legend>
        {renderOptionList(facets.roles, value.roles, (option) =>
          onChange(toggleValue(value, 'roles', option.value)),
        )}
      </fieldset>

      <fieldset className={fieldsetClasses}>
        <legend className={legendClasses}>Level</legend>
        <RowList in="page">
          {renderLevelSection('individual-contributor')}
          {renderLevelSection('management')}
          {renderOptionRow(
            notStatedLevel,
            value.levels.includes(LEVEL_NOT_STATED),
            () => onChange(toggleValue(value, 'levels', LEVEL_NOT_STATED)),
          )}
        </RowList>
      </fieldset>

      <fieldset className={fieldsetClasses}>
        <legend className={legendClasses}>More filters</legend>
        <div className="jb:flex jb:flex-col jb:gap-(--jb-inline-pair)">
          {renderMultiMenu(multiGroups[0])}
          {renderCountryMenu()}
          {renderMultiMenu(multiGroups[1])}
          {renderMultiMenu(multiGroups[2])}
          {renderMultiMenu(multiGroups[3])}
          {renderPostedMenu()}
          {renderMultiMenu(multiGroups[4])}
        </div>
      </fieldset>
    </Root>
  );
}

export type { FilterMenuMode, FilterStatus } from '../../../lib/filters';
