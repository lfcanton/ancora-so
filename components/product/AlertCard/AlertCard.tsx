'use client';

import { useEffect, useRef, type Ref } from 'react';
import type { AskContext } from '../../../lib/ask';
import { searchKey } from '../../../lib/ask';
import {
  MULTI_FILTER_KEYS,
  type FilterState,
  type PostedRange,
  type Region,
} from '../../../lib/filters';
import { Button } from '../../primitives/Button';
import { Icon, type IconName } from '../../primitives/Icon/Icon';
import { Surface, type SurfaceProps } from '../../primitives/Surface';
import { FOCUS_VISIBLE_RING } from '../../primitives/focusRing';

export type AlertCardStatus = 'idle' | 'sending' | 'error';

export const ALERT_CARD_CTA_DEFAULTS = {
  icon: 'plus',
  title: 'Missing a company?',
  sentence:
    'Tell us where it posts its jobs. We check it, and if it hires designers, its roles appear here.',
  actionLabel: 'Suggest a company',
} as const;

interface AlertCardSharedProps {
  /** Primary by default; step down to secondary when another primary is on screen. */
  primary?: boolean;
  className?: string;
}

export interface AlertCardRolesProps extends AlertCardSharedProps {
  variant?: 'roles';
  filters: FilterState;
  query: string;
  context: AskContext;
  /** Called once per press with the canonical search key. */
  onNotify: (key: string) => void;
  /** Canonical key of the search already noted; only that exact search shows thanks. */
  doneKey?: string | null;
  /** Optional ref to the card root element (for example an IntersectionObserver). */
  cardRef?: Ref<HTMLDivElement>;
  /**
   * Done line variant (W6). `'counted'` says "We counted your interest." only
   * when the page actually dispatched the alert beacon; otherwise (the default)
   * it keeps the R1 line "Alerts are coming soon. We haven't saved anything."
   * Principle 1: never claim a count that was not sent.
   */
  doneVariant?: 'counted' | 'soon';
  status?: AlertCardStatus;
  /**
   * Region the page opened with from location. Choosing the same region is not
   * a choice, so the card stays hidden for it; defaults to `'all'`.
   */
  baselineRegion?: Region;
}

export interface AlertCardCtaProps extends AlertCardSharedProps {
  variant: 'cta';
  actionLabel?: string;
  onAction: () => void;
  icon?: IconName;
  title?: string;
  sentence?: string;
}

export type AlertCardProps = AlertCardRolesProps | AlertCardCtaProps;

const MODE_LABELS: Readonly<Record<string, string>> = {
  onsite: 'On-site',
  hybrid: 'Hybrid',
  remote: 'Remote',
};

const POSTED_LABELS: Readonly<Record<PostedRange, string>> = {
  '24h': '24 h',
  '3d': '3 d',
  '7d': '7 d',
  '30d': '30 d',
  any: 'Any',
};

/**
 * The search in words, with every label taken from AskContext (backlog 58):
 * role labels come from context.roles and country names from context.countries,
 * instead of the hard-coded role copy and Intl.DisplayNames used in lib/ask.
 * The wording and order match searchPhrase (AC-K17).
 */
