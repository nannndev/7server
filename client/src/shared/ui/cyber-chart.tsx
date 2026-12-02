// Shared pieces for the "blueprint" chart look (fine grid, marks drawn as cells of light, corner
// brackets) and its motion: a read-head reveal when a chart appears, and slow idle motion afterwards.
// All motion pauses when the tab is hidden or the chart is off screen, and is off with reduced motion.
import React, { useEffect, useId, useState } from 'react';

/** SVG ids must be plain: React's useId() contains characters url(#...) can't reference. */
export function useChartId(prefix: string) {
  return `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

const colorKey = (c: string) => c.replace(/[^a-zA-Z0-9]/g, '');
/** Cells of light as a plain pattern fill. Use this for anything that animates: a mask or filter per
 *  element is re-rasterized every frame, which is what made the bar charts stutter. */
export const cellFill = (id: string, color: string) => `url(#${id}-cf-${colorKey(color)})`;

/** Put once inside an <svg>; `cell` is the size of one light cell in px. `colors` adds a cellFill pattern per color. */
export function CyberDefs({ id, cell = 3, grid = 8, colors = [] }: { id: string; cell?: number; grid?: number; colors?: readonly string[] }) {
  return (
    <defs>
      {colors.map((c) => (
        <pattern key={c} id={`${id}-cf-${colorKey(c)}`} width={cell + 1} height={cell} patternUnits="userSpaceOnUse">
          <rect width={cell} height={cell - 1} fill={c} fillOpacity={0.8} />
        </pattern>
      ))}
      <pattern id={`${id}-grid`} width={grid} height={grid} patternUnits="userSpaceOnUse">
        <path d={`M${grid} 0H0V${grid}`} fill="none" stroke="var(--muted-foreground)" strokeOpacity={0.14} strokeWidth={0.5} />
      </pattern>
    </defs>
  );
}

/** Grid fill plus small corner brackets: the plot reads as a drawn frame, not a box. */
export function BlueprintFrame({ id, x, y, w, h }: { id: string; x: number; y: number; w: number; h: number }) {
  const b = 6;
  const corner = (cx: number, cy: number, dx: number, dy: number) => `M${cx + dx * b},${cy}H${cx}V${cy + dy * b}`;
  return (
    <g aria-hidden>
      <rect x={x} y={y} width={w} height={h} fill={`url(#${id}-grid)`} />
      <path
        d={[corner(x, y, 1, 1), corner(x + w, y, -1, 1), corner(x, y + h, 1, -1), corner(x + w, y + h, -1, -1)].join('')}
        fill="none"
        stroke="var(--muted-foreground)"
        strokeOpacity={0.6}
        strokeWidth={1}
      />
    </g>
  );
}

/** Corner-bracket target, `size` px across, centred on 0,0. */
export const reticlePath = (size = 14) => {
  const h = size / 2, a = size * 0.3;
  return `M${-h},${-h + a}V${-h}H${-h + a}M${h - a},${-h}H${h}V${-h + a}M${h},${h - a}V${h}H${h - a}M${-h + a},${h}H${-h}V${h - a}`;
};

// ---------------- motion ----------------

export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Progress (0..1, eased out) of item `i` in a sequence where each starts `stepMs` after the previous. */
export const staggered = (elapsedMs: number, i: number, stepMs: number, durMs: number) => easeOut(clamp01((elapsedMs - i * stepMs) / durMs));

export function usePrefersReducedMotion() {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const on = () => setReduced(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return reduced;
}

/** True while the element is at least partly on screen and the browser tab is visible. */
export function useOnScreen(ref: React.RefObject<Element | null>) {
  const [inView, setInView] = useState(false);
  const [tabVisible, setTabVisible] = useState(() => typeof document === 'undefined' || document.visibilityState === 'visible');
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  useEffect(() => {
    const on = () => setTabVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return inView && tabVisible;
}

/**
 * Plays 0 → 1 over `ms` the first time `start` is true, and again whenever `replayKey` changes after that.
 * Before the chart has been on screen it stays at 0, so the reveal isn't spent while scrolled away.
 */
export function useReveal(replayKey: string, ms: number, start: boolean) {
  const reduced = usePrefersReducedMotion();
  const [seen, setSeen] = useState(false);
  const [p, setP] = useState(0);
  useEffect(() => { if (start) setSeen(true); }, [start]);
  useEffect(() => {
    if (!seen) return;
    if (reduced) { setP(1); return; }
    let raf = 0;
    const t0 = performance.now();
    setP(0);
    const step = (now: number) => {
      const v = Math.min(1, (now - t0) / ms);
      setP(v);
      if (v < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [replayKey, ms, seen, reduced]);
  return reduced && seen ? 1 : p;
}

/** Counts up every `ms` while `active`; drives slow idle motion. Never ticks with reduced motion. */
export function useIdleTick(active: boolean, ms: number) {
  const reduced = usePrefersReducedMotion();
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!active || reduced) return;
    const id = setInterval(() => setN((v) => v + 1), ms);
    return () => clearInterval(id);
  }, [active, ms, reduced]);
  return n;
}
