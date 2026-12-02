// Colourful tool cards for an empty chat. Illustrations are original inline SVGs (no image files to load).
import { useRef } from 'react'
import { ACCEPT } from '../../lib/chatTools'

const ART = {
  quiz: (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <rect x="34" y="12" width="52" height="66" rx="5" fill="#f8fafc" transform="rotate(8 60 45)" />
      {[22, 32, 42, 52, 62].map((y) => (
        <circle key={y} cx="38" cy={y} r="2.4" fill="#1e3a8a" transform="rotate(8 60 45)" />
      ))}
      <text x="62" y="58" fontSize="30" fontWeight="800" fill="#1e3a8a" textAnchor="middle" transform="rotate(8 60 45)">
        ?
      </text>
    </svg>
  ),
  flashcards: (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <path
        d="M60 6 L68 22 L86 16 L78 32 L96 40 L78 48 L84 66 L66 58 L58 76 L52 58 L34 64 L42 46 L24 38 L42 30 L36 12 L54 20 Z"
        fill="#d9f99d"
      />
      <rect x="26" y="30" width="46" height="34" rx="4" fill="#fdf2f8" transform="rotate(-10 49 47)" />
      <path d="M36 48 q6 -10 10 0 t10 0" stroke="#9d174d" strokeWidth="2.5" fill="none" transform="rotate(-10 49 47)" />
      <rect x="52" y="40" width="42" height="32" rx="4" fill="#60a5fa" transform="rotate(10 73 56)" />
      <path
        d="M56 46 h34 M56 52 h34 M56 58 h34 M56 64 h34 M62 42 v28 M70 42 v28 M78 42 v28 M86 42 v28"
        stroke="#bfdbfe"
        strokeWidth="1"
        transform="rotate(10 73 56)"
      />
    </svg>
  ),
  homework: (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <path d="M22 14 h10 M22 14 v10 M98 76 h-10 M98 76 v-10" stroke="#1e3a8a" strokeWidth="2.5" />
      <rect x="28" y="20" width="40" height="50" rx="3" fill="#f8fafc" />
      <path d="M34 42 q5 -12 9 0 t9 0" stroke="#1e3a8a" strokeWidth="2.5" fill="none" />
      <rect x="58" y="30" width="34" height="34" rx="3" fill="#365314" />
      <text x="75" y="56" fontSize="26" fill="#d9f99d" textAnchor="middle" fontStyle="italic">
        ∫
      </text>
    </svg>
  ),
  learning: (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <path d="M24 56 L66 26 L86 40 L94 66 L24 56 L86 40 M66 26 L94 66" stroke="#bef264" strokeWidth="2" fill="none" />
      <circle cx="24" cy="56" r="7" fill="#bfdbfe" />
      <circle cx="66" cy="26" r="7" fill="#fecaca" />
      <circle cx="86" cy="40" r="7" fill="#d9f99d" />
      <circle cx="94" cy="66" r="7" fill="#fb923c" />
    </svg>
  ),
  research: (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <circle cx="54" cy="42" r="24" fill="#99f6e4" />
      <path
        d="M34 42 h40 M54 18 c-12 14 -12 34 0 48 M54 18 c12 14 12 34 0 48"
        stroke="#0f766e"
        strokeWidth="2"
        fill="none"
      />
      <circle cx="70" cy="56" r="14" fill="none" stroke="#f8fafc" strokeWidth="5" />
      <path d="M80 66 L96 82" stroke="#f8fafc" strokeWidth="7" strokeLinecap="round" />
    </svg>
  ),
  notebooks: (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <path d="M30 24 h22 l6 6 h32 v44 h-60 z" fill="#2563eb" />
      <rect x="62" y="18" width="30" height="52" rx="2" fill="#f8fafc" transform="rotate(6 77 44)" />
      <rect x="68" y="16" width="26" height="50" rx="2" fill="#365314" transform="rotate(12 81 41)" />
      <path d="M26 34 h66 l-6 42 h-56 z" fill="#60a5fa" />
      <path d="M34 44 h48 M34 52 h48 M34 60 h48" stroke="#bfdbfe" strokeWidth="1.2" />
    </svg>
  ),
  upload: (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <rect x="22" y="28" width="30" height="48" fill="#365314" />
      <path d="M22 76 L52 28 L52 76 Z" fill="#3b82f6" />
      <rect x="58" y="16" width="38" height="60" fill="#2563eb" />
      <circle cx="77" cy="48" r="13" fill="#bef264" />
      <path d="M70 40 l3 3 m4 -3 l3 3 m-10 4 l3 3 m4 -3 l3 3" stroke="#365314" strokeWidth="1.6" />
      <path d="M44 22 l10 -12 l10 12" fill="#fb923c" />
    </svg>
  ),
  slides: (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <rect x="30" y="12" width="56" height="20" rx="2" fill="#f8fafc" transform="skewX(-6)" />
      <rect x="34" y="34" width="56" height="20" rx="2" fill="#bfdbfe" transform="skewX(6)" />
      <rect x="30" y="56" width="56" height="20" rx="2" fill="#f8fafc" transform="skewX(-6)" />
      <path d="M44 44 q5 -8 9 0 t9 0" stroke="#365314" strokeWidth="2.2" fill="none" />
      <path d="M22 78 l12 -6 l-4 12 z" fill="#fb923c" />
      <path d="M94 36 v14 M91 36 h6 M91 50 h6" stroke="#f8fafc" strokeWidth="1.6" />
    </svg>
  ),
  coding: (
    <svg viewBox="0 0 120 90" aria-hidden="true">
      <rect x="20" y="16" width="80" height="58" rx="6" fill="#0f172a" />
      <circle cx="30" cy="25" r="2.6" fill="#f87171" />
      <circle cx="38" cy="25" r="2.6" fill="#fbbf24" />
      <circle cx="46" cy="25" r="2.6" fill="#34d399" />
      <path
        d="M40 44 l-9 8 l9 8 M80 44 l9 8 l-9 8 M66 40 l-12 26"
        stroke="#a5b4fc"
        strokeWidth="3"
        fill="none"
        strokeLinecap="round"
      />
    </svg>
  ),
}

