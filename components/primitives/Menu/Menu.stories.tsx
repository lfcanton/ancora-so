import { useEffect, useState } from 'react';
import preview from '../../../.storybook/preview';
import { Button } from '../Button';
import { Field } from '../Field';
import { Menu, type MenuItem } from './Menu';

const meta = preview.meta({
  title: 'Primitives/Menu',
  component: Menu,
});

const COUNTRIES: MenuItem[] = [
  { value: 'de', label: 'Germany', count: 8 },
  { value: 'fr', label: 'France', count: 6 },
  { value: 'es', label: 'Spain', count: 5 },
  { value: 'nl', label: 'Netherlands', count: 4 },
  { value: 'pt', label: 'Portugal', count: 3 },
  { value: 'it', label: 'Italy', count: 3 },
  { value: 'gb', label: 'United Kingdom', count: 7 },
  { value: 'ie', label: 'Ireland', count: 2 },
  { value: 'se', label: 'Sweden', count: 2 },
  { value: 'dk', label: 'Denmark', count: 2 },
  { value: 'no', label: 'Norway', count: 1 },
  { value: 'fi', label: 'Finland', count: 1 },
  { value: 'pl', label: 'Poland', count: 2 },
  { value: 'cz', label: 'Czechia', count: 1 },
  { value: 'at', label: 'Austria', count: 1 },
  { value: 'ch', label: 'Switzerland', count: 2 },
  { value: 'be', label: 'Belgium', count: 2 },
  { value: 'lu', label: 'Luxembourg', count: 1 },
  { value: 'gr', label: 'Greece', count: 1 },
  { value: 'ro', label: 'Romania', count: 1 },
  { value: 'bg', label: 'Bulgaria', count: 1 },
  { value: 'ee', label: 'Estonia', count: 1 },
  { value: 'lv', label: 'Latvia', count: 1 },
  { value: 'lt', label: 'Lithuania', count: 1 },
  { value: 'si', label: 'Slovenia', count: 1 },
  { value: 'hr', label: 'Croatia', count: 1 },
  { value: 'sk', label: 'Slovakia', count: 1 },
  { value: 'hu', label: 'Hungary', count: 1 },
  { value: 'ca', label: 'Canada', count: 2 },
  { value: 'us', label: 'United States', count: 3 },
];

const INDUSTRIES: MenuItem[] = [
  { value: 'fintech', label: 'Fintech', count: 2 },
  { value: 'health', label: 'Health', count: 2 },
  { value: 'design-tools', label: 'Design tools', count: 1 },
  { value: 'travel', label: 'Travel', count: 1 },
];

const WORK_MODES: MenuItem[] = [
  { value: 'remote', label: 'Remote', count: 12 },
  { value: 'hybrid', label: 'Hybrid', count: 8 },
  { value: 'onsite', label: 'On-site', count: 5 },
];

const LONG_LABELS: MenuItem[] = [
  {
    value: 'senior',
    label:
      'Senior product designer, growth and monetisation platforms, remote across Europe',
    count: 12,
  },
  { value: 'remote', label: 'Remote', count: 8 },
  { value: 'hybrid', label: 'Hybrid', count: 5 },
];

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24';
const TRIGGER_WIDTH = 'jb:w-[calc(var(--jb-col-xl)+var(--jb-col-lg))]';

function WithSearchDemo() {
  const [selected, setSelected] = useState('');
  const countryLabel = selected
    ? COUNTRIES.find((item) => item.value === selected)?.label
    : undefined;
  return (
    <div className={SHELL}>
      <section className={`${PANEL} jb:max-w-[calc(var(--jb-measure-reading))]`}>
        <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Menu · search</h2>
        <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
          A floating surface (radius 12) with an optional sm search Field at the top and
          30 countries in a scrolling list. Arrow keys move between items; Esc, a click
          outside or Tab out closes it and returns focus to the trigger.
        </p>
        <div className={TRIGGER_WIDTH}>
          <Menu
            label="Country"
            searchable
            searchPlaceholder="Search country…"
            selection="single"
            value={selected}
            onChange={setSelected}
            items={COUNTRIES}
            trigger={
              <Field
                as="select"
                label="Country"
                placeholder="Any country"
                value={countryLabel}
              />
            }
          />
        </div>
        <p className="jb:mt-16 jb:text-ui jb:text-text-secondary">
          Selected: {countryLabel ?? 'Any country'}
        </p>
      </section>
    </div>
  );
}

export const WithSearch = meta.story({
  render: () => <WithSearchDemo />,
});

function MultiSelectDemo() {
  const [selected, setSelected] = useState<string[]>([]);
  return (
    <div className={SHELL}>
      <section className={`${PANEL} jb:max-w-[calc(var(--jb-measure-reading))]`}>
        <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Menu · multi-select</h2>
        <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
          Multi-select options use the compact Row with one checkbox whose label is the
          whole row, leading box and a trailing Count. The menu stays open while picking,
          and after any toggle focus stays on the same item.
        </p>
        <div className={TRIGGER_WIDTH}>
          <Menu
            label="Work mode"
            selection="multiple"
            value={selected}
            onChange={setSelected}
            items={WORK_MODES}
            trigger={
              <Field
                as="select"
                label="Work mode"
                placeholder="Any"
                value={selected.length > 0 ? `${selected.length} selected` : undefined}
              />
            }
          />
        </div>
        <p className="jb:mt-16 jb:text-ui jb:text-text-secondary">
          Selected: {selected.length > 0 ? selected.join(', ') : 'Any'}
        </p>
      </section>
    </div>
  );
}

export const MultiSelect = meta.story({
  render: () => <MultiSelectDemo />,
});

