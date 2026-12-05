'use client';

// Calendars, dropdown lists and menus float above the page (position: fixed), placed next to their box.
// Inside a popup with its own scroll they were cut off by the popup edge (hand test note 89). The panel
// opens below the box, or above it when there is no room below; it closes when the page scrolls or resizes.
import { useEffect, useState, type CSSProperties, type RefObject } from 'react';

export function useFloating(anchor: RefObject<HTMLElement | null>, open: boolean, onClose: () => void, panelHeight = 340, align: 'left' | 'right' = 'left', matchWidth = false): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ position: 'fixed', visibility: 'hidden' });
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (!rect) return;
      const below = window.innerHeight - rect.bottom;
      const up = below < panelHeight + 12 && rect.top > below;
      const horizontal = align === 'right' ? { right: Math.max(8, window.innerWidth - rect.right) } : { left: Math.max(8, Math.min(rect.left, window.innerWidth - 288)) };
      setStyle({ position: 'fixed', zIndex: 1000, ...horizontal, ...(up ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }), maxHeight: Math.max(160, (up ? rect.top : below) - 18), minWidth: align === 'left' ? Math.min(rect.width, 560) : undefined, ...(matchWidth ? { width: rect.width } : {}) });
    };
    place();
    // Scrolling the page or the popup moves the box: close instead of leaving the panel behind.
    const moved = (event: Event) => { const t = event.target as Node | null; if (t && (t as HTMLElement).closest?.('[data-floating-panel]')) return; onClose(); };
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', onClose);
    return () => { window.removeEventListener('scroll', moved, true); window.removeEventListener('resize', onClose); };
  }, [align, anchor, matchWidth, onClose, open, panelHeight]);
  return style;
}
