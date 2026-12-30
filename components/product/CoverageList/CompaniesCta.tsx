'use client';

import { useCallback, useEffect, useRef } from 'react';
import {
  ALERT_CARD_CTA_DEFAULTS,
  AlertCard,
} from '../AlertCard';

/** Scroll distance over which the Companies CTA compresses (J58, J70, backlog 38). */
export const COMPANIES_CTA_COMPRESS_DISTANCE = 96;

export interface CompaniesCtaProps {
  /** Opens the Suggest a company side panel. */
  onSuggest?: () => void;
  /** While the form is open the CTA buttons step down to secondary. */
  formOpen?: boolean;
  className?: string;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * The Companies "Missing a company?" CTA (AC-K16, AC-K17, J58): the AlertCard
 * cta variant with the plus icon, 14 px title, one sentence and the SM
 * button. As it scrolls under the bar its vertical inset goes from inset-card
 * 16 to bar-inset 12 and the sentence fades before it collapses; the title and
 * button keep their size (backlog 38).
 */
export function CompaniesCta({
  onSuggest,
  formOpen = false,
  className,
}: CompaniesCtaProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef(0);
  const lastWidthRef = useRef(0);

  const applyCompression = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const raw = Math.min(
      1,
      Math.max(0, (typeof window === 'undefined' ? 0 : window.scrollY) / COMPANIES_CTA_COMPRESS_DISTANCE),
    );
    const reduced = prefersReducedMotion();
    const eased = reduced ? (raw >= 1 ? 1 : 0) : 1 - Math.pow(1 - raw, 3);
    root.style.setProperty('--jb-cta-c', eased.toFixed(4));
    root.setAttribute('data-compact', raw >= 1 ? 'true' : 'false');
  }, []);

  const measure = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    root.removeAttribute('data-ready');
    // Backlog 83 (15-3): clear the compact state before measuring so the
    // sentence height is read at its natural size after a resize/rotation.
    root.removeAttribute('data-compact');
    root.style.setProperty('--jb-cta-c', '0.0000');
    const sentence = root.querySelector<HTMLElement>('[data-alert-sentence]');
    if (sentence) {
      const height = sentence.getBoundingClientRect().height;
      if (height > 0) {
        root.style.setProperty('--jb-cta-sentence-h', `${height.toFixed(2)}px`);
      }
    }
    lastWidthRef.current = root.getBoundingClientRect().width;
    root.setAttribute('data-ready', 'true');
    applyCompression();
  }, [applyCompression]);

  useEffect(() => {
    measure();
    const onScroll = () => {
      if (frameRef.current !== 0) return;
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = 0;
        applyCompression();
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    const onResize = () => measure();
    window.addEventListener('resize', onResize);
    let observer: ResizeObserver | null = null;
    const root = rootRef.current;
    if (root && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width ?? 0;
        if (Math.abs(width - lastWidthRef.current) > 0.5) {
          measure();
        }
      });
      observer.observe(root);
    }
    let cancelled = false;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) measure();
      });
    }
    return () => {
      cancelled = true;
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
      if (frameRef.current !== 0) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = 0;
      }
    };
  }, [applyCompression, measure]);

  return (
    <div
      ref={rootRef}
      data-companies-cta=""
      // Row Q4: with the bar's rest inset (12) and root pad (2), this 2 px
      // top margin keeps the outer hairline clear of the sticky bar while the
      // search-to-card gap stays stack-block 16 (12 + 2 + 2).
      className={['jb:mt-(--jb-spacing-2) jb:mb-(--jb-stack-block)', className].filter(Boolean).join(' ')}
    >
      <AlertCard
        variant="cta"
        icon={ALERT_CARD_CTA_DEFAULTS.icon}
        title={ALERT_CARD_CTA_DEFAULTS.title}
        sentence={ALERT_CARD_CTA_DEFAULTS.sentence}
        actionLabel={ALERT_CARD_CTA_DEFAULTS.actionLabel}
        primary={!formOpen}
        onAction={() => onSuggest?.()}
      />
    </div>
  );
}
