import { ListChecks, Workflow } from 'lucide-react'
import { useState } from 'react'
import { PageHero } from '../components/Media'
import { IMAGES } from '../lib/images'
import { Jobs } from './Jobs'
import { Workflows } from './Workflows'

/** Automation center: workflows (trigger -> agent steps -> approvals -> report) and the background task queue. */
export function Automation({ agents, openConversation, go }) {
  const [tab, setTab] = useState('workflows')
  return (
    <div className="page command-suite">
      <PageHero
        id="jobs"
        image={IMAGES.automationPlatform}
        eyebrow="AI automation platform"
        title="Automation center"
        sub="Workflows with triggers, parallel agent steps, approval checkpoints and reports, plus every background task with live status."
      />
      <div className="tabbar" role="tablist">
        <button
          role="tab"
          aria-selected={tab === 'workflows'}
          className={tab === 'workflows' ? 'on' : ''}
          onClick={() => setTab('workflows')}
        >
          <Workflow size={14} /> Workflows
        </button>
        <button
          role="tab"
          aria-selected={tab === 'tasks'}
          className={tab === 'tasks' ? 'on' : ''}
          onClick={() => setTab('tasks')}
        >
          <ListChecks size={14} /> Background tasks
        </button>
      </div>
      {tab === 'workflows' ? (
        <Workflows agents={agents} go={go} />
      ) : (
        <Jobs agents={agents} openConversation={openConversation} />
      )}
    </div>
  )
}
