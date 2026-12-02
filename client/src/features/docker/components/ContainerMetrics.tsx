// Docker resource view: CPU and memory per running container as columns of light, plus a short
// CPU trend per container built from the samples this browser has seen.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DockerContainer } from '../api';
import { SERIES } from '@/features/servers/lib/telemetry';
import { CyberDefs, BlueprintFrame, useChartId, cellFill, reticlePath, staggered, useOnScreen, useReveal, useIdleTick } from '@/shared/ui/cyber-chart';
import { useT } from '@/shared/i18n';

const CPU_COLOR = SERIES[0].color;
const MEM_COLOR = SERIES[1].color;
const MAX_BARS = 8;
const MAX_SAMPLES = 60;

type Sample = { t: number; cpu: number; mem: number };
// shortcut: trend history lives in this browser tab only (reset on reload); persist on the server if users want longer docker history.
const history = new Map<string, Map<string, Sample[]>>();

/** Records one sample per container each time fresh stats arrive; returns the history for this server. */
export function useContainerHistory(serverId: string, containers: DockerContainer[]) {
  const [, bump] = useState(0);
  useEffect(() => {
    const running = containers.filter((c) => c.state === 'running' && c.cpu != null);
    if (!running.length) return;
    const byId = history.get(serverId) || new Map<string, Sample[]>();
    const now = Date.now();
    for (const c of running) {
      const list = byId.get(c.id) || [];
      list.push({ t: now, cpu: c.cpu || 0, mem: c.memPercent || 0 });
      if (list.length > MAX_SAMPLES) list.splice(0, list.length - MAX_SAMPLES);
      byId.set(c.id, list);
    }
    history.set(serverId, byId);
    bump((n) => n + 1);
  }, [serverId, containers]);
  return history.get(serverId) || new Map<string, Sample[]>();
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(480);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

interface Bar { id: string; name: string; value: number; detail: string }

const STEP_MS = 180; // each column starts this long after the previous one
const RISE_MS = 650;
const IDLE_MS = 2400;

/** Ranked columns, value on top, name below. Columns are drawn as stacked cells of light.
 *  Motion: columns rise one after another while their value counts up; then the largest is marked
 *  SELECTED with links to the rest, and a reticle slowly visits each column while idle. */
function BarColumns({ title, unit, color, bars, scaleMax, emptyText }: {
  title: string; unit: string; color: string; bars: Bar[]; scaleMax: number; emptyText: string;
}) {
  const cid = useChartId('dbar');
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<string | null>(null);
  const height = 170;
  const pad = { top: 18, right: 8, bottom: 30, left: 8 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const slot = innerW / Math.max(bars.length, 1);
  const barW = Math.min(44, Math.max(14, slot - 14));
  const y = (v: number) => pad.top + innerH - (Math.min(scaleMax, Math.max(0, v)) / scaleMax) * innerH;
  const fmt = (v: number) => `${v < 10 ? v.toFixed(1) : Math.round(v)}${unit}`;
  const hovered = bars.find((b) => b.id === hover);

  const onScreen = useOnScreen(ref);
  // Replay only when the set of containers changes, not on every stats refresh (values change each poll).
  const ids = bars.map((b) => b.id).join();
  const total = (bars.length - 1) * STEP_MS + RISE_MS;
  const reveal = useReveal(ids, total, onScreen);
  const elapsed = reveal * total;
  const done = reveal >= 1;
  const tick = useIdleTick(onScreen && done && !hover && bars.length > 1, IDLE_MS);
  const visit = bars.length ? tick % bars.length : 0;
  const colX = (i: number) => pad.left + slot * i + slot / 2;

  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-3">
      <div className="flex items-center gap-2 text-xs">
        <span className="w-3 h-[3px] rounded-full" style={{ background: color }} aria-hidden />
        <span className="font-medium">{title}</span>
        <span className="ml-auto font-mono text-[10px] text-[var(--muted-foreground)]">
          {hovered ? `${hovered.name} · ${hovered.detail}` : `0–${scaleMax}${unit}`}
        </span>
      </div>
      <div ref={ref} className="mt-2 relative">
        {bars.length === 0 ? (
          <div style={{ height }} className="flex items-center justify-center text-xs text-[var(--muted-foreground)]">{emptyText}</div>
        ) : (
          <svg width={width} height={height} role="img" className="block"
            aria-label={`${title}: ${bars.map((b) => `${b.name} ${fmt(b.value)}`).join(', ')}`}>
            <CyberDefs id={cid} cell={4} colors={[color]} />
            <BlueprintFrame id={cid} x={pad.left} y={pad.top} w={innerW} h={innerH} />
            {/* After the rise: links from the largest column (bars are sorted, so index 0) to the others */}
            {done && bars.length > 1 && (
              <g aria-hidden pointerEvents="none" className="tele-peak">
                {bars.slice(1).map((b, i) => (
                  <line key={b.id} x1={colX(0)} y1={y(bars[0].value)} x2={colX(i + 1)} y2={y(b.value)} stroke={color} strokeOpacity={0.22} strokeDasharray="2 3" />
                ))}
              </g>
            )}
            {bars.map((b, i) => {
              const cx = colX(i);
              const p = done ? 1 : staggered(elapsed, i, STEP_MS, RISE_MS);
              const v = b.value * p; // the value counts up as the column rises
              const top = y(v);
              const h = pad.top + innerH - top;
              const dim = hover && hover !== b.id;
              const growing = p > 0 && p < 1;
              return (
                <g key={b.id} onPointerEnter={() => setHover(b.id)} onPointerLeave={() => setHover(null)} style={{ opacity: dim ? 0.4 : 1, transition: 'opacity .15s' }}>
                  {/* hit target wider and taller than the bar */}
                  <rect x={cx - slot / 2} y={pad.top} width={slot} height={innerH + pad.bottom} fill="transparent" />
                  {p > 0 && (
                    <>
                      <rect x={cx - barW / 2} y={top} width={barW} height={Math.max(h, 1)} fill={cellFill(cid, color)} />
                      <rect x={cx - barW / 2} y={top} width={barW} height={Math.max(h, 1)} fill="none" stroke={color} strokeOpacity={0.9} strokeWidth={1} />
                      <rect x={cx - barW / 2} y={top - 1} width={barW} height={2} fill={color} />
                    </>
                  )}
                  {/* While rising, a small bracket rides the top of the column like a counter */}
                  {growing && <path d={reticlePath(10)} transform={`translate(${cx},${top})`} fill="none" stroke={color} strokeWidth={1.25} />}
                  {i === 0 && done && bars.length > 1 && (
                    <text x={cx + barW / 2 + 4} y={top + 3} fontSize={8} fill="var(--muted-foreground)" className="font-mono tele-peak">SELECTED</text>
                  )}
                  {p > 0 && <text x={cx} y={top - 5} textAnchor="middle" fontSize={10} fill="var(--foreground)" className="font-mono">{fmt(v)}</text>}
                  <text x={cx} y={height - 12} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)" className="font-mono sensitive">
                    {b.name.length > Math.floor(slot / 6.2) ? `${b.name.slice(0, Math.max(3, Math.floor(slot / 6.2) - 1))}…` : b.name}
                  </text>
                </g>
              );
            })}
            {/* Idle: a reticle glides from column to column */}
            {done && !hover && bars.length > 1 && (
              <g aria-hidden pointerEvents="none" className="tele-reticle" style={{ transform: `translate(${colX(visit)}px, ${y(bars[visit].value) + Math.min(28, (pad.top + innerH - y(bars[visit].value)) / 2)}px)` }}>
                <circle r={9} fill="none" stroke={color} strokeOpacity={0.8} strokeDasharray="3 3" />
                <circle r={1.5} fill={color} />
              </g>
            )}
          </svg>
        )}
      </div>
    </div>
  );
}

