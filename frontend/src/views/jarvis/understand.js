// What JARVIS makes of the words it heard, before anything runs. No AI and no server: it answers in a millisecond.
// The browser's recogniser returns several guesses, splits a sentence when you pause, and hears everyone in the room.
// So this picks the guess that makes sense, tidies it, joins a sentence that was cut in two, and with an open
// microphone acts only on what is meant for JARVIS. What it leaves out is shown on the page, never lost silently.
import { isStop, parseHands } from '../../lib/hands'
import { deckCommand } from './deckVoice'

const VERB =
  /^(open|close|quit|play|pause|resume|stop|cancel|start|begin|show|hide|search|google|find|look|tell|give|get|make|create|build|write|type|send|reply|email|message|remind|set|turn|switch|go|call|check|read|explain|summari[sz]e|translate|calculate|compare|organi[sz]e|tidy|take|scroll|click|press|move|save|delete|remove|undo|approve|accept|decline|reject|run|scan|mute|unmute|volume|louder|quieter|lock|shut ?down|restart|help|repeat|say|speak|talk|listen|add|remember|forget|note|schedule|plan|book|order|describe|identify|list|count|launch|download|upload|prepare|copy|paste|minimi[sz]e|maximi[sz]e|ask|wake|sleep|generate|draw|analy[sz]e|define|convert|sing|update|connect|increase|decrease|raise|lower|enable|disable|clear|refresh|next|previous|skip|redact|privacy|emergency|weather|news|latest|system|track|teach|solve|suggest|recommend|publish|post|fix|test|double check|let's|let us|let me)\b/i
const QUESTION =
  /^(what|what's|whats|who|who's|where|where's|when|why|which|whose|how|how's|is|are|am|was|were|do|does|did|can|could|will|would|should|shall|may|has|have|any)\b/i
const DIRECT =
  /^(hello|hi|hey|good (morning|afternoon|evening|night)|thanks|thank you|bye|goodbye|i (want|need|would like)|i'd like|my name is|call me|namaste|shukriya|dhanyavad)\b/i
// Hindi written in Latin letters, and in Devanagari (where \b does not work)
const HINDI =
  /\b(karo|kardo|kar do|kijiye|kholo|khol do|chalao|chala do|chalu|bajao|baja do|batao|bata do|bataiye|dikhao|dikha do|likho|likh do|bhejo|bhej do|sunao|suna do|dhundo|dhoondo|lagao|laga do|roko|ruko|hatao|hata do|banao|bana do|kya|kaise|kab|kahan|kaun|kitna|kitne|kitni|kyun|kyon|chahiye)\b/i
const DEVANAGARI =
  /(करो|कर दो|करें|कीजिए|खोल|बंद|चला|चालू|बजा|बता|दिखा|लिख|भेज|सुना|ढूंढ|ढूँढ|लगा|रोक|रुक|हटा|बना|क्या|कैसे|कब|कहाँ|कहां|कौन|कितन|क्यों|चाहिए|नमस्ते|जार्विस)/
const NOISE = /^(h+m+|m+h*m+|u+h+|u+m+|a+h+|o+h+|huh|ok|okay|right|yeah|yep|yes|no|haan|han|achha|accha|so|and|the|a)$/i
const NAME = '(?:jarvis|jervis|jarvish|जार्विस|जारविस)'
const NAMED = new RegExp(`^(?:(?:hey|ok|okay|hi|hello)[\\s,]+)?${NAME}(?=$|[\\s,.!?])[\\s,.!?]*`, 'i')
const NAMED_END = new RegExp(`[\\s,]+${NAME}[\\s.!?]*$`, 'i')

// names the recogniser often spells as ordinary words
const SPELL = [
  [/\byou ?tube\b/gi, 'YouTube'],
  [/\b(?:crome|krome|chrom)\b/gi, 'Chrome'],
  [/\b(?:jee|gee|g) ?mail\b/gi, 'Gmail'],
  [/\b(?:what'?s ?app|what sap|watts ?app)\b/gi, 'WhatsApp'],
  [/\binsta gram\b/gi, 'Instagram'],
  [/\b(?:v ?s|we s|vs) (?:code|court|cord|coat)\b/gi, 'VS Code'],
  [/\bnote pad\b/gi, 'Notepad'],
  [/\bspot if(?:y| i)\b/gi, 'Spotify'],
  [/\bchat ?(?:g ?p ?t|gbt|jpt)\b/gi, 'ChatGPT'],
  [/\b(?:git|get) hub\b/gi, 'GitHub'],
  [/^open linked in\b/gi, 'open LinkedIn'],
]
// after these, the words are the user's own text: never "correct" or shorten them
const OWN_WORDS =
  /^(type|write|say|send|message|email|reply|remind|remember|note|create|add|translate|search|google|ask|tell|save)\b/i

/** The same request without "um", repeated words, polite openings and corrected slips. */
export function tidy(heard) {
  let t = String(heard || '')
    .replace(/\s+/g, ' ')
    .trim()
  t = t.replace(/^(?:(?:u+m+|u+h+|e+r+m*|a+h+|h+m+|so|well|okay so|ok so|accha|achha|arre|suno)[\s,]+)+/i, '')
  const polite =
    /^(?:please|kindly|(?:can|could|would|will) you(?: please| kindly)?|i (?:want|need|would like) you to|i'd like you to)[\s,]+/i
  const bare = t.replace(polite, '')
  if (bare !== t && VERB.test(bare)) t = bare
  t = t.replace(/[\s,]+please[.!?]*$/i, '')
  if (!OWN_WORDS.test(t)) {
    t = t.replace(/[\s,]+(?:u+m+|u+h+|e+rm+)(?=[\s,]|$)/gi, '').replace(/\b([a-z]{2,})(?: \1\b)+/gi, '$1')
    // "open Gmail, no wait, YouTube" -> "open YouTube"
    const slip =
      /^(\S+)\b.*?[\s,]+(?:no wait|wait no|no no|sorry|scratch that|i mean|actually no|nahi nahi)[\s,]+(.+)$/i.exec(t)
    if (slip) {
      const right = slip[2].replace(/^(?:i mean|make it|no)[\s,]+/i, '')
      if (VERB.test(right)) t = right
      else if (VERB.test(slip[1]) && right.split(' ').length <= 3) t = `${slip[1]} ${right}`
    }
  }
  if (!/^(type|write)\b/i.test(t)) for (const [rx, name] of SPELL) t = t.replace(rx, name)
  return t.trim()
}

const low = (t) =>
  t
    .toLowerCase()
    .replace(/[?!.]+$/, '')
    .trim()
/** Words the page can carry out itself, for certain. */
const certain = (t) => {
  if (deckCommand(low(t)) || isStop(low(t))) return true
  const steps = parseHands(t)
  return Array.isArray(steps)
}
/** Sounds like an order or a question, in English or Hindi. */
export const isRequest = (t) =>
  certain(t) || VERB.test(t) || QUESTION.test(t) || DIRECT.test(t) || HINDI.test(t) || DEVANAGARI.test(t)

/** The guess that makes the most sense: { text, named }. The first one wins unless only another one is a request. */
export function choose(readings) {
  const all = readings
    .filter((r) => r && r.trim())
    .map((r) => {
      const start = r.trim().replace(NAMED, '')
      const rest = start.replace(NAMED_END, '')
      const named = rest !== r.trim() || new RegExp(`^${NAME}[.!?]*$`, 'i').test(r.trim())
      return { text: tidy(new RegExp(`^${NAME}[.!?]*$`, 'i').test(rest) ? '' : rest), named }
    })
  if (!all.length) return { text: '', named: false }
  const named = all.some((r) => r.named)
  if (!all[0].text && all[0].named) return all[0]
  const best = isRequest(all[0].text) ? all[0] : all.find((r) => certain(r.text)) || all.find((r) => isRequest(r.text))
  return { text: (best || all[0]).text, named }
}

const HALF =
  /^(open|close|play|search|search for|search the web for|google|find|look up|call|message|email|remind me|remind me to|remind me about|set a timer|set a timer for|set an alarm for|send|write|type|translate|create|make|show me|tell me|tell me about|explain|calculate|what is|what's|what are|who is|who's|where is|how to|how do i|how much is|ask|ask claude|ask chatgpt|ask gemini|move|add|launch|download)$/i
/** Stopped in the middle: "remind me to", "search for", "open the". */
export function unfinished(text) {
  const t = low(text)
  if (certain(t)) return false
  if (HALF.test(t)) return true
  return /\s(and|the|a|an|my)$/.test(t) || (!QUESTION.test(t) && /\s(to|for|about|with|of)$/.test(t))
}

/**
 * What to do with a phrase. `direct`: push-to-talk or said after the wake word, so it is certainly for JARVIS.
 * `asked`: JARVIS is waiting for a yes or no. `talking`: a reply ended moments ago. `noisy`: loud room.
 * `half`: the start of a sentence that was cut off. Returns { do: run | wait | ignore | name, text }.
 */
export function understand(readings, { direct, asked, talking, noisy, half } = {}) {
  const { text, named } = choose(readings)
  if (!text) return named ? { do: 'name', text: '' } : { do: 'ignore', text: '' }
  if (
    asked &&
    /^(yes|yeah|yep|confirm|do it|go ahead|haan|han|ha|ok|okay|sure|no|nope|cancel|stop|don'?t|nahi|mat)\b/i.test(text)
  )
    return { do: 'run', text }
  // the second part of a sentence. "remind me to" + "call Sam" belong together; "open" + "play jazz" is a new order
  const goesOn =
    half && !isStop(low(text)) && (/\s(and|to|for|about|with|of|the|a|an|my)$/i.test(half) || !VERB.test(text))
  const joined = goesOn ? tidy(`${half} ${text}`) : ''
  if (joined) return unfinished(joined) ? { do: 'wait', text: joined } : { do: 'run', text: joined }
  const words = text.split(/\s+/).length
  const forMe = direct || named || isRequest(text) || (talking && !noisy && !NOISE.test(text) && words <= 30)
  if (!forMe) return { do: 'ignore', text }
  return { do: unfinished(text) ? 'wait' : 'run', text }
}

// everyday ways to say what the page can do on this PC, in English and Hindi: answered at once, without AI
const EVERYDAY = [
  [
    /^(?:it'?s |it is |this is |that'?s )?(?:way |much )?too loud$|^(?:turn|bring) (?:it|the (?:volume|sound)) down(?: a (?:little|bit))?$|^(?:awaa?z|volume|sound) (?:thod[ai] )?kam (?:karo|kar do|kardo)$|^आवाज़? (?:थोड़ी )?कम (?:करो|कर दो)$/,
    'volume down',
  ],
  [
    /^(?:it'?s |it is |this is |that'?s )?(?:way |much )?too (?:quiet|low)$|^i can'?t hear (?:it|anything|you)$|^turn (?:it|the (?:volume|sound)) up(?: a (?:little|bit))?$|^(?:awaa?z|volume|sound) (?:thod[ai] )?(?:badhao|badha do|tez karo|tez kar do|zyada karo)$|^आवाज़? (?:थोड़ी )?(?:बढ़ाओ|बढ़ा दो|तेज़? करो)$/,
    'volume up',
  ],
  [
    /^(?:gaa?na|music|song|video) (?:roko|rok do|band karo|band kar do|pause karo)$|^(?:गाना|म्यूजिक|वीडियो) (?:रोको|रोक दो|बंद करो|बंद कर दो)$|^pause it$/,
    'pause the music',
  ],
  [
    /^(?:agla|doosra|dusra|next) (?:gaa?na|song|video)(?: (?:lagao|chalao|bajao|baja do|karo))?$|^(?:अगला|दूसरा) (?:गाना|वीडियो)(?: (?:लगाओ|चलाओ|बजाओ))?$/,
    'next song',
  ],
  [
    /^(?:ye |yeh |is )?window (?:ko )?band (?:karo|kar do|kardo)$|^(?:ये |यह )?विंडो बंद (?:करो|कर दो)$/,
    'close window',
  ],
  [/^(?:camera|kamera) (?:kholo|khol do|on karo|chalu karo)$|^कैमरा (?:खोलो|चालू करो|ऑन करो)$/, 'open your eyes'],
  [/^(?:camera|kamera) (?:band karo|band kar do|off karo)$|^कैमरा (?:बंद करो|बंद कर दो|ऑफ करो)$/, 'close your eyes'],
  [/^(?:neeche|niche) (?:scroll )?(?:karo|jao)$|^नीचे (?:करो|जाओ)$/, 'scroll down'],
  [/^(?:upar|oopar) (?:scroll )?(?:karo|jao)$|^ऊपर (?:करो|जाओ)$/, 'scroll up'],
]
/** "awaaz kam karo" -> "volume down"; any other sentence comes back unchanged. */
export function everyday(q) {
  const t = tidy(q.trim().replace(NAMED, ''))
    .toLowerCase()
    .replace(/[.!?।]+$/, '')
    .replace(/^(?:zara|thoda|please|bhai) /, '')
  return EVERYDAY.find(([rx]) => rx.test(t))?.[1] || q
}

/** A short question for a sentence that never got its end: "Open what?" */
export const whatElse = (half) => {
  const t = low(half).replace(/\s(and|the|a|an|my)$/, '')
  return `${t[0].toUpperCase()}${t.slice(1)} what?`
}

/** Things worth saying next, from what was just said. Every one of them is a command that works. */
export function nextIdeas(last, now = new Date()) {
  const q = (last?.q || '').toLowerCase()
  if (/youtube|play|music|song|volume/.test(q)) return ['Pause the music', 'Next song', 'Volume up', 'Volume down']
  if (/weather|news|briefing|my day/.test(q)) return ['What should I do now?', 'Check my tasks', 'Latest news']
  if (/\b(pc|computer|laptop|slow|ram|memory|storage|system)\b/.test(q))
    return ["What's slowing down my PC?", 'Open PC intelligence', 'Take a screenshot']
  if (/file|download|folder|desktop/.test(q))
    return ['Find the largest files in Downloads', 'Organize my downloads', 'Undo that']
  if (/screen|cursor|click|scroll/.test(q)) return ['Show my screen', 'Explain this screen', 'Scroll down', 'Stop']
  if (/remind|task|timer/.test(q)) return ['Check my tasks', 'What should I do now?']
  if (last?.r?.reply) return ['Say that again', 'Explain it more simply', 'Open YouTube', 'What can I say?']
  return now.getHours() < 12
    ? ['Start my day', 'Weather', 'Latest news', 'What can I say?']
    : ['Check my tasks', 'Open YouTube', "What's slowing down my PC?", 'What can I say?']
}
