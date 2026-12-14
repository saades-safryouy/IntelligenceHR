import { Component, useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity, AlertCircle, ArrowDownRight, ArrowUpRight, BriefcaseBusiness,
  CalendarDays, CheckCircle2, Clock3, FileWarning, RefreshCw, Users,
} from 'lucide-react'
import { PageHeader } from '../../components/common/PageHeader'
import {
  ReportBarList, ReportDonutCard, ReportLineCard,
} from '../../components/dashboard/ReportCharts'
import type { ReportPoint, ReportRow } from '../../components/dashboard/ReportCharts'
import { translations, useI18n } from '../../contexts/I18nContext'
import { getAnalyticsOverview } from '../../data/analyticsApi'
import type { AnalyticsOverview } from '../../data/analyticsRepository'
import { isApiDataMode } from '../../lib/apiClient'
import './ReportsPage.css'

type Tab = 'workforce' | 'cumulative' | 'annual' | 'tenure' | 'gender' | 'internal' | 'leave' | 'lifecycle' | 'operations'
const tabs: Array<{ key: Tab; label: string }> = [
  { key: 'workforce', label: 'Workforce' }, { key: 'cumulative', label: 'Cumulative hires' },
  { key: 'annual', label: 'Annual hires' }, { key: 'tenure', label: 'Tenure' },
  { key: 'gender', label: 'Gender diversity' }, { key: 'internal', label: 'Hire source' },
  { key: 'leave', label: 'Leave' }, { key: 'lifecycle', label: 'Lifecycle' },
  { key: 'operations', label: 'Operations' },
]

function Metric({ label, value, note, icon, accent = 'blue' }: { label: string; value: string; note: string; icon: React.ReactNode; accent?: string }) {
  return <article className={`reports-metric reports-metric-${accent}`}>
    <div className="reports-metric-top"><span>{label}</span><i>{icon}</i></div>
    <strong>{value}</strong><small>{note}</small>
  </article>
}

function Panel({ title, subtitle, children, className = '' }: { title: string; subtitle?: string; children: React.ReactNode; className?: string }) {
  return <section className={`reports-panel ${className}`}><header className="reports-panel-head"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div></header>{children}</section>
}

/**
 * Catches render errors in the report content (e.g. a malformed payload)
 * and shows a visible error card with Retry instead of unmounting the
 * whole app into a blank page.
 */
class ReportsErrorBoundary extends Component<{ children: React.ReactNode; onRetry: () => void }, { failed: boolean; message: string }> {
  state = { failed: false, message: '' }

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, message: error instanceof Error ? error.message : 'The report could not be rendered.' }
  }

  render() {
    if (this.state.failed) {
      return <div className="reports-error-card" role="alert"><AlertCircle size={19} /><div><strong>We couldn’t render these reports</strong><p>{this.state.message}</p></div><button type="button" onClick={() => { this.setState({ failed: false, message: '' }); this.props.onRetry() }}>Try again</button></div>
    }
    return this.props.children
  }
}

function formatMonth(value: string) {
  if (typeof value !== 'string') return String(value ?? '')
  const [year, month] = value.split('-').map(Number)
  if (!year || !month) return value
  return new Intl.DateTimeFormat(undefined, { month: 'short', year: '2-digit' }).format(new Date(year, month - 1, 1))
}

function statusRowsFrom(record: Record<string, number>): ReportRow[] {
  return Object.entries(record)
    .map(([label, value]) => ({ label, value: Number(value) }))
    .sort((a, b) => b.value - a.value)
}

