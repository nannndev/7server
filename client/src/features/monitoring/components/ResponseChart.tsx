// Response time of one monitor: a line over time, with a red mark under every slot that had failed checks.
import React, { useEffect, useRef, useState } from 'react';
import { fetchUptimeHistory, type UptimeSlot } from '@/features/monitoring/api';
import { SERIES, medianStep, nearestIdx } from '@/features/servers/lib/telemetry';
import { BlueprintFrame, CyberDefs, cellFill, useChartId } from '@/shared/ui/cyber-chart';
import { useT } from '@/shared/i18n';

const COLOR = SERIES[0].color;
const PAD = { top: 10, right: 8, bottom: 30, left: 52 };
const HEIGHT = 160;
const HOURS = { '24h': 24, '7d': 168 } as const;

/** The line stops where checks are missing or all failed. */
function lines(slots: UptimeSlot[]): UptimeSlot[][] {
  const maxGap = medianStep(slots) * 3;
  const out: UptimeSlot[][] = [];
  let last: UptimeSlot | null = null;
  for (const s of slots) {
    if (s.ms !== null) {
      if (last && last.ms !== null && s.t - last.t <= maxGap) out[out.length - 1].push(s);
      else out.push([s]);
    }
    last = s;
  }
  return out;
}

/** The next "round" number: 1, 2 or 5 times a power of ten. */
function niceMax(v: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(v, 10)));
  return [1, 2, 5, 10].map((m) => m * p).find((n) => n >= v)!;
}