const TOOLS = [
  { id: 'quiz', label: 'Quiz', art: 'quiz', bg: '#0b4a7a', fg: '#f8fafc' },
  { id: 'flashcards', label: 'Flashcards', art: 'flashcards', bg: '#6b2155', fg: '#fde7f3' },
  { id: 'homework', label: 'Homework helper', art: 'homework', bg: '#cfe4ff', fg: '#163a63' },
  { id: 'learning', label: 'Guided learning', art: 'learning', bg: '#0e3f73', fg: '#f8fafc' },
  { id: 'research', label: 'Deep research', art: 'research', bg: '#0f5c56', fg: '#ecfdf5' },
  { id: 'coding', label: 'Coding', art: 'coding', bg: '#312e81', fg: '#eef2ff' },
  { id: 'notebooks', label: 'Notebooks', art: 'notebooks', bg: '#ffd8c7', fg: '#6b2a12' },
  { id: 'upload', label: 'Upload files', art: 'upload', bg: '#d6e8ff', fg: '#163a63' },
  { id: 'slides', label: 'Create a presentation', art: 'slides', bg: '#2f4a13', fg: '#ecfccb' },
]

/** onTool(id) runs the tool; onFiles(files) handles the Upload files card. */
export function ToolsGallery({ onTool, onFiles }) {
  const fileRef = useRef(null)
  return (
    <div className="tools-gallery" role="list" aria-label="Tools">
      <input
        ref={fileRef}
        type="file"
        multiple
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const files = [...(e.target.files || [])]
          e.target.value = ''
          if (files.length) onFiles(files)
        }}
      />
      {TOOLS.map((t) => (
        <button
          key={t.id}
          role="listitem"
          className="tool-card"
          style={{ '--tool-bg': t.bg, '--tool-fg': t.fg }}
          onClick={() => (t.id === 'upload' ? fileRef.current?.click() : onTool(t.id))}
        >
          <span className="tool-label">{t.label}</span>
          <span className="tool-art">{ART[t.art]}</span>
        </button>
      ))}
    </div>
  )
}
