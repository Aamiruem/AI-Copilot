// AI Fairness Checker inside Autopilot: the same in-browser tool as the public /fairness page.
import { PageHeader } from '../../components/PageHeader'
import { FairnessTool } from '../../site/fairness/FairnessPage'

export function Fairness() {
  return (
    <div className="page fairness-page">
      <PageHeader id="fairness" cards={false} />
      <FairnessTool />
    </div>
  )
}
