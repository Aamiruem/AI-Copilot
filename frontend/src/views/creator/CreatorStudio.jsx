// Creator Studio (view `creator`): the creator command center. Overview (real counts + the command-center map),
// Opportunities (scored from public signals), Pipeline (the agents preparing each package), Approval Center (nothing
// moves towards publishing without your approval of a specific version), Calendar (cadence vs scheduled), Publishing
// (stop switch + policy), Settings (your creator identity) and the guided Setup (one question at a time).
import { BadgeCheck, CalendarDays, LayoutDashboard, Radar, Settings2, ShieldCheck, Wand2, Workflow } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Approvals } from './Approvals'
import { Calendar } from './Calendar'
import { LiveTasks } from './LiveTasks'
import { Opportunities } from './Opportunities'
import { Overview } from './Overview'
import { Pipeline } from './Pipeline'
import { Publishing } from './Publishing'
import { Settings } from './Settings'
import { Setup } from './Setup'
import { DECIDE, RUNNING } from './shared'
import './creator.css'

const TABS = [
  ['overview', 'Overview', LayoutDashboard],
  ['opps', 'Opportunities', Radar],
  ['pipeline', 'Pipeline', Workflow],
  ['approvals', 'Approval Center', BadgeCheck],
  ['calendar', 'Calendar', CalendarDays],
  ['publishing', 'Publishing', ShieldCheck],
  ['settings', 'Settings', Settings2],
  ['setup', 'Setup', Wand2],
]
const TAB_IDS = new Set(TABS.map(([id]) => id))

function peek(key) {
  try {
    return sessionStorage.getItem(key)
  } catch {
    return null
  }
}
function forget(...keys) {
  try {
    keys.forEach((k) => sessionStorage.removeItem(k))
  } catch {
    /* storage unavailable */
  }
}
function queuedJob() {
  try {
    return JSON.parse(peek('creator.start') || 'null')
  } catch {
    return null
  }
}