export default function ResponseChart({ target, checkedAt }: { target: string; checkedAt: number }) {
  const t = useT();
  const cid = useChartId('resp');
  const [range, setRange] = useState<keyof typeof HOURS>('24h');
  const [slots, setSlots] = useState<UptimeSlot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(600);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, e.contentRect.width)));
    ro.observe(boxRef.current!);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let current = true;
    setHover(null);
    fetchUptimeHistory(target, HOURS[range]).then(
      (d) => { if (current) { setSlots(d); setError(null); } },
      (e) => { if (current) setError(e.message); }
    );
    return () => { current = false; };
  }, [target, range, checkedAt]);

  const data = slots || [];
  const timed = data.filter((s) => s.ms !== null);
  const checks = timed.reduce((n, s) => n + s.checks - s.down, 0);
  const avg = checks ? Math.round(timed.reduce((n, s) => n + s.ms! * (s.checks - s.down), 0) / checks) : null;
  const failed = data.reduce((n, s) => n + s.down, 0);

  const innerW = width - PAD.left - PAD.right, innerH = HEIGHT - PAD.top - PAD.bottom;
  const end = data.length ? data[data.length - 1].t : 0;
  const start = data.length ? Math.min(data[0].t, end - 3600_000) : 0;
  const max = niceMax(Math.max(0, ...timed.map((s) => s.ms!)));
  const x = (tt: number) => PAD.left + ((tt - start) / (end - start || 1)) * innerW;
  const y = (ms: number) => PAD.top + innerH - (ms / max) * innerH;
  const time = (tt: number) => new Date(tt).toLocaleString([], range === '24h' ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const path = (seg: UptimeSlot[]) => seg.map((s, i) => `${i ? 'L' : 'M'}${x(s.t).toFixed(1)},${y(s.ms!).toFixed(1)}`).join('');
  const segs = lines(data);
  const h = hover === null ? null : data[hover];

  const onKey = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!step || !data.length) return;
    e.preventDefault();
    setHover((i) => Math.min(data.length - 1, Math.max(0, (i ?? data.length) + step)));
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
        <span className="font-semibold">{t('mon.responseTime')}</span>
        <div role="group" aria-label={t('telemetry.range')} className="inline-flex rounded-md border border-[var(--border)] p-0.5">
          {(Object.keys(HOURS) as (keyof typeof HOURS)[]).map((r) => (
            <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}
              className={`px-2.5 py-0.5 rounded font-mono ${range === r ? 'bg-[var(--muted)] font-semibold' : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'}`}>
              {r}
            </button>
          ))}
        </div>
        <span className="ml-auto font-mono text-[11px] text-[var(--muted-foreground)]">
          {avg !== null && <>{t('telemetry.avg')} <span className="text-[var(--foreground)]">{avg} ms</span></>}
          {failed > 0 && <span className="ml-3"><span className="inline-block w-2 h-2 bg-red-500 rounded-[1px]" aria-hidden /> {t('mon.failedChecks', { n: failed })}</span>}
        </span>
      </div>
      <div ref={boxRef} className="relative">
        {error || !slots || data.length < 2 ? (
          <p role={error ? 'alert' : undefined} style={{ height: HEIGHT }} className="flex items-center justify-center text-center text-xs text-[var(--muted-foreground)] border border-dashed border-[var(--border)] rounded-lg px-4">
            {error || (slots ? t('mon.noHistory') : t('common.loading'))}
          </p>
        ) : (
          <svg width={width} height={HEIGHT} tabIndex={0} role="img" className="block rounded outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            aria-label={`${t('mon.responseTime')} ${range}: ${avg === null ? '–' : `${t('telemetry.avg')} ${avg} ms`}, ${t('mon.failedChecks', { n: failed })}`}
            onPointerMove={(e) => setHover(nearestIdx(data, start + ((e.clientX - e.currentTarget.getBoundingClientRect().left - PAD.left) / innerW) * (end - start)))}
            onPointerLeave={() => setHover(null)} onBlur={() => setHover(null)} onKeyDown={onKey}>
            <CyberDefs id={cid} colors={[COLOR]} />
            <BlueprintFrame id={cid} x={PAD.left} y={PAD.top} w={innerW} h={innerH} />
            {[0, max / 2, max].map((v) => (
              <text key={v} x={PAD.left - 6} y={y(v)} dy="0.32em" textAnchor="end" fontSize={10} fill="var(--muted-foreground)" className="font-mono">{v} ms</text>
            ))}
            {[0.125, 0.375, 0.625, 0.875].map((f) => (
              <text key={f} x={PAD.left + f * innerW} y={HEIGHT - 4} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)" className="font-mono">{time(start + f * (end - start))}</text>
            ))}
            {segs.map((seg) => (seg.length > 1 ? (
              <g key={seg[0].t}>
                <path d={`${path(seg)}L${x(seg[seg.length - 1].t)},${y(0)}L${x(seg[0].t)},${y(0)}Z`} fill={cellFill(cid, COLOR)} fillOpacity={0.4} />
                <path d={path(seg)} fill="none" stroke={COLOR} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              </g>
            ) : <circle key={seg[0].t} cx={x(seg[0].t)} cy={y(seg[0].ms!)} r={2.5} fill={COLOR} />))}
            {data.filter((s) => s.down).map((s) => (
              <rect key={s.t} x={x(s.t) - 2} y={PAD.top + innerH + 3} width={4} height={6} rx={1} fill="#ef4444" />
            ))}
            {h && (
              <g pointerEvents="none">
                <line x1={x(h.t)} x2={x(h.t)} y1={PAD.top} y2={PAD.top + innerH} stroke="var(--foreground)" strokeOpacity={0.35} />
                {h.ms !== null && <circle cx={x(h.t)} cy={y(h.ms)} r={4} fill={COLOR} stroke="var(--card)" strokeWidth={2} />}
              </g>
            )}
          </svg>
        )}
        {h && (
          <div role="status" className="pointer-events-none absolute top-1 z-10 rounded-md border border-[var(--border)] bg-[var(--card)] px-2.5 py-1.5 text-xs shadow-lg"
            style={x(h.t) > width - 170 ? { right: width - x(h.t) + 10 } : { left: x(h.t) + 10 }}>
            <div className="font-mono text-[10px] text-[var(--muted-foreground)]">{time(h.t)}</div>
            {h.ms !== null && <div className="font-mono font-semibold">{h.ms} ms</div>}
            {h.down > 0 && <div className="text-red-500">{t('mon.failedOf', { n: h.down, all: h.checks })}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
