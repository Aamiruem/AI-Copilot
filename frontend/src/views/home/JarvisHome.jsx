// The home page: one clean screen with the Autopilot greeting, the ask box, the everyday apps and what needs you
// today. Agents, automation, tasks and the rest each have their own page, so nothing else is shown here.
import { CircleAlert, WifiOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { live } from '../../lib/live'
import { HomeComposer } from './HomeComposer'
import { HomeSimple } from './HomeSimple'
import { useLoad } from './kit'
import './home.css'

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

export function JarvisHome({ go, user, health, agents = [], agent, setAgent, openConversation }) {
  const online = useOnline()
  const [summary, reloadSummary] = useLoad('/api/home/summary', { every: 60 })
  const [caps] = useLoad('/api/chat/capabilities')
  const composer = useRef(null)

  // live refresh of the summary when tasks or notifications change
  useEffect(() => {
    let timer = null
    const again = () => {
      clearTimeout(timer)
      timer = setTimeout(() => void reloadSummary(), 1000)
    }
    const offs = ['job', 'notification'].map((t) => live.on(t, again))
    return () => {
      clearTimeout(timer)
      offs.forEach((off) => off())
    }
  }, [reloadSummary])

  const llm = caps
    ? { available: caps.model.available, provider: caps.model.provider, model: caps.model.default }
    : null

  return (
    <div className="jh jh-simple">
      {!online && (
        <p className="jh-offline" role="alert">
          <WifiOff size={16} aria-hidden="true" /> You are offline. Live data pauses and resumes automatically when the
          connection returns.
        </p>
      )}
      {online && health === 'offline' && (
        <p className="jh-offline" role="alert">
          <CircleAlert size={16} aria-hidden="true" /> The server cannot be reached. Showing the last data loaded;
          actions will work again once it is back.
        </p>
      )}
      <HomeSimple
        user={user}
        summary={summary}
        go={go}
        openConversation={openConversation}
        composer={<HomeComposer ref={composer} go={go} caps={caps} agents={agents} agent={agent} setAgent={setAgent} />}
        llm={llm}
        health={health}
        agentCount={agents.length}
      />
    </div>
  )
}
