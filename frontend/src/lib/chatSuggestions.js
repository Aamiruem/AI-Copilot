// Starting points on a new AI chat. Edit these lists to change what the welcome screen offers.
// Each item: what it fills into the composer (en / hi), the answer mode it turns on, and whether it opens a picker.
import {
  BarChart3,
  Briefcase,
  Code2,
  Cpu,
  FileSearch,
  GraduationCap,
  Lightbulb,
  Monitor,
  Palette,
  Sparkles,
  Terminal,
  Wrench,
} from 'lucide-react'

/** The four feature cards under the heading. */
export const FEATURES = [
  {
    id: 'ask',
    title: 'Ask anything',
    icon: Sparkles,
    tone: 'violet',
    text: 'Get intelligent answers to everyday and complex questions.',
    prompt: 'Help me solve a problem.',
    hi: 'एक समस्या हल करने में मेरी मदद करें।',
  },
  {
    id: 'create',
    title: 'Create anything',
    icon: Palette,
    tone: 'pink',
    text: 'Generate content, ideas, documents, and creative concepts.',
    prompt: 'Help me create something amazing.',
    hi: 'कुछ शानदार बनाने में मेरी मदद करें।',
    mode: 'creative',
  },
  {
    id: 'files',
    title: 'Analyze files',
    icon: FileSearch,
    tone: 'cyan',
    text: 'Upload and understand documents, spreadsheets, images, and reports.',
    prompt: 'Analyze my document.',
    hi: 'मेरे दस्तावेज़ का विश्लेषण करें।',
    mode: 'document',
    pick: 'any',
  },
  {
    id: 'code',
    title: 'Write code',
    icon: Code2,
    tone: 'amber',
    text: 'Generate, debug, explain, and optimize programming solutions.',
    prompt: 'Build a Python application.',
    hi: 'एक Python एप्लिकेशन बनाइए।',
    mode: 'coding',
  },
]

