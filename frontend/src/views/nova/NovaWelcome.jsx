import { BookOpen, Bot, Code2, FileText, Sparkles } from 'lucide-react'

const STARTERS = [
  {
    icon: BookOpen,
    hue: '#34d399',
    title: 'Ask my knowledge base',
    text: 'Search the knowledge base and cite relevant sources.',
    mode: 'research',
    prompt:
      'Search my knowledge base for the relevant information and answer with citations to the source documents. Question: ',
  },
  {
    icon: Bot,
    hue: '#818cf8',
    title: 'Start an agentic task',
    text: 'Use a multi-step agent workflow with verification.',
    mode: 'agentic',
    prompt:
      'Treat this as an objective: plan the steps, use available tools and specialist agents, verify results, and report what was completed. Ask before sending, buying, or deleting anything. Goal: ',
  },
  {
    icon: FileText,
    hue: '#38bdf8',
    title: 'Summarize my documents',
    text: 'Key points across everything you uploaded.',
    specialist: 'document',
    prompt: 'Summarize the key points across my uploaded documents, and name the document each point comes from.',
  },
  {
    icon: Code2,
    hue: '#f472b6',
    title: 'Write code or SQL',
    text: 'Working code or a query, with an explanation.',
    specialist: 'coding',
    prompt: 'Write a SQL query to find the top 5 customers by revenue in the last 90 days, and explain it.',
  },
]

export function NovaWelcome({ onPick }) {
  return (
    <div className="nv-welcome">
      <span className="nv-welcome-ico" aria-hidden="true">
        <Sparkles size={26} />
      </span>
      <h1>What should Nova help you figure out?</h1>
      <p>
        Ask a question, drop in documents, or give Nova a goal to plan, carry out and verify. You approve anything
        consequential.
      </p>
      <div className="nv-starters">
        {STARTERS.map((s) => (
          <button key={s.title} type="button" style={{ '--h': s.hue }} onClick={() => onPick(s)}>
            <i aria-hidden="true">
              <s.icon size={18} />
            </i>
            <span>
              <b>{s.title}</b>
              <small>{s.text}</small>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
