// Resource usage over time for one server: CPU, RAM and Disk as lines over areas of light cells.
// All three show by default; each can be toggled off. The stat cards above the chart already show
// current values, so this view only adds history: avg / peak per metric, peaks, alert line, crosshair.
// Motion: a read-head draws the chart left to right with a live readout; once drawn, a target reticle
// slowly moves between the points worth looking at (each peak, the latest value).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchHistory, type HistoryPoint } from '../api';
import type { Thresholds } from '@/features/monitoring/api';
import { SERIES, RANGES, inRange, peakOf, segments, seriesStats, nearestIdx, fmtDuration, type Metric, type RangeId } from '../lib/telemetry';
import { useT } from '@/shared/i18n';
import { CyberDefs, BlueprintFrame, useChartId, cellFill, reticlePath, easeInOut, useOnScreen, useReveal, useIdleTick } from '@/shared/ui/cyber-chart';

interface Props {
  serverId: string;
  /** The last 24 hours. Longer ranges are loaded when they are chosen. */
  points: HistoryPoint[];
  thresholds?: Thresholds;
  height?: number;
}

const PAD = { top: 18, right: 8, bottom: 22, left: 34 };
const REVEAL_MS = 1600;
const IDLE_MS = 2600;
const DAY = 86_400_000;
const RELOAD_MS = 5 * 60_000;
const time = (t: number, sec = false) =>
  new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...(sec ? { second: '2-digit' } : {}) });

