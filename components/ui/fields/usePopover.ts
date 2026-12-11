import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface PopoverOptions {
  /** panel width in px, or 'anchor' to match the trigger width */
  width: number | 'anchor';
  /** rough panel height, used to decide whether to open upwards */
  estimatedHeight: number;
}

/**
 * Shared open/close + anchored positioning for the field library.
 * The panel is rendered through a portal (see FloatingPanel) with position: fixed,
 * so it is never clipped by overflow:hidden containers such as modals and cards.
 */
export function usePopover({ width, estimatedHeight }: PopoverOptions) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [style, setStyle] = useState<React.CSSProperties>({});

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const el = anchorRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const w = width === 'anchor' ? Math.min(Math.max(r.width, 160), window.innerWidth - 16) : width;
      const rtl = getComputedStyle(el).direction === 'rtl';
      const spaceBelow = window.innerHeight - r.bottom;
      const up = spaceBelow < estimatedHeight && r.top > spaceBelow;
      const rawLeft = rtl ? r.right - w : r.left;
      const left = Math.max(8, Math.min(rawLeft, window.innerWidth - w - 8));
      const pos: React.CSSProperties = { position: 'fixed', left, width: w, zIndex: 9999 };
      if (up) pos.bottom = window.innerHeight - r.top + 4;
      else pos.top = r.bottom + 4;
      setStyle(pos);
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, width, estimatedHeight]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (anchorRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  return { open, setOpen, anchorRef, panelRef, style };
}