/** "What would you like to do?" cards. */
export const SUGGESTIONS = [
  {
    id: 'learn',
    title: 'Learn something new',
    icon: GraduationCap,
    tone: 'violet',
    text: 'A clear lesson with a quick check',
    prompt: 'Teach me something new and useful in 10 minutes. Start by asking what I am curious about today.',
    hi: '10 मिनट में मुझे कुछ नया और उपयोगी सिखाइए। पहले पूछिए कि आज मुझे किसमें रुचि है।',
    mode: 'learning',
  },
  {
    id: 'website',
    title: 'Build a website',
    icon: Monitor,
    tone: 'cyan',
    text: 'Pages, layout and working code',
    prompt:
      'Build a responsive one-page website for my business with HTML and CSS: hero, services, testimonials and a contact form. Ask me for the business details first.',
    hi: 'मेरे व्यवसाय के लिए HTML और CSS में एक रिस्पॉन्सिव वन-पेज वेबसाइट बनाइए: हीरो, सेवाएँ, प्रशंसापत्र और संपर्क फ़ॉर्म। पहले व्यवसाय की जानकारी पूछिए।',
    mode: 'coding',
  },
  {
    id: 'data',
    title: 'Analyze my data',
    icon: BarChart3,
    tone: 'emerald',
    text: 'Upload a CSV or Excel file',
    prompt: 'Analyze the attached data: describe it, find the key patterns and outliers, and chart what matters.',
    hi: 'संलग्न डेटा का विश्लेषण करें: उसका विवरण दें, मुख्य पैटर्न और असामान्य मान खोजें, और ज़रूरी बातों का चार्ट बनाएँ।',
    mode: 'data',
    pick: 'data',
  },
  {
    id: 'python',
    title: 'Generate Python code',
    icon: Terminal,
    tone: 'amber',
    text: 'Complete, tested and explained',
    prompt:
      'Write a Python script that reads a CSV file, cleans missing values and prints summary statistics, with a test.',
    hi: 'एक Python स्क्रिप्ट लिखिए जो CSV फ़ाइल पढ़े, खाली मान साफ़ करे और सारांश आँकड़े दिखाए, एक टेस्ट के साथ।',
    mode: 'coding',
  },
  {
    id: 'explain',
    title: 'Explain a difficult topic',
    icon: Lightbulb,
    tone: 'pink',
    text: 'Simple words, real examples',
    prompt: 'Explain quantum computing in simple words with an everyday analogy, then go one level deeper.',
    hi: 'क्वांटम कंप्यूटिंग को आसान शब्दों में रोज़मर्रा के उदाहरण से समझाइए, फिर थोड़ा और गहराई में जाइए।',
    mode: 'learning',
  },
  {
    id: 'business',
    title: 'Create a business plan',
    icon: Briefcase,
    tone: 'blue',
    text: 'Market, costs and next steps',
    prompt:
      'Create a lean business plan: target customers, competitors, pricing, marketing and first-month costs. Ask me for the business idea first.',
    hi: 'एक संक्षिप्त बिज़नेस प्लान बनाइए: ग्राहक, प्रतिस्पर्धी, कीमतें, मार्केटिंग और पहले महीने का खर्च। पहले बिज़नेस आइडिया पूछिए।',
    mode: 'business',
  },
  {
    id: 'research',
    title: 'Research a technology',
    icon: Cpu,
    tone: 'cyan',
    text: 'Current facts with sources',
    prompt:
      'Research the current state of AI agents: what they can do today, leading tools, limitations and where it is heading. Cite sources.',
    hi: 'AI एजेंट्स की मौजूदा स्थिति पर शोध कीजिए: आज वे क्या कर सकते हैं, प्रमुख टूल, सीमाएँ और भविष्य। स्रोत बताइए।',
    mode: 'research',
  },
  {
    id: 'fix',
    title: 'Solve a technical problem',
    icon: Wrench,
    tone: 'violet',
    text: 'Causes, diagnostics, the fix',
    prompt: 'Help me fix a technical problem. Ask me for the exact error message and what I was doing.',
    hi: 'एक तकनीकी समस्या ठीक करने में मदद करें। मुझसे सटीक एरर मैसेज और मैं क्या कर रहा था, पूछिए।',
    mode: 'troubleshoot',
  },
]

/** Quick actions offered for what is attached, by kind. Each sends a real instruction with the file(s). */
export const ATTACHMENT_ACTIONS = {
  image: [
    ['Describe this image', 'Describe this image in detail.', 'vision'],
    ['Extract the text (OCR)', 'Extract all the text in this image exactly as written, keeping the layout.', 'vision'],
    ['List the objects', 'List every object you can identify in this image, with a count for each.', 'vision'],
  ],
  images: [
    ['Compare these images', 'Compare these images point by point: what is the same and what differs.', 'vision'],
  ],
  audio: [
    ['Transcribe', 'Give me the full transcript of this recording, cleaned up, with timestamps.', ''],
    ['Summarize', 'Summarize this recording: key points, decisions and action items.', ''],
    ['Translate', 'Translate the transcript of this recording into English.', 'translate'],
  ],
  video: [
    ['Summarize the video', 'Summarize this video: what happens, key points, and the main takeaways.', ''],
    ['Transcribe the audio', 'Give me the transcript of this video with timestamps.', ''],
    ['Timeline', 'Make a timestamped outline of this video so I can jump to each part.', ''],
  ],
  doc: [
    ['Summarize', 'Summarize this document: key points, numbers, dates and obligations.', 'document'],
    ['Key takeaways', 'What are the five most important takeaways from this document?', 'document'],
    ['Find risks', 'List anything risky, unusual or unclear in this document, quoting it.', 'document'],
  ],
  docs: [
    ['Compare documents', 'Compare these documents: similarities, differences and conflicts, in a table.', 'document'],
  ],
  data: [
    ['Analyze the data', 'Analyze this data: describe it, key statistics, patterns, outliers, and a chart.', 'data'],
  ],
}