const day = (t: number, span: number) =>
  new Date(t).toLocaleDateString([], span > 90 * DAY ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' });

export default function TelemetryChart({ serverId, points, thresholds, height = 200 }: Props) {
  const t = useT();
  const cid = useChartId('tele');
  const [range, setRange] = useState<RangeId>('1h');
  const [hidden, setHidden] = useState<Set<Metric>>(new Set());
  const [hover, setHover] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);

  // Real pixel width so text and strokes aren't stretched by a viewBox.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(200, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ms = RANGES.find((r) => r.id === range)!.ms;
  const long = ms > DAY;
  const [older, setOlder] = useState<{ key: string; points: HistoryPoint[]; error?: string } | null>(null);
  const key = `${serverId} ${range}`;
  useEffect(() => {
    if (!long) return;
    let current = true;
    // A year in points of one day: finer ones only show day and night as a solid band.
    const load = () => fetchHistory(serverId, ms / 3_600_000, ms > 90 * DAY ? 1440 : 0).then(
      (p) => { if (current) setOlder({ key, points: p }); },
      (e) => { if (current) setOlder((prev) => (prev?.key === key && prev.points.length ? prev : { key, points: [], error: e.message })); }
    );
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, RELOAD_MS);
    return () => { current = false; clearInterval(timer); };
  }, [serverId, ms, long, key]);
  const loaded = older?.key === key ? older : null;
  const data = useMemo(() => (long ? loaded?.points ?? [] : inRange(points, ms)), [long, loaded, points, ms]);
  const segs = useMemo(() => segments(data), [data]);
  const stats = useMemo(
    () => Object.fromEntries(SERIES.map((s) => [s.key, seriesStats(data, s.key, thresholds?.[s.key])])),
    [data, thresholds]
  ) as Record<Metric, ReturnType<typeof seriesStats>>;

  const visible = SERIES.filter((s) => !hidden.has(s.key));
  const innerW = width - PAD.left - PAD.right;
  const innerH = height - PAD.top - PAD.bottom;
  const tEnd = data.length ? data[data.length - 1].t : Date.now();
  // Zoom to the data: with 20 min of history, a 24h axis would squash it into a sliver on the right.
  const tStart = Math.min(data.length ? data[0].t : tEnd, tEnd - 10 * 60_000);
  const x = (tt: number) => PAD.left + ((tt - tStart) / (tEnd - tStart || 1)) * innerW;
  const y = (v: number) => PAD.top + innerH - (Math.min(100, Math.max(0, v)) / 100) * innerH;
  const line = (seg: HistoryPoint[], k: Metric) => seg.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p[k]).toFixed(1)}`).join('');
  const area = (seg: HistoryPoint[], k: Metric) =>
    `${line(seg, k)}L${x(seg[seg.length - 1].t).toFixed(1)},${y(0)}L${x(seg[0].t).toFixed(1)},${y(0)}Z`;

  const hp = hover != null ? data[hover] : null;
  // One alert line when the visible metrics share a threshold (the default), otherwise one per threshold.
  const alertLines = [...new Set(visible.map((s) => thresholds?.[s.key]).filter((v): v is number => v != null))];
  const byDay = tEnd - tStart > 2 * DAY;
  const at = (tt: number, sec = false) => (long ? `${new Date(tt).toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time(tt)}` : time(tt, sec));
  const ticks = Array.from({ length: 4 }, (_, i) => tStart + ((tEnd - tStart) * (i + 0.5)) / 4);
  const replay = `${visible.map((s) => s.key).join()}-${range}`;

  // Read-head reveal, replayed on filter/range change; started when the chart first scrolls into view.
  const onScreen = useOnScreen(boxRef);
  const reveal = useReveal(replay, REVEAL_MS, onScreen);
  const headT = tStart + easeInOut(reveal) * (tEnd - tStart);
  const headX = x(headT);
  const revealing = reveal < 1;
  const headPoint = revealing && data.length ? data[nearestIdx(data, headT)] : null;
  // Peak markers appear once the head has passed them.
  const passed = (tt: number) => !revealing || tt <= headT;

  // Idle targets: each visible metric's peak, then the latest value of the first metric.
  const targets = useMemo(() => {
    if (data.length < 2) return [] as { px: number; py: number; label: string; color: string }[];
    const last = data[data.length - 1];
    const out = visible.flatMap((s) => {
      const st = stats[s.key];
      return st ? [{ px: x(st.maxAt), py: y(st.max), label: `${s.label} ${t('telemetry.peak').toLowerCase()} ${Math.round(st.max)}%`, color: s.color }] : [];
    });
    out.push({ px: x(last.t), py: y(last[visible[0].key]), label: `${visible[0].label} ${t('telemetry.now')} ${Math.round(last[visible[0].key])}%`, color: visible[0].color });
    return out;
    // x/y are derived from width/data; recompute when those change
  }, [data, stats, visible.map((s) => s.key).join(), width, height, t]);
  const tick = useIdleTick(onScreen && !revealing && hover == null && targets.length > 1, IDLE_MS);
  const target = targets.length ? targets[tick % targets.length] : null;

  const onMove = (e: React.PointerEvent) => {
    if (!data.length) return;
    const r = e.currentTarget.getBoundingClientRect();
    const tt = tStart + ((e.clientX - r.left - PAD.left) / innerW) * (tEnd - tStart);
    setHover(nearestIdx(data, tt));
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!data.length) return;
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    setHover((h) => Math.min(data.length - 1, Math.max(0, (h ?? data.length - 1) + step)));
  };
  const toggle = (k: Metric) => {
    setHover(null);
    setHidden((prev) => {
      const n = new Set(prev);
      n.has(k) ? n.delete(k) : n.add(k);
      return n.size === SERIES.length ? prev : n; // keep at least one metric on
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {/* Metric filter: all on by default, click to hide or show one */}
        <div role="group" aria-label={t('telemetry.metric')} className="inline-flex rounded-md border border-[var(--border)] p-0.5">
          {SERIES.map((s) => {
            const st = stats[s.key];
            const sth = thresholds?.[s.key];
            const on = !hidden.has(s.key);
            return (
              <button
                key={s.key}
                type="button"
                aria-pressed={on}
                title={t(on ? 'telemetry.hide' : 'telemetry.show', { name: s.label })}
                onClick={() => toggle(s.key)}
                className={`px-2.5 py-1 rounded flex items-center gap-1.5 transition ${on ? 'bg-[var(--muted)] text-[var(--foreground)] font-semibold' : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'}`}
              >
                <span className="w-2.5 h-[3px] rounded-full" style={{ background: s.color }} aria-hidden />
                {s.label}
                {st && sth != null && st.max >= sth && <span className="text-[10px] text-red-500" title={t('telemetry.hitAlert')}>⚠</span>}
              </button>
            );
          })}
        </div>

        <div role="group" aria-label={t('telemetry.range')} className="inline-flex rounded-md border border-[var(--border)] p-0.5">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={range === r.id}
              onClick={() => { setRange(r.id); setHover(null); }}
              className={`px-2.5 py-1 rounded font-mono transition ${range === r.id ? 'bg-[var(--muted)] text-[var(--foreground)] font-semibold' : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'}`}
            >
              {r.id}
            </button>
          ))}
        </div>

        {/* Only what the stat cards above don't show: average and peak over the range, per metric */}
        <dl className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-[var(--muted-foreground)]">
          {visible.some((s) => stats[s.key]) ? visible.map((s) => {
            const st = stats[s.key];
            if (!st) return null;
            const sth = thresholds?.[s.key];
            return (
              <div key={s.key} className="flex items-center gap-1.5" title={sth != null ? `${t('telemetry.above', { n: sth })}: ${st.aboveMs ? fmtDuration(st.aboveMs) : '0m'}` : undefined}>
                <span className="w-2 h-[3px] rounded-full" style={{ background: s.color }} aria-hidden />
                <dt className="sr-only">{s.label}</dt>
                <dd>
                  {t('telemetry.avg')} <span className="text-[var(--foreground)]">{Math.round(st.avg)}%</span>
                  {' · '}{t('telemetry.peak')} <span className="text-[var(--foreground)]">{Math.round(st.max)}%</span>
                </dd>
              </div>
            );
          }) : (
            <div>{t('telemetry.noData')}</div>
          )}
        </dl>
      </div>

      <div ref={boxRef} className="relative">
        {data.length < 2 ? (
          <div style={{ height }} className="flex items-center justify-center text-xs text-[var(--muted-foreground)] border border-dashed border-[var(--border)] rounded-lg">
            {!long ? t('telemetry.collecting') : loaded ? loaded.error ?? t('telemetry.noData') : t('common.loading')}
          </div>
        ) : (
          <svg
            width={width}
            height={height}
            className="block outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] rounded touch-none"
            tabIndex={0}
            role="img"
            aria-label={t('telemetry.aria', {
              range,
              summary: visible.map((s) => `${s.label} ${t('telemetry.avg')} ${Math.round(stats[s.key]?.avg ?? 0)}%, ${t('telemetry.peak')} ${Math.round(stats[s.key]?.max ?? 0)}%`).join('; ')
            })}
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
            onKeyDown={onKey}
            onBlur={() => setHover(null)}
          >
            <CyberDefs id={cid} cell={3} colors={SERIES.map((s) => s.color)} />
            <BlueprintFrame id={cid} x={PAD.left} y={PAD.top} w={innerW} h={innerH} />
            {[0, 25, 50, 75, 100].map((v) => (
              <g key={v}>
                <line x1={PAD.left - 3} x2={PAD.left} y1={y(v)} y2={y(v)} stroke="var(--muted-foreground)" strokeOpacity={0.6} />
                <text x={PAD.left - 6} y={y(v)} dy="0.32em" textAnchor="end" fontSize={10} fill="var(--muted-foreground)" className="font-mono">{v}%</text>
              </g>
            ))}
            {ticks.map((tt) => (
              <text key={tt} x={x(tt)} y={height - 6} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)" className="font-mono">{byDay ? day(tt, tEnd - tStart) : time(tt)}</text>
            ))}

            {alertLines.map((v) => (
              <g key={`th-${v}`}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} stroke="#ef4444" strokeOpacity={0.6} strokeWidth={1} strokeDasharray="5 4" />
                <text x={width - PAD.right} y={y(v) - 4} textAnchor="end" fontSize={10} fill="var(--muted-foreground)">{t('telemetry.alertAt', { n: v })}</text>
              </g>
            ))}

            <defs>
              <clipPath id={`${cid}-head`}>
                <rect x={PAD.left - 4} y={0} width={Math.max(0, headX - PAD.left + 4)} height={height} />
              </clipPath>
            </defs>
            {/* Everything left of the read-head is drawn; the clip grows with it. */}
            <g clipPath={revealing ? `url(#${cid}-head)` : undefined}>
              {/* One metric: full cells; several: faint, so overlaps stay readable. */}
              <g>
                {visible.map((s) =>
                  segs.filter((seg) => seg.length > 1).map((seg, i) => (
                    <path key={`a${s.key}${i}`} d={area(seg, s.key)} fill={cellFill(cid, s.color)} fillOpacity={visible.length === 1 ? 0.75 : 0.3} />
                  ))
                )}
              </g>
              {/* A wide faint stroke under each line stands in for a blur glow (no per-frame filter). */}
              {visible.map((s) =>
                segs.map((seg, i) =>
                  seg.length > 1 ? (
                    <g key={`${s.key}${i}`}>
                      <path d={line(seg, s.key)} fill="none" stroke={s.color} strokeOpacity={0.22} strokeWidth={6} strokeLinejoin="round" strokeLinecap="round" />
                      <path d={line(seg, s.key)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                    </g>
                  ) : (
                    <circle key={`${s.key}${i}`} cx={x(seg[0].t)} cy={y(seg[0][s.key])} r={2} fill={s.color} />
                  )
                )
              )}
            </g>

            {/* Peak marker per visible metric; label only when one metric is shown, or labels collide */}
            {!hp && visible.map((s) => {
              const st = stats[s.key];
              if (!st || !passed(st.maxAt)) return null;
              const px = x(st.maxAt), py = y(st.max);
              const right = px > width - 90;
              return (
                <g key={`pk-${s.key}`} pointerEvents="none" className="tele-peak">
                  <line x1={px} x2={px} y1={py} y2={PAD.top + innerH} stroke={s.color} strokeOpacity={0.45} strokeDasharray="2 3" />
                  <rect x={px - 4} y={py - 4} width={8} height={8} fill="var(--card)" stroke={s.color} strokeWidth={1.5} />
                  {visible.length === 1 && (
                    <text x={px + (right ? -8 : 8)} y={py - 6} textAnchor={right ? 'end' : 'start'} fontSize={10} fill="var(--foreground)" className="font-mono">
                      {t('telemetry.peak')} {Math.round(st.max)}%
                    </text>
                  )}
                </g>
              );
            })}

            {/* Read-head with a live readout of the value it is passing */}
            {revealing && (
              <g pointerEvents="none" aria-hidden>
                <line x1={headX} x2={headX} y1={PAD.top} y2={PAD.top + innerH} stroke={visible[0].color} strokeOpacity={0.9} strokeWidth={1.5} />
                <line x1={headX} x2={headX} y1={PAD.top} y2={PAD.top + innerH} stroke={visible[0].color} strokeOpacity={0.18} strokeWidth={7} />
                {headPoint && (
                  <g transform={`translate(${Math.min(headX + 8, width - PAD.right - 112)},${PAD.top + 4})`}>
                    <rect width={104} height={14 + visible.length * 12} rx={2} fill="var(--card)" fillOpacity={0.9} stroke="var(--border)" />
                    <text x={6} y={11} fontSize={9} fill="var(--muted-foreground)" className="font-mono">{t('telemetry.reading')} {byDay ? day(headPoint.t, 0) : time(headPoint.t)}</text>
                    {visible.map((s, j) => (
                      <text key={s.key} x={6} y={23 + j * 12} fontSize={10} fill={s.color} className="font-mono">
                        {s.label} {Math.round(headPoint[s.key])}%
                      </text>
                    ))}
                  </g>
                )}
              </g>
            )}

            {/* Idle: a reticle glides between the points worth reading (peaks, latest value) */}
            {!revealing && !hp && target && (
              <g pointerEvents="none" aria-hidden className="tele-reticle" style={{ transform: `translate(${target.px}px, ${target.py}px)` }}>
                <circle r={3} fill={target.color} />
                <path d={reticlePath(16)} fill="none" stroke={target.color} strokeWidth={1.5} />
                <g transform={`translate(${target.px > width - 150 ? -12 : 12},${target.py < PAD.top + 24 ? 18 : -12})`}>
                  <text key={tick} className="tele-reticle-label font-mono" textAnchor={target.px > width - 150 ? 'end' : 'start'} fontSize={10} fill="var(--foreground)">
                    {target.label}
                  </text>
                </g>
              </g>
            )}

            {hp && (
              <g pointerEvents="none">
                <line x1={x(hp.t)} x2={x(hp.t)} y1={PAD.top} y2={PAD.top + innerH} stroke="var(--foreground)" strokeOpacity={0.35} />
                {visible.map((s) => (
                  <circle key={s.key} cx={x(hp.t)} cy={y(hp[s.key])} r={4} fill={s.color} stroke="var(--card)" strokeWidth={2} />
                ))}
              </g>
            )}
          </svg>
        )}

        {hp && (
          <div
            role="status"
            className="pointer-events-none absolute top-1 z-10 min-w-[128px] rounded-md border border-[var(--border)] bg-[var(--card)] px-2.5 py-2 text-xs shadow-lg"
            style={x(hp.t) > width - 160 ? { right: width - x(hp.t) + 10 } : { left: x(hp.t) + 10 }}
          >
            <div className="mb-1 font-mono text-[10px] text-[var(--muted-foreground)]">{at(hp.t, true)}</div>
            {visible.map((s) => (
              <div key={s.key} className="flex items-center gap-2">
                <span className="w-2.5 h-[2px] rounded-full" style={{ background: s.color }} />
                <strong className="font-mono tabular-nums text-[var(--foreground)]">{Math.round(hp[s.key])}%</strong>
                <span className="text-[var(--muted-foreground)]">{s.label}</span>
                {Math.round(peakOf(hp, s.key)) > Math.round(hp[s.key]) && (
                  <span className="ml-auto pl-2 font-mono text-[10px] text-[var(--muted-foreground)]">{t('telemetry.peak').toLowerCase()} {Math.round(peakOf(hp, s.key))}%</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