export function ReportsPage() {
  const { language } = useI18n()
  const t = translations[language]
  const [tab, setTab] = useState<Tab>('workforce')
  const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`)
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10))
  const [data, setData] = useState<AnalyticsOverview | null>(null)
  const [loading, setLoading] = useState(isApiDataMode)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  const load = useCallback(async (signal: { active: boolean }) => {
    try {
      const result = await getAnalyticsOverview({ from, to })
      if (signal.active) setData(result)
    } catch (cause: unknown) {
      if (signal.active) setError(cause instanceof Error ? cause.message : 'Reports could not be loaded.')
    } finally {
      if (signal.active) setLoading(false)
    }
  }, [from, to])

  useEffect(() => {
    if (!isApiDataMode) return
    const signal = { active: true }
    void load(signal)
    return () => { signal.active = false }
  }, [load, reload])

  const statusRows = useMemo(() => data?.workforce.statusDistribution?.map(row => ({ label: row.status, value: Number(row.total) })) ?? [], [data])
  const departmentRows = useMemo(() => data?.workforce.departmentDistribution?.map(row => ({ label: row.name, value: Number(row.total) })) ?? [], [data])
  const leaveStatusRows = useMemo(() => statusRowsFrom(data?.leave.byStatus ?? {}), [data])
  const onboardingStatusRows = useMemo(() => statusRowsFrom(data?.onboarding.byStatus ?? {}), [data])
  const offboardingStatusRows = useMemo(() => statusRowsFrom(data?.offboarding.byStatus ?? {}), [data])
  const workflowStatusRows = useMemo(() => statusRowsFrom(data?.workflow.byStatus ?? {}), [data])
  const documentRows = useMemo(() => {
    if (!data) return []
    const { total, pending, expired } = data.operations.documents
    const valid = Math.max(0, total - pending - expired)
    return [
      { label: 'Valid', value: valid },
      { label: 'Pending review', value: pending },
      { label: 'Expired', value: expired },
    ]
  }, [data])
  const headcountPoints = useMemo<ReportPoint[]>(() => (data?.workforce.headcountTrend ?? []).map(row => ({
    label: formatMonth(row.month), full: formatMonth(row.month), values: [Number(row.total)],
  })), [data])
  const cumulativePoints = useMemo<ReportPoint[]>(() => (data?.hires.cumulative ?? []).map(row => ({
    label: row.year, full: row.year, values: [Number(row.total)],
  })), [data])
  const annualPoints = useMemo<ReportPoint[]>(() => (data?.hires.annual ?? []).map(row => ({
    label: row.year, full: row.year, values: [Number(row.total)],
  })), [data])
  const leavePoints = useMemo<ReportPoint[]>(() => (data?.leave.monthlyTrend ?? []).map(row => ({
    label: formatMonth(row.month), full: formatMonth(row.month), values: [Number(row.days), Number(row.requests)],
  })), [data])
  const dateInvalid = Boolean(from && to && from > to)

  if (!isApiDataMode) return <div className="reports-page"><PageHeader eyebrow="REPORTS" title="HR reports" subtitle="Reports require the connected API." /></div>

  const currentTab = tabs.find(item => item.key === tab)
  const subtitle = currentTab ? `${currentTab.label} · ${from} to ${to}` : ''

  return <div className="reports-page">
    <PageHeader eyebrow="PEOPLE ANALYTICS" title="HR reports" subtitle="A clear view of workforce health, movement and operations." />

    <section className="reports-toolbar" aria-label="Report filters">
      <div className="reports-toolbar-copy"><span className="reports-eyebrow">REPORT PERIOD</span><strong>Choose a date range</strong><small>Metrics are limited to employees you are authorized to view.</small></div>
      <div className="reports-date-filter">
        <label>From<input type="date" value={from} max={to || undefined} onChange={event => { setFrom(event.target.value); setLoading(true); setError('') }} /></label>
        <span className="reports-date-separator" aria-hidden="true">—</span>
        <label>To<input type="date" value={to} min={from || undefined} onChange={event => { setTo(event.target.value); setLoading(true); setError('') }} /></label>
      </div>
      <div className="reports-scope"><Users size={15} /><strong>{data?.scope.employeeCount ?? '—'}</strong><span>in scope</span></div>
      <button className="reports-refresh" type="button" onClick={() => { setLoading(true); setError(''); setReload(value => value + 1) }} disabled={loading || dateInvalid} aria-label="Refresh reports"><RefreshCw size={15} className={loading ? 'reports-spinning' : ''} /><span>Refresh</span></button>
    </section>

    {dateInvalid && <div className="reports-inline-error" role="alert">The start date must be before the end date.</div>}

    <nav className="reports-tabs" aria-label="Report categories" role="tablist">
      {tabs.map(item => <button key={item.key} type="button" role="tab" aria-selected={tab === item.key} className={tab === item.key ? 'active' : ''} onClick={() => setTab(item.key)}>{item.label}</button>)}
    </nav>

    <div className="reports-content-heading"><div><span className="reports-eyebrow">REPORT OVERVIEW</span><h2>{currentTab?.label}</h2><p>{subtitle}</p></div>{data && <span className="reports-updated"><CheckCircle2 size={14} /> Live data</span>}</div>

    {loading && <div className="reports-state" role="status"><span className="reports-loader" />Loading report data…</div>}
    {!loading && error && <div className="reports-error-card" role="alert"><AlertCircle size={19} /><div><strong>We couldn’t load these reports</strong><p>{error}</p></div><button type="button" onClick={() => setReload(value => value + 1)}>Try again</button></div>}
    {!loading && !error && !data && <div className="reports-state">Reports are unavailable.</div>}

    {!loading && !error && data && <ReportsErrorBoundary key={tab} onRetry={() => { setLoading(true); setError(''); setReload(value => value + 1) }}>
      {tab === 'workforce' && <>
        <div className="reports-kpi-grid">
          <Metric label="Total headcount" value={String(data.workforce.headcount)} note={`${data.workforce.active} active employees`} icon={<Users size={18} />} />
          <Metric label="New hires" value={String(data.workforce.newHires)} note="Joined in selected period" icon={<ArrowUpRight size={18} />} accent="mint" />
          <Metric label="Departures" value={data.workforce.departures === null ? '—' : String(data.workforce.departures)} note="Recorded in selected period" icon={<ArrowDownRight size={18} />} accent="orange" />
          <Metric label="On leave" value={String(data.workforce.onLeave)} note="Current employee status" icon={<CalendarDays size={18} />} accent="violet" />
        </div>
        <div className="ref-charts-row">
          <ReportLineCard
            title={t.reportsHeadcountOverTime}
            subtitle={t.reportsHeadcountNote}
            points={headcountPoints}
            series={[{ label: t.headcount, tone: 'head' }]}
            emptyMessage={t.reportsNoData}
          />
          <ReportDonutCard
            title={t.departmentDistribution}
            subtitle={t.departmentDistributionNote}
            rows={departmentRows}
            centerLabel={t.employeesWord}
            emptyMessage={t.reportsNoData}
          />
        </div>
        <div className="reports-grid">
          <Panel title={t.reportsEmploymentStatus} subtitle="Employees by current status" className="reports-panel-span-2">
            <ReportBarList rows={statusRows} />
          </Panel>
        </div>
      </>}

      {tab === 'cumulative' && <div className="reports-grid"><div className="reports-panel-span-2">
        <ReportLineCard
          title={t.reportsCumulativeHires}
          subtitle={t.reportsCumulativeHiresNote}
          points={cumulativePoints}
          series={[{ label: t.reportsCumulativeHires, tone: 'head' }]}
          emptyMessage={t.reportsNoHireRecords}
        />
      </div></div>}
      {tab === 'annual' && <div className="reports-grid"><div className="reports-panel-span-2">
        <ReportLineCard
          title={t.reportsAnnualHires}
          subtitle={t.reportsAnnualHiresNote}
          points={annualPoints}
          series={[{ label: t.reportsAnnualHires, tone: 'head' }]}
          emptyMessage={t.reportsNoHireRecords}
        />
      </div></div>}

      {tab === 'tenure' && <div className="reports-grid">
        <ReportDonutCard
          title={t.reportsTenureDistribution}
          subtitle={t.reportsTenureNote}
          rows={data.tenure.distribution}
          centerLabel={t.employeesWord}
          emptyMessage={t.reportsNoData}
        />
        <Panel title="Average tenure" subtitle="Time since recorded start date"><div className="reports-feature-metric"><Clock3 size={21} /><strong>{data.tenure.averageMonths === null ? '—' : `${data.tenure.averageMonths}`}</strong><span>months</span><small>{data.tenure.averageMonths === null ? 'Not enough data to calculate.' : `${(data.tenure.averageMonths / 12).toFixed(1)} years on average`}</small></div></Panel>
      </div>}

      {tab === 'gender' && <div className="reports-grid">
        <ReportDonutCard
          title={t.reportsGenderDistribution}
          subtitle={t.reportsGenderNote}
          rows={data.gender.distribution}
          centerLabel={t.employeesWord}
          emptyMessage={t.reportsNoData}
        />
        <Panel title="Representation indicator" subtitle="Simpson diversity index"><div className="reports-feature-metric"><Activity size={21} /><strong>{data.gender.diversityIndex === null ? '—' : data.gender.diversityIndex.toFixed(3)}</strong><span>index</span><small>Higher values indicate a more evenly distributed representation. This is a descriptive statistic, not a target.</small></div></Panel>
      </div>}

      {tab === 'internal' && <div className="reports-grid">
        <Panel title={t.reportsHireSource} subtitle="Hires in the selected reporting period" className="reports-panel-span-2">
          <StatRow label="Internal hires" value={data.hires.internalVsExternal.internal} />
          <StatRow label="External hires" value={data.hires.internalVsExternal.external} />
          <StatRow label="Total classified hires" value={data.hires.internalVsExternal.internal + data.hires.internalVsExternal.external} />
          <p className="reports-note">{t.reportsHireSourceNote}</p>
        </Panel>
      </div>}

      {tab === 'leave' && <>
        <div className="ref-charts-row">
          <ReportLineCard
            title={t.reportsLeaveByMonth}
            subtitle={t.reportsLeaveByMonthNote}
            points={leavePoints}
            series={[{ label: t.reportsApprovedDays, tone: 'head' }, { label: t.reportsRequests, tone: 'hires' }]}
            emptyMessage={t.reportsNoData}
          />
          <ReportDonutCard
            title="Requests by status"
            subtitle="Leave requests in the selected period"
            rows={leaveStatusRows}
            centerLabel={t.reportsRequests}
            emptyMessage={t.reportsNoData}
          />
        </div>
        <div className="reports-grid">
          <Panel title="Leave indicators" subtitle="Selected reporting period" className="reports-panel-span-2">
            <StatRow label="Approved leave days" value={data.leave.approvedDays} />
            <StatRow label="Absence rate" value={data.leave.absenceRate === null ? '—' : `${data.leave.absenceRate}%`} />
            <StatRow label="Upcoming absences" value={data.leave.upcomingAbsences} />
          </Panel>
        </div>
      </>}

      {tab === 'lifecycle' && <div className="reports-grid">
        <ReportDonutCard
          title={t.reportsOnboardingByStatus}
          subtitle="Onboarding cases in scope"
          rows={onboardingStatusRows}
          centerLabel={t.reportsCases}
          emptyMessage={t.reportsNoData}
        />
        <ReportDonutCard
          title={t.reportsOffboardingByStatus}
          subtitle="Offboarding cases in scope"
          rows={offboardingStatusRows}
          centerLabel={t.reportsCases}
          emptyMessage={t.reportsNoData}
        />
        <Panel title="Onboarding" subtitle="New employee experience">
          <StatRow label="Active cases" value={data.lifecycle.onboarding.active} />
          <StatRow label="Completed cases" value={data.lifecycle.onboarding.completed} />
          <StatRow label="Average duration" value={data.lifecycle.onboarding.avgDays === null ? '—' : `${data.lifecycle.onboarding.avgDays} days`} />
        </Panel>
        <Panel title="Offboarding" subtitle="Employee exit process">
          <StatRow label="Active cases" value={data.lifecycle.offboarding.active} />
          <StatRow label="Completed cases" value={data.lifecycle.offboarding.completed} />
          <StatRow label="Average duration" value={data.lifecycle.offboarding.avgDays === null ? '—' : `${data.lifecycle.offboarding.avgDays} days`} />
        </Panel>
        <Panel title="Retention & turnover" subtitle="Based on employee records in scope" className="reports-panel-span-2">
          <div className="reports-rate-pair"><div><span>Retention</span><strong>{data.lifecycle.retention.rate === null ? '—' : `${data.lifecycle.retention.rate}%`}</strong></div><div><span>Turnover</span><strong>{data.lifecycle.retention.turnover === null ? '—' : `${data.lifecycle.retention.turnover}%`}</strong></div></div>
          {data.offboarding.reasons.length > 0 && <div className="reports-reasons"><h3>Recorded exit reasons</h3>{data.offboarding.reasons.slice(0, 5).map(row => <div className="reports-reason-item" key={row.reason}><span>{row.reason}</span><strong>{row.total}</strong></div>)}</div>}
        </Panel>
      </div>}

      {tab === 'operations' && <div className="reports-grid">
        <ReportDonutCard
          title={t.reportsDocumentStatus}
          subtitle="Employee documents by review and expiry state"
          rows={documentRows}
          centerLabel={t.reportsDocuments}
          emptyMessage={t.reportsNoData}
        />
        <Panel title="Document operations" subtitle="Employee document review and expiry">
          <StatRow label="Total documents" value={data.operations.documents.total} />
          <StatRow label="Pending review" value={data.operations.documents.pending} />
          <StatRow label="Expired documents" value={data.operations.documents.expired} />
          <div className="reports-compliance"><div><span>Document compliance</span><strong>{data.operations.compliance.rate === null ? '—' : `${data.operations.compliance.rate}%`}</strong></div>{data.operations.compliance.rate !== null && <div className="reports-compliance-track"><i style={{ width: `${Math.max(0, Math.min(100, data.operations.compliance.rate))}%` }} /></div>}</div>
        </Panel>
        <Panel title="Workflow activity" subtitle="Workflow records in the selected period" className="reports-panel-span-2">
          <div className="reports-feature-metric" style={{ minHeight: 0, padding: '4px 0 14px' }}><BriefcaseBusiness size={21} /><strong>{data.operations.automation.workflows}</strong><span>workflows</span><small>{data.operations.automation.automationRate === null ? (data.operations.automation.workflows > 0 ? 'Automation rate is not tracked for these workflows.' : 'No workflow records in this period.') : `${data.operations.automation.automationRate}% recorded automation rate`}</small></div>
          <ReportBarList rows={workflowStatusRows} />
          <div className="reports-divider" />
          <StatRow label="Overdue workflow steps" value={data.workflow.overdueSteps ?? '—'} />
          <StatRow label="Average completion time" value={data.workflow.averageCompletionHours === null ? '—' : `${data.workflow.averageCompletionHours} hrs`} />
        </Panel>
      </div>}

      {Object.keys(data.limitations ?? {}).length > 0 && <div className="reports-limitations"><FileWarning size={16} /><div>{Object.values(data.limitations ?? {}).map(message => <p key={message}>{message}</p>)}</div></div>}
    </ReportsErrorBoundary>}
  </div>
}

function StatRow({ label, value }: { label: string; value: string | number }) {
  return <div className="reports-stat-row"><span>{label}</span><strong>{value}</strong></div>
}