export function CreatorStudio({ go }) {
  const [tab, setTabState] = useState(() => {
    const t = peek('creator.tab')
    return TAB_IDS.has(t) ? t : 'overview'
  })
  const [status, setStatus] = useState(null)
  const [profile, setProfile] = useState(null)
  const [report, setReport] = useState(null)
  const [packages, setPackages] = useState([])
  const [openId, setOpenId] = useState(null)
  const [approvalId, setApprovalId] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [starting, setStarting] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [error, setError] = useState('')
  const [job, setJob] = useState(queuedJob)

  const loadPackages = useCallback(() => {
    setRefreshKey((k) => k + 1)
    return api('/api/creator/packages')
      .then((r) => setPackages(r.packages))
      .catch(() => {})
  }, [])

  const setTab = (t, id) => {
    if (id && t === 'pipeline') setOpenId(id)
    if (id && t === 'approvals') setApprovalId(id)
    setTabState(t)
  }

  const start = useCallback(
    async ({ topic, report_id = null, language, full = true, instructions = '' }) => {
      setStarting(topic)
      try {
        const p = await api('/api/creator/packages', {
          method: 'POST',
          json: { topic, report_id, language: language || profile?.language || 'en', full, instructions },
        })
        setOpenId(p.id)
        setTabState('pipeline')
        await loadPackages()
        toast.ok('The agents are preparing it. It will wait for your approval; nothing is published.')
        return true
      } catch (e) {
        toast.err(e)
        return false
      } finally {
        setStarting('')
      }
    },
    [profile?.language, loadPackages],
  )

  useEffect(() => {
    forget('creator.tab', 'creator.start') // read once into state above
    // JARVIS can also hand over a job while the studio is already open
    const onQueue = () => {
      const t = peek('creator.tab')
      if (TAB_IDS.has(t)) setTabState(t)
      setJob(queuedJob())
      forget('creator.tab', 'creator.start')
    }
    window.addEventListener('creator-queue', onQueue)
    return () => window.removeEventListener('creator-queue', onQueue)
  }, [])

  useEffect(() => {
    Promise.all([api('/api/creator/status'), api('/api/creator/profile'), api('/api/creator/reports/latest')])
      .then(([s, p, r]) => {
        setStatus(s)
        setProfile(p)
        setReport(r.report)
        if (!p.configured && !queuedJob()) setTabState((t) => (t === 'overview' ? 'setup' : t))
      })
      .catch((e) => setError(e.message))
    loadPackages()
  }, [loadPackages])

  // A spoken "prepare a YouTube tutorial on …" from JARVIS starts once the studio has loaded.
  useEffect(() => {
    if (!status || !profile || !job) return
    setJob(null)
    if (!status.llm.available) {
      toast.err('Writing scripts needs a language model: set LLM_PROVIDER on the server.')
      return
    }
    start({ topic: job.topic, language: job.language || profile.language, full: job.full !== false })
  }, [status, profile, job, start])

  // Keep the list's stage chips current while any package is being prepared.
  const anyRunning = packages.some((p) => RUNNING.has(p.stage))
  useEffect(() => {
    if (!anyRunning) return undefined
    const t = setInterval(() => document.visibilityState !== 'hidden' && loadPackages(), 4000)
    return () => clearInterval(t)
  }, [anyRunning, loadPackages])

  const scan = async (niche) => {
    setScanning(true)
    try {
      setReport(await api('/api/creator/scan', { method: 'POST', json: { niche } }))
      setTabState('opps')
      setRefreshKey((k) => k + 1)
    } catch (e) {
      toast.err(e)
    } finally {
      setScanning(false)
    }
  }

  if (error)
    return (
      <div className="cs">
        <PageHeader id="creator" cards={false} />
        <div className="alert">{error}</div>
      </div>
    )
  if (!status || !profile)
    return (
      <div className="cs">
        <PageHeader id="creator" cards={false} />
        <p className="cs-dim">Loading Creator Studio…</p>
      </div>
    )

  const waiting = packages.filter((p) => DECIDE.has(p.stage)).length
  const working = packages.filter((p) => RUNNING.has(p.stage)).length
  return (
    <div className="cs">
      <PageHeader id="creator" cards={false} />
      <LiveTasks packages={packages} onTab={setTab} reload={loadPackages} />
      <div className="cs-tabs" role="tablist" aria-label="Creator Studio sections">
        {TABS.map(([id, label, Icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            onClick={() => setTab(id)}
          >
            <Icon size={15} aria-hidden="true" /> {label}
            {id === 'pipeline' && working > 0 && <span className="cs-count run">{working}</span>}
            {id === 'approvals' && waiting > 0 && <span className="cs-count">{waiting}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={TABS.find(([id]) => id === tab)[1]}>
        {tab === 'overview' && (
          <Overview
            status={status}
            refreshKey={refreshKey}
            onTab={setTab}
            onStart={start}
            starting={starting}
            go={go}
          />
        )}
        {tab === 'opps' && (
          <Opportunities
            profile={profile}
            status={status}
            report={report}
            scanning={scanning}
            starting={starting}
            onScan={scan}
            onStart={start}
          />
        )}
        {tab === 'pipeline' && (
          <Pipeline
            packages={packages}
            openId={openId}
            setOpenId={setOpenId}
            reload={loadPackages}
            onStart={start}
            starting={starting}
            status={status}
            profile={profile}
            onTab={setTab}
          />
        )}
        {tab === 'approvals' && (
          <Approvals
            packages={packages}
            selected={approvalId}
            setSelected={setApprovalId}
            reload={loadPackages}
            onTab={setTab}
            go={go}
          />
        )}
        {tab === 'calendar' && <Calendar refreshKey={refreshKey} onTab={setTab} go={go} />}
        {tab === 'publishing' && <Publishing go={go} onChanged={() => setRefreshKey((k) => k + 1)} />}
        {tab === 'setup' && (
          <Setup
            profile={profile}
            go={go}
            onDone={(p, then) => {
              setProfile(p)
              setRefreshKey((k) => k + 1)
              if (then === 'scan') scan('')
              else if (then === 'publishing') setTabState('publishing')
            }}
          />
        )}
        {tab === 'settings' && (
          <Settings
            profile={profile}
            status={status}
            onSetup={() => setTabState('setup')}
            onSaved={(p, thenScan) => {
              setProfile(p)
              if (thenScan) scan('')
            }}
          />
        )}
      </div>
    </div>
  )
}
