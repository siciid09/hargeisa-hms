'use client';

// When a record is opened into a panel that may sit below the list (narrow screens, long
// lists), bring it into view: scroll only if it is off-screen, flash a highlight, and move
// keyboard focus to its heading so screen readers announce it. (Owner feedback 2026-11-18:
// opening a patient on Nursing "looked like nothing happened".)
import { useEffect, useRef } from 'react';

export function revealPanel(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  const inView = rect.top >= 0 && rect.top < window.innerHeight * 0.6;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!inView) el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  el.classList.remove('reveal-highlight');
  void el.offsetWidth; // restart the animation when another record is opened
  el.classList.add('reveal-highlight');
  const heading = el.querySelector<HTMLElement>('[data-reveal-focus], h1, h2, h3');
  if (heading) {
    if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
    heading.focus({ preventScroll: true });
  }
  const timer = window.setTimeout(() => el.classList.remove('reveal-highlight'), 1600);
  return () => window.clearTimeout(timer);
}

export function useRevealOnOpen<T extends HTMLElement = HTMLElement>(openKey: string | number | null | undefined) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!openKey || !el) return;
    return revealPanel(el);
  }, [openKey]);
  return ref;
}

/** Invisible marker placed as the first child of a detail panel: reveals that panel whenever
 *  `openKey` changes to a new record (scroll if off-screen, highlight, focus its heading). */
export function RevealMarker({ openKey }: { openKey: string | number | null | undefined }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const panel = ref.current?.parentElement;
    if (!openKey || !panel) return;
    return revealPanel(panel);
  }, [openKey]);
  return <span ref={ref} hidden aria-hidden="true" data-reveal-marker="" />;
}