function searchPhraseWithContext(
  state: FilterState,
  q: string,
  context: AskContext,
): string {
  const levels = state.levels;
  const roles = state.roles.map((role) => context.roles[role] ?? role);
  const modes = state.modes
    .filter((mode) => state.remoteFrom.length === 0 || mode !== 'remote')
    .map((mode) => MODE_LABELS[mode] ?? '')
    .filter((mode) => mode.length > 0);
  const countryLabels = new Map(
    context.countries.map((country) => [country.code, country.name]),
  );
  const countries = state.countries.length
    ? state.countries
        .map((code) => countryLabels.get(code) || code)
        .join(' or ')
    : '';

  const bits: string[] = [];
  if (levels.length > 0) {
    bits.push(
      levels.length > 2 ? `${levels.length} levels` : levels.join(' or '),
    );
  }
  bits.push(
    roles.length > 0
      ? roles.length > 2
        ? `${roles.length} kinds of design`
        : roles
            .join(' or ')
            .toLowerCase()
            .replace(/\bux\b/g, 'UX')
            .replace(/\bui\b/g, 'UI')
      : 'design',
  );

  let phrase = `${bits.join(' ')} roles`;
  if (modes.length > 0) {
    phrase += `, ${modes.join(' or ').toLowerCase()}`;
  }
  if (state.remoteFrom.length > 0) {
    phrase += `, remote from ${state.remoteFrom.join(' or ')}`;
  }
  if (countries) {
    phrase += ` in ${countries}`;
  } else if (state.remoteFrom.length === 0 && state.region !== 'all') {
    phrase += ` in ${state.region}`;
  }
  if (state.cities.length > 0) {
    phrase += ` (${state.cities.join(', ')})`;
  }
  if (state.industries.length > 0) {
    phrase += `, ${state.industries.join(' or ')} companies`;
  }
  if (state.types.length > 0) {
    phrase += `, ${state.types.join(' or ').toLowerCase()}`;
  }
  if (state.salaryOnly) {
    phrase += ', with a published salary';
  }
  if (state.posted !== 'any') {
    phrase += `, posted in the last ${POSTED_LABELS[state.posted]}`;
  }
  if (state.sources.length > 0) {
    phrase += `, from ${state.sources.join(' or ')}`;
  }
  const query = q.trim();
  if (query) {
    phrase += `, matching “${query}”`;
  }
  return phrase.charAt(0).toUpperCase() + phrase.slice(1);
}

function hasChosenSearch(
  filters: FilterState,
  query: string,
  baselineRegion: Region = 'all',
): boolean {
  return (
    MULTI_FILTER_KEYS.some((key) => filters[key].length > 0) ||
    filters.posted !== 'any' ||
    filters.salaryOnly ||
    query.trim().length > 0 ||
    (filters.region !== 'all' && filters.region !== baselineRegion)
  );
}

// On phones the visual control stays 28 px while the touch hit area grows to
// 44 px (AC-K28 §1 rule 2) and the button takes its own full-width row as in
// the prototype's .alert card.
const ACTION_CLASSES = [
  'jb:max-[760px]:w-full',
  'jb:max-[760px]:after:absolute jb:max-[760px]:after:block jb:max-[760px]:after:content-[""]',
  'jb:max-[760px]:after:left-[0px] jb:max-[760px]:after:right-[0px] jb:max-[760px]:after:-top-8 jb:max-[760px]:after:-bottom-8',
].join(' ');

const CARD_CLASSES = [
  'jb:flex jb:min-w-[0px] jb:items-center jb:gap-12',
  'jb:p-(--jb-inset-card) jb:text-button-label jb:text-text-secondary',
  'jb:max-[760px]:flex-wrap',
].join(' ');

const TEXT_BLOCK_CLASSES =
  'jb:flex jb:min-w-[0px] jb:flex-1 jb:flex-col jb:gap-2';

const TITLE_CLASSES = 'jb:m-[0px] jb:text-ui jb:font-medium jb:text-text-primary';

const SENTENCE_CLASSES = 'jb:m-[0px] jb:break-words';

const ICON_CLASSES =
  'jb:flex jb:shrink-0 jb:items-center jb:self-center jb:text-text-primary';

const THANKS_CLASSES = [
  'jb:relative jb:flex jb:min-w-[0px] jb:flex-1 jb:items-center jb:gap-12',
  'jb:rounded-card',
  FOCUS_VISIBLE_RING,
].join(' ');

