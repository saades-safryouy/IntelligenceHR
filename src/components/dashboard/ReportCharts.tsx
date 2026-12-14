import { useId, useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import './WorkforceAnalytics.css'
import './ReferenceDashboard.css'

// Generic chart cards for the Reports page, built on the dashboard's real
// chart design: the same `.ref-chart-card` shell from
// ReferenceDashboard.css and the same `--wa-*` tokens / `wa-*` classes
// from WorkforceAnalytics.css (line chart, donut, bar list) that the
// redesigned dashboard uses. No new chart library, no new visual style.
//
// Unlike the dashboard cards, these take plain data rows instead of
// employee records, so any report tab can render them.

const seriesColors = [
  'var(--wa-c1, #3b82f6)',
  'var(--wa-c5, #22b8cf)',
  'var(--wa-c2, #8b7cf6)',
  'var(--wa-c3, #34d399)',
  'var(--wa-c4, #fbbf24)',
  'var(--wa-c6, #ec6aa6)',
]

export type ReportRow = { label: string; value: number }

export type ReportPoint = {
  /** Short axis label, e.g. "Jan 26" or "2024". */
  label: string
  /** Full label shown in the tooltip, e.g. "January 2026". */
  full: string
  /** One value per series, in series order. */
  values: number[]
}

export type ReportSeries = {
  label: string
  /** 'head' = accent line + area fill (first series); 'hires' = second line. */
  tone: 'head' | 'hires'
}

const smoothPath = (pts: Array<{ x: number; y: number }>) =>
  pts
    .map((p, i) => {
      if (i === 0) return `M ${p.x} ${p.y}`
      const prev = pts[i - 1]
      const mid = (prev.x + p.x) / 2
      return `C ${mid} ${prev.y} ${mid} ${p.y} ${p.x} ${p.y}`
    })
    .join(' ')

function LineChart({ points, series, reducedMotion }: {
  points: ReportPoint[]
  series: ReportSeries[]
  reducedMotion: boolean | null
}) {
  const uid = useId().replace(/:/g, '')
  const [active, setActive] = useState<number | null>(null)

  const width = 680
  const height = 250
  const left = 34
  const right = 14
  const top = 14
  const bottom = 32
  const plotW = width - left - right
  const plotH = height - top - bottom

  const peak = Math.max(0, ...points.flatMap((p) => p.values))
  const niceMax = Math.max(4, Math.ceil(peak / 4) * 4)
  const ticks = [0, 1, 2, 3, 4].map((i) => (niceMax / 4) * i)

  const xOf = (i: number) =>
    left + (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW)
  const yOf = (v: number) => top + plotH - (v / niceMax) * plotH

  const lines = series.map((_, s) => {
    const pts = points.map((p, i) => ({ x: xOf(i), y: yOf(p.values[s] ?? 0) }))
    return { pts, path: smoothPath(pts) }
  })
  const baseline = top + plotH
  const area =
    lines[0] && points.length
      ? `${lines[0].path} L ${lines[0].pts.at(-1)?.x ?? left} ${baseline} L ${lines[0].pts[0]?.x ?? left} ${baseline} Z`
      : ''
  const slot = points.length > 1 ? plotW / (points.length - 1) : plotW

  const current = active !== null ? points[active] : null
  const boxW = 156
  const boxH = 24 + series.length * 15
  const boxX = active !== null ? Math.min(Math.max(xOf(active) - boxW / 2, left), width - right - boxW) : 0

  return (
    <svg
      className="wa-chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={points.map((p) => `${p.full}: ${series.map((s, i) => `${s.label} ${p.values[i] ?? 0}`).join(', ')}`).join('; ')}
    >
      <defs>
        <linearGradient id={`${uid}-area`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" className="wa-stop-accent" stopOpacity=".34" />
          <stop offset="100%" className="wa-stop-accent" stopOpacity=".03" />
        </linearGradient>
      </defs>

      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={left} x2={width - right} y1={yOf(tick)} y2={yOf(tick)} className="wa-grid-line" />
          <text x={left - 8} y={yOf(tick) + 4} textAnchor="end" className="wa-tick">{tick}</text>
        </g>
      ))}

      {lines[0] && <path d={area} fill={`url(#${uid}-area)`} />}
      {lines.map((line, s) => (
        <motion.path
          key={series[s].label}
          d={line.path}
          fill="none"
          className={series[s].tone === 'head' ? 'wa-line-head' : 'wa-line-hires'}
          initial={reducedMotion ? false : { pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: reducedMotion ? 0 : 0.8, ease: 'easeOut', delay: reducedMotion ? 0 : s * 0.1 }}
        />
      ))}

      {/* Permanent data-point markers on every line (always visible, both themes). */}
      {lines.map((line, s) => line.pts.map((p, i) => (
        <circle key={`${s}-${i}`} cx={p.x} cy={p.y} r={3.5} className={series[s].tone === 'head' ? 'wa-point-head' : 'wa-point-hires'} />
      )))}

      {active !== null && lines[0] && (
        <g pointerEvents="none">
          <line x1={xOf(active)} x2={xOf(active)} y1={top} y2={baseline} className="wa-guide" />
          {lines.map((line, s) => (
            <circle key={s} cx={line.pts[active].x} cy={line.pts[active].y} r={5} className={series[s].tone === 'head' ? 'wa-point-head' : 'wa-point-hires'} />
          ))}
        </g>
      )}

      {points.map((p, i) => (
        <g key={p.full}>
          <text x={xOf(i)} y={height - 9} textAnchor="middle" className="wa-axis">{p.label}</text>
          <rect
            x={xOf(i) - slot / 2}
            y={0}
            width={slot}
            height={height}
            fill="transparent"
            tabIndex={0}
            aria-label={`${p.full}: ${series.map((s, j) => `${s.label} ${p.values[j] ?? 0}`).join(', ')}`}
            onMouseEnter={() => setActive(i)}
            onMouseLeave={() => setActive(null)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
          />
        </g>
      ))}

      {current && (
        <g pointerEvents="none">
          <rect x={boxX} y={top} width={boxW} height={boxH} rx={8} className="wa-tip-bg" />
          <text x={boxX + 12} y={top + 18} className="wa-tip-title">{current.full}</text>
          {series.map((s, j) => (
            <text key={s.label} x={boxX + 12} y={top + 35 + j * 15} className="wa-tip-text">{`${s.label}: ${current.values[j] ?? 0}`}</text>
          ))}
        </g>
      )}
    </svg>
  )
}

