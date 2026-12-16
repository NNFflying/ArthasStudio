import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatClock } from '../lib/format';

export interface ChartSeries {
  label: string;
  color: string;
  values: Array<number | null>;
  area?: boolean;
  dashed?: boolean;
}

export interface ChartMarker {
  /** Sample index (same indexing as timestamps/series values) where the event was observed. */
  index: number;
  label: string;
  detail?: string;
  count?: number;
  timeMs?: number;
}

interface TimeSeriesChartProps {
  timestamps: number[];
  series: ChartSeries[];
  markers?: ChartMarker[];
  height?: number;
  emptyText?: string;
  formatTick?: (value: number) => string;
  formatValue?: (value: number) => string;
}

const MARGIN = { top: 16, right: 18, bottom: 24, left: 48 };

function niceStep(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  const exp = Math.floor(Math.log10(raw));
  const base = Math.pow(10, exp);
  const frac = raw / base;
  let nice: number;
  if (frac <= 1) nice = 1;
  else if (frac <= 2) nice = 2;
  else if (frac <= 2.5) nice = 2.5;
  else if (frac <= 5) nice = 5;
  else nice = 10;
  return nice * base;
}

export default function TimeSeriesChart({
  timestamps,
  series,
  markers = [],
  height = 200,
  emptyText = '等待采样数据…',
  formatTick,
  formatValue
}: TimeSeriesChartProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(560);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const uid = 'chart-' + rawId;

  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const update = (next: number) => {
      if (next > 0) setWidth(Math.round(next));
    };
    update(node.clientWidth);
    if (typeof ResizeObserver === 'undefined') {
      const onResize = () => update(node.clientWidth);
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) update(rect.width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const count = timestamps.length;
  const chart = useMemo(() => {
    const allValues: number[] = [];
    for (const s of series) {
      for (const v of s.values) {
        if (v != null && Number.isFinite(v)) allValues.push(v);
      }
    }
    const maxValue = allValues.length ? Math.max(...allValues) : 0;
    const padded = maxValue <= 0 ? 1 : maxValue * 1.12;
    const step = niceStep(padded / 4);
    const yMax = Math.ceil(padded / step) * step;
    const tickCount = Math.max(1, Math.round(yMax / step));
    const ticks = Array.from({ length: tickCount + 1 }, (_, i) => i * step);
    return { yMax, ticks };
  }, [series]);

  const innerW = Math.max(40, width - MARGIN.left - MARGIN.right);
  const innerH = Math.max(40, height - MARGIN.top - MARGIN.bottom);
  const baselineY = MARGIN.top + innerH;

  const xFor = (index: number) => {
    if (count <= 1) return MARGIN.left + innerW;
    return MARGIN.left + (index / (count - 1)) * innerW;
  };
  const yFor = (value: number) => baselineY - (Math.max(0, Math.min(value, chart.yMax)) / chart.yMax) * innerH;

  const tickDecimals = (() => {
    const step = chart.ticks.length > 1 ? chart.ticks[1] - chart.ticks[0] : 1;
    if (step >= 1) return 0;
    if (step >= 0.1) return 1;
    return 2;
  })();
  const tickText = (value: number) => {
    if (formatTick) return formatTick(value);
    return Number(value.toFixed(tickDecimals)).toString();
  };
  const valueText = (value: number) => {
    if (formatValue) return formatValue(value);
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
  };

  const handleMove = (clientX: number, target: SVGSVGElement) => {
    if (count === 0) return;
    const rect = target.getBoundingClientRect();
    const x = clientX - rect.left;
    if (count === 1) {
      setHoverIndex(0);
      return;
    }
    const ratio = (x - MARGIN.left) / innerW;
    const index = Math.round(ratio * (count - 1));
    setHoverIndex(Math.max(0, Math.min(count - 1, index)));
  };

  const visibleMarkers = useMemo(
    () => markers.filter((m) => m.index >= 0 && m.index < count),
    [markers, count]
  );
  const hoverMarker = hoverIndex != null ? visibleMarkers.find((m) => m.index === hoverIndex) ?? null : null;

  const hoverX = hoverIndex != null ? xFor(hoverIndex) : 0;
  const tooltipRows =
    hoverIndex != null
      ? series.map((s) => ({
          label: s.label,
          color: s.color,
          value: s.values[hoverIndex]
        }))
      : [];

  return (
    <div className="chart-wrap" ref={wrapRef} style={{ height }}>
      {count === 0 ? (
        <div className="chart-empty" style={{ height }}>{emptyText}</div>
      ) : (
        <>
          <svg
            width={width}
            height={height}
            viewBox={'0 0 ' + width + ' ' + height}
            role="img"
            aria-label="时间序列图表"
            onMouseMove={(event) => handleMove(event.clientX, event.currentTarget)}
            onMouseLeave={() => setHoverIndex(null)}
          >
            <defs>
              {series.map((s, index) => (
                <linearGradient key={index} id={uid + '-fill-' + index} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={s.color} stopOpacity="0.26" />
                  <stop offset="100%" stopColor={s.color} stopOpacity="0.02" />
                </linearGradient>
              ))}
            </defs>

            {chart.ticks.map((tick, index) => {
              const y = yFor(tick);
              return (
                <g key={index}>
                  <line
                    x1={MARGIN.left}
                    x2={MARGIN.left + innerW}
                    y1={y}
                    y2={y}
                    stroke="var(--chart-grid)"
                    strokeWidth={1}
                    strokeDasharray={index === 0 ? undefined : '3 4'}
                  />
                  <text
                    x={MARGIN.left - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize="10"
                    fontFamily="var(--font-mono)"
                    fill="var(--chart-axis)"
                  >
                    {tickText(tick)}
                  </text>
                </g>
              );
            })}

            {visibleMarkers.map((marker, mi) => {
              const mx = xFor(marker.index);
              const label = marker.label || 'GC';
              const showCount = marker.count != null && marker.count > 1;
              const anchor = mx > MARGIN.left + innerW - 26 ? 'end' : mx < MARGIN.left + 18 ? 'start' : 'middle';
              const labelX = anchor === 'end' ? mx - 4 : anchor === 'start' ? mx + 4 : mx;
              return (
                <g key={'marker-' + mi} className="chart-marker">
                  <line
                    x1={mx}
                    x2={mx}
                    y1={MARGIN.top + 2}
                    y2={baselineY}
                    stroke="var(--chart-gc)"
                    strokeWidth={1.4}
                    strokeDasharray="4 3"
                    opacity={0.85}
                  />
                  <path
                    d={'M ' + (mx - 4.2).toFixed(1) + ' ' + (MARGIN.top - 7) + ' L ' + (mx + 4.2).toFixed(1) + ' ' + (MARGIN.top - 7) + ' L ' + mx.toFixed(1) + ' ' + (MARGIN.top + 1) + ' Z'}
                    fill="var(--chart-gc)"
                  />
                  <text
                    x={labelX}
                    y={MARGIN.top - 10}
                    textAnchor={anchor}
                    fontSize="9.5"
                    fontFamily="var(--font-mono)"
                    fontWeight="600"
                    fill="var(--chart-gc)"
                  >
                    {showCount ? label + '×' + marker.count : label}
                  </text>
                </g>
              );
            })}

            {series.map((s, index) => {
              const pts = timestamps
                .map((_, i) => {
                  const value = s.values[i];
                  if (value == null || !Number.isFinite(value)) return null;
                  return { x: xFor(i), y: yFor(value) };
                })
                .filter((p): p is { x: number; y: number } => Boolean(p));
              if (pts.length === 0) return null;
              const line = pts.map((p, i) => (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' ');
              const area =
                s.area !== false && pts.length > 1
                  ? line +
                    ' L' + pts[pts.length - 1].x.toFixed(1) + ' ' + baselineY +
                    ' L' + pts[0].x.toFixed(1) + ' ' + baselineY + ' Z'
                  : null;
              return (
                <g key={index}>
                  {area ? <path d={area} fill={'url(#' + uid + '-fill-' + index + ')'} /> : null}
                  <path
                    d={line}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    strokeDasharray={s.dashed ? '5 4' : undefined}
                  />
                  {pts.length === 1 ? (
                    <circle cx={pts[0].x} cy={pts[0].y} r={3.2} fill={s.color} />
                  ) : null}
                </g>
              );
            })}

            {count > 0 ? (
              <>
                <text
                  x={MARGIN.left}
                  y={height - 6}
                  textAnchor="start"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                  fill="var(--chart-axis)"
                >
                  {formatClock(timestamps[0])}
                </text>
                {count > 2 ? (
                  <text
                    x={MARGIN.left + innerW / 2}
                    y={height - 6}
                    textAnchor="middle"
                    fontSize="10"
                    fontFamily="var(--font-mono)"
                    fill="var(--chart-axis)"
                  >
                    {formatClock(timestamps[Math.floor((count - 1) / 2)])}
                  </text>
                ) : null}
                <text
                  x={MARGIN.left + innerW}
                  y={height - 6}
                  textAnchor="end"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                  fill="var(--chart-axis)"
                >
                  {formatClock(timestamps[count - 1])}
                </text>
              </>
            ) : null}

            {hoverIndex != null ? (
              <g>
                <line
                  x1={hoverX}
                  x2={hoverX}
                  y1={MARGIN.top}
                  y2={baselineY}
                  stroke="var(--chart-hover)"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                {series.map((s, index) => {
                  const value = s.values[hoverIndex];
                  if (value == null || !Number.isFinite(value)) return null;
                  return (
                    <circle
                      key={index}
                      cx={hoverX}
                      cy={yFor(value)}
                      r={3.4}
                      fill="var(--surface)"
                      stroke={s.color}
                      strokeWidth={2}
                    />
                  );
                })}
              </g>
            ) : null}
          </svg>

          {hoverIndex != null ? (
            <div
              className="chart-tip"
              style={{
                left: hoverX > width * 0.62 ? hoverX - 12 : hoverX + 12,
                transform: hoverX > width * 0.62 ? 'translateX(-100%)' : undefined
              }}
            >
              <div className="chart-tip-time">{formatClock(timestamps[hoverIndex])}</div>
              {tooltipRows.map((row) => (
                <div className="chart-tip-row" key={row.label}>
                  <i style={{ background: row.color }} />
                  <span>{row.label}</span>
                  <b>{row.value == null || !Number.isFinite(row.value) ? '—' : valueText(row.value)}</b>
                </div>
              ))}
              {hoverMarker ? (
                <div className="chart-tip-gc">
                  <i style={{ background: 'var(--chart-gc)' }} />
                  <span>
                    GC 事件{hoverMarker.count != null ? ' +' + hoverMarker.count + ' 次' : ''}{hoverMarker.timeMs != null ? ' · +' + hoverMarker.timeMs + ' ms' : ''}
                  </span>
                  {hoverMarker.detail ? <small>{hoverMarker.detail}</small> : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