function LongLabelsDemo() {
  const [selected, setSelected] = useState<string[]>([]);
  return (
    <div className={SHELL}>
      <section className={`${PANEL} jb:max-w-[calc(var(--jb-measure-reading))]`}>
        <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Menu · long labels</h2>
        <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
          Multi-select options whose label wraps grow the row in the flow; the whole row
          stays one label and one hit area.
        </p>
        <div className={TRIGGER_WIDTH}>
          <Menu
            label="Work mode"
            selection="multiple"
            value={selected}
            onChange={setSelected}
            items={LONG_LABELS}
            className="jb:w-[calc(264*1px)]"
            trigger={
              <Field
                as="select"
                label="Work mode"
                placeholder="Any"
                value={selected.length > 0 ? `${selected.length} selected` : undefined}
              />
            }
          />
        </div>
        <p className="jb:mt-16 jb:text-ui jb:text-text-secondary">
          Selected: {selected.length > 0 ? selected.join(', ') : 'Any'}
        </p>
      </section>
    </div>
  );
}

export const LongLabels = meta.story({
  render: () => <LongLabelsDemo />,
});

function MoreFiltersDemo() {
  const [country, setCountry] = useState('');
  const [industry, setIndustry] = useState('');
  const [modes, setModes] = useState<string[]>([]);
  const countryLabel = country
    ? COUNTRIES.find((item) => item.value === country)?.label
    : undefined;
  const industryLabel = industry
    ? INDUSTRIES.find((item) => item.value === industry)?.label
    : undefined;

  return (
    <div className={SHELL}>
      <section className={`${PANEL} jb:max-w-[calc(var(--jb-measure-reading))]`}>
        <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">
          Menu · More filters
        </h2>
        <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
          Three Field select triggers stacked, each opening its own Menu. The open or set
          trigger takes the raised plus hairline look.
        </p>
        <div className={`${TRIGGER_WIDTH} jb:flex jb:flex-col jb:gap-8`}>
          <Menu
            label="Country"
            searchable
            searchPlaceholder="Search country…"
            selection="single"
            value={country}
            onChange={setCountry}
            items={COUNTRIES}
            trigger={
              <Field
                as="select"
                size="sm"
                label="Country"
                placeholder="Any"
                value={countryLabel}
              />
            }
          />
          <Menu
            label="Industry"
            selection="single"
            value={industry}
            onChange={setIndustry}
            items={INDUSTRIES}
            trigger={
              <Field
                as="select"
                size="sm"
                label="Industry"
                placeholder="Any"
                value={industryLabel}
              />
            }
          />
          <Menu
            label="Work mode"
            selection="multiple"
            value={modes}
            onChange={setModes}
            items={WORK_MODES}
            trigger={
              <Field
                as="select"
                size="sm"
                label="Work mode"
                placeholder="Any"
                value={modes.length > 0 ? `${modes.length} selected` : undefined}
              />
            }
          />
        </div>
      </section>
    </div>
  );
}

export const MoreFilters = meta.story({
  render: () => <MoreFiltersDemo />,
});

function InlineInDialogDemo() {
  const [dialogOpen, setDialogOpen] = useState(true);
  const [country, setCountry] = useState('');
  const [modes, setModes] = useState<string[]>([]);
  const countryLabel = country
    ? COUNTRIES.find((item) => item.value === country)?.label
    : undefined;

  useEffect(() => {
    if (!dialogOpen) document.getElementById('open-filters-button')?.focus();
  }, [dialogOpen]);

  if (!dialogOpen) {
    return (
      <div className={SHELL}>
        <div className={`${PANEL} jb:flex jb:max-w-[calc(var(--jb-measure-reading))] jb:flex-col jb:items-start jb:gap-12`}>
          <h2 className="jb:text-page-title jb:font-medium">Filters closed</h2>
          <p className="jb:text-ui jb:text-text-secondary">
            Escape with no menu open bubbled to the dialog and closed it.
          </p>
          <Button
            id="open-filters-button"
            variant="secondary"
            onClick={() => setDialogOpen(true)}
          >
            Open filters
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={SHELL}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="inline-menu-dialog-title"
        data-menu-dialog=""
        className={`${PANEL} jb:flex jb:max-w-[calc(var(--jb-measure-reading))] jb:flex-col`}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            setDialogOpen(false);
          }
        }}
      >
        <h2
          id="inline-menu-dialog-title"
          className="jb:mb-8 jb:text-page-title jb:font-medium"
        >
          Filters
        </h2>
        <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
          Inline Menus render in place inside the dialog, in the flow and without a
          portal, so a dialog focus trap contains their options. Escape closes the
          innermost open control only.
        </p>
        <div className={`${TRIGGER_WIDTH} jb:flex jb:flex-col jb:gap-8`}>
          <Menu
            inline
            label="Country"
            searchable
            searchPlaceholder="Search country…"
            selection="single"
            value={country}
            onChange={setCountry}
            items={COUNTRIES}
            trigger={
              <Field
                as="select"
                size="sm"
                label="Country"
                placeholder="Any"
                value={countryLabel}
              />
            }
          />
          <Menu
            inline
            label="Work mode"
            selection="multiple"
            value={modes}
            onChange={setModes}
            items={WORK_MODES}
            trigger={
              <Field
                as="select"
                size="sm"
                label="Work mode"
                placeholder="Any"
                value={modes.length > 0 ? `${modes.length} selected` : undefined}
              />
            }
          />
        </div>
        <div className="jb:mt-16 jb:flex jb:justify-end">
          <Button variant="primary" onClick={() => setDialogOpen(false)}>
            Apply filters
          </Button>
        </div>
      </section>
    </div>
  );
}

export const InlineInDialog = meta.story({
  render: () => <InlineInDialogDemo />,
});