/**
 * Line chart card: the dashboard's GrowthChartCard design (same SVG chart,
 * same card shell, same legend chips) driven by generic report points.
 * One series gets the area fill; a second series renders as the orange
 * line, exactly like headcount vs new hires on the dashboard.
 */
export function ReportLineCard({ title, subtitle, points, series, emptyMessage }: {
  title: string
  subtitle?: string
  points: ReportPoint[]
  series: ReportSeries[]
  emptyMessage: string
}) {
  const reducedMotion = useReducedMotion()
  return (
    <article className="ref-chart-card" aria-label={title}>
      <div className="ref-chart-head">
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
      </div>
      {points.length ? (
        <>
          <div className="analytics-chart-wrap">
            <LineChart points={points} series={series} reducedMotion={reducedMotion} />
          </div>
          <div className="ref-legend-chips">
            {series.map((s) => (
              <span className="ref-legend-chip" key={s.label}>
                <i style={{ background: s.tone === 'head' ? 'var(--wa-accent, #287be9)' : 'var(--wa-warning, #d97706)' }} />
                {s.label}
              </span>
            ))}
          </div>
        </>
      ) : (
        <div className="analytics-empty">{emptyMessage}</div>
      )}
    </article>
  )
}

/**
 * Donut card: the dashboard's DepartmentDonutCard design (same SVG donut,
 * same interactive legend) driven by generic distribution rows. The
 * centre shows the hovered slice (or the total). Rows with a zero value
 * draw no segment but stay in the legend, so the breakdown stays honest.
 */