function CtaCard(props: AlertCardCtaProps) {
  const primary = props.primary ?? true;
  const icon = props.icon ?? ALERT_CARD_CTA_DEFAULTS.icon;
  const title = props.title ?? ALERT_CARD_CTA_DEFAULTS.title;
  const sentence = props.sentence ?? ALERT_CARD_CTA_DEFAULTS.sentence;
  const actionLabel = props.actionLabel ?? ALERT_CARD_CTA_DEFAULTS.actionLabel;

  return (
    <Surface
      tone="raised"
      data-alert-card="cta"
      className={[CARD_CLASSES, props.className].filter(Boolean).join(' ')}
    >
      <span aria-hidden="true" data-alert-icon="" className={ICON_CLASSES}>
        <Icon name={icon} size={16} />
      </span>
      <div data-alert-text="" className={TEXT_BLOCK_CLASSES}>
        <p data-alert-title="" className={TITLE_CLASSES}>
          {title}
        </p>
        <p data-alert-sentence="" className={SENTENCE_CLASSES}>
          {sentence}
        </p>
      </div>
      <Button
        variant={primary ? 'primary' : 'secondary'}
        icon={icon}
        onClick={props.onAction}
        data-alert-action={primary ? 'primary' : 'secondary'}
        className={ACTION_CLASSES}
      >
        {actionLabel}
      </Button>
    </Surface>
  );
}

function RolesCard(props: AlertCardRolesProps) {
  const {
    filters,
    query,
    context,
    onNotify,
    doneKey = null,
    doneVariant = 'soon',
    status = 'idle',
    primary = true,
    baselineRegion = 'all',
    className,
    cardRef,
  } = props;
  const key = searchKey(filters, query);
  const isDone = doneKey !== null && doneKey === key;
  const chosen = hasChosenSearch(filters, query, baselineRegion);
  const thanksRef = useRef<HTMLDivElement>(null);
  const pressedRef = useRef(false);

  useEffect(() => {
    if (isDone && pressedRef.current) {
      pressedRef.current = false;
      thanksRef.current?.focus();
    } else if (!isDone) {
      pressedRef.current = false;
    }
  }, [isDone]);

  if (!chosen) return null;

  const phrase = searchPhraseWithContext(filters, query, context);

  return (
    <Surface
      tone="raised"
      {...(cardRef ? ({ ref: cardRef } as unknown as SurfaceProps) : {})}
      data-alert-card="roles"
      data-alert-state={isDone ? 'done' : 'fresh'}
      data-alert-status={isDone ? 'done' : status}
      className={[CARD_CLASSES, className].filter(Boolean).join(' ')}
    >
      <div
        ref={thanksRef}
        role="status"
        tabIndex={-1}
        data-alert-thanks=""
        className={isDone ? THANKS_CLASSES : 'jb:sr-only'}
      >
        {isDone ? (
          <>
            <span aria-hidden="true" data-alert-icon="" className={ICON_CLASSES}>
              <Icon name="bell" size={16} />
            </span>
            <p data-alert-thanks-text="" className={SENTENCE_CLASSES}>
              {doneVariant === 'counted'
                ? 'We counted your interest.'
                : "Alerts are coming soon. We haven't saved anything."}
            </p>
          </>
        ) : null}
      </div>

      {!isDone ? (
        <>
          <span aria-hidden="true" data-alert-icon="" className={ICON_CLASSES}>
            <Icon name="bell" size={16} />
          </span>
          <div data-alert-text="" className={TEXT_BLOCK_CLASSES}>
            <p data-alert-title="" className={TITLE_CLASSES}>
              Get new roles like these by email
            </p>
            <p data-alert-sentence="" className={SENTENCE_CLASSES}>
              {phrase}. Only new matches, each rechecked at the source before
              it&apos;s sent.{' '}
              <em className="jb:not-italic jb:text-text-tertiary">
                Coming soon.
              </em>
            </p>
          </div>
          <Button
            variant={primary ? 'primary' : 'secondary'}
            loading={status === 'sending'}
            onClick={() => {
              pressedRef.current = true;
              onNotify(key);
            }}
            data-alert-action={primary ? 'primary' : 'secondary'}
            className={ACTION_CLASSES}
          >
            Email me these roles
          </Button>
        </>
      ) : null}
    </Surface>
  );
}

export function AlertCard(props: AlertCardProps) {
  if (props.variant === 'cta') return <CtaCard {...props} />;
  return <RolesCard {...props} />;
}