/** Tiny CPU trend for one container row. */
export function ContainerTrend({ samples }: { samples?: Sample[] }) {
  const cid = useChartId('dtr');
  if (!samples || samples.length < 2) return null;
  const w = 64, h = 18;
  const max = Math.max(5, ...samples.map((s) => s.cpu));
  const pts = samples.map((s, i) => [(i / (samples.length - 1)) * w, h - 1 - (s.cpu / max) * (h - 2)] as const);
  const d = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('');
  return (
    <svg width={w} height={h} aria-hidden className="shrink-0">
      <CyberDefs id={cid} cell={2} colors={[CPU_COLOR]} />
      <path d={`${d}L${w},${h}L0,${h}Z`} fill={cellFill(cid, CPU_COLOR)} fillOpacity={0.6} />
      <path d={d} fill="none" stroke={CPU_COLOR} strokeWidth={1.25} strokeLinejoin="round" />
    </svg>
  );
}

export default function ContainerMetrics({ containers }: { containers: DockerContainer[] }) {
  const t = useT();
  const running = useMemo(() => containers.filter((c) => c.state === 'running' && c.cpu != null), [containers]);
  const cpuBars = useMemo(() => running
    .map((c) => ({ id: c.id, name: c.name, value: c.cpu || 0, detail: `${(c.cpu || 0).toFixed(1)}% CPU` }))
    .sort((a, b) => b.value - a.value).slice(0, MAX_BARS), [running]);
  const memBars = useMemo(() => running
    .map((c) => ({ id: c.id, name: c.name, value: c.memPercent || 0, detail: c.memUsage || `${c.memPercent || 0}%` }))
    .sort((a, b) => b.value - a.value).slice(0, MAX_BARS), [running]);

  // Docker reports CPU per core, so a busy container can exceed 100%. Scale to the busiest one, at least 10%.
  const cpuMax = Math.max(10, Math.ceil(Math.max(0, ...cpuBars.map((b) => b.value)) / 10) * 10);
  const memMax = Math.max(10, Math.ceil(Math.max(0, ...memBars.map((b) => b.value)) / 10) * 10);

  if (!running.length) return null;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
      <BarColumns title={t('docker.metricsCpu')} unit="%" color={CPU_COLOR} bars={cpuBars} scaleMax={cpuMax} emptyText={t('docker.metricsEmpty')} />
      <BarColumns title={t('docker.metricsMem')} unit="%" color={MEM_COLOR} bars={memBars} scaleMax={memMax} emptyText={t('docker.metricsEmpty')} />
    </div>
  );
}