export function ReportDonutCard({ title, subtitle, rows, centerLabel, emptyMessage }: {
  title: string
  subtitle?: string
  rows: ReportRow[]
  centerLabel: string
  emptyMessage: string
}) {
  const [active, setActive] = useState<string | null>(null)
  const sorted = useMemo(() => [...rows].sort((a, b) => b.value - a.value), [rows])
  const total = sorted.reduce((sum, row) => sum + row.value, 0)
  const selected = sorted.find((row) => row.label === active)
  const circumference = 100

  return (
    <article className="ref-chart-card" aria-label={title}>
      <div className="ref-chart-head">
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
      </div>
      {total > 0 ? (
        <>
          <div className="wa-donut-box">
            <svg viewBox="0 0 42 42" role="img" aria-label={`${title}: ${sorted.map((r) => `${r.label} ${r.value}`).join(', ')}`}>
              <circle cx="21" cy="21" r="15.915" className="wa-donut-track" />
              {sorted.map((row, index) => {
                const value = (row.value / total) * circumference
                const drawn = Math.max(value - 0.8, 0)
                const offset = sorted
                  .slice(0, index)
                  .reduce((sum, prior) => sum + (prior.value / total) * circumference, 0)
                return (
                  <circle
                    key={row.label}
                    cx="21"
                    cy="21"
                    r="15.915"
                    className={[
                      'wa-donut-seg',
                      active === row.label ? 'is-active' : '',
                      active && active !== row.label ? 'is-dim' : '',
                    ].join(' ')}
                    style={{ stroke: seriesColors[index % seriesColors.length] }}
                    strokeDasharray={`${drawn} ${circumference - drawn}`}
                    strokeDashoffset={-offset}
                    onMouseEnter={() => setActive(row.label)}
                    onMouseLeave={() => setActive(null)}
                  >
                    <title>{`${row.label}: ${row.value}`}</title>
                  </circle>
                )
              })}
              <text x="21" y="21.5" className="wa-donut-value">{selected?.value ?? total}</text>
              <text x="21" y="26" className="wa-donut-label">{selected?.label ?? centerLabel}</text>
            </svg>
          </div>
          <ul className="wa-legend wa-scroll">
            {sorted.map((row, index) => (
              <li key={row.label}>
                <button
                  type="button"
                  className={[
                    'wa-legend-row',
                    active && active !== row.label ? 'is-dim' : '',
                  ].join(' ')}
                  onMouseEnter={() => setActive(row.label)}
                  onMouseLeave={() => setActive(null)}
                  onFocus={() => setActive(row.label)}
                  onBlur={() => setActive(null)}
                  aria-label={`${row.label}: ${row.value}`}
                >
                  <i className="wa-swatch wa-round" style={{ background: seriesColors[index % seriesColors.length] }} />
                  <span className="wa-legend-label">{row.label}</span>
                  <span className="wa-count">{row.value}</span>
                  <strong>{((row.value / total) * 100).toFixed(1)}%</strong>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="analytics-empty">{emptyMessage}</div>
      )}
    </article>
  )
}

/**
 * Bar list: the dashboard's employment-status `.wa-rows` design (label,
 * animated track, value) driven by generic rows.
 */
export function ReportBarList({ rows }: { rows: ReportRow[] }) {
  const reducedMotion = useReducedMotion()
  if (!rows.length) return <div className="analytics-empty">No records available for this period.</div>
  const max = Math.max(1, ...rows.map((row) => row.value))
  return (
    <ul className="wa-rows">
      {rows.map((row, index) => (
        <li className="wa-row" key={row.label}>
          <span className="wa-row-label" title={row.label}>{row.label}</span>
          <span className="wa-bar-track">
            <motion.span
              className="wa-bar-fill"
              style={{ background: seriesColors[index % seriesColors.length] }}
              initial={reducedMotion ? false : { width: 0 }}
              animate={{ width: `${(row.value / max) * 100}%` }}
              transition={{ duration: reducedMotion ? 0 : 0.6, ease: 'easeOut' }}
            />
          </span>
          <span className="wa-row-value">{row.value}</span>
        </li>
      ))}
    </ul>
  )
}
