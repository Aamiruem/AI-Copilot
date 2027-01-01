// Interface language (English / Hindi). Strings are keyed by their English text, so anything not yet
// translated simply shows in English. The chosen language is also sent with chat requests, so agents
// answer in it, and used for voice input and read-aloud.
import { useSyncExternalStore } from 'react'

const KEY = 'aamir.lang'
export const LANGUAGES = [
  { id: 'en', label: 'English', speech: 'en-IN' },
  { id: 'hi', label: 'हिन्दी', speech: 'hi-IN' },
]

const HI = {
  // navigation and shell
  Workspace: 'वर्कस्पेस',
  Dashboard: 'डैशबोर्ड',
  'AI Chat': 'एआई चैट',
  'AI Workspace': 'एआई वर्कस्पेस',
  Chatbot: 'चैटबॉट',
  'Knowledge Base': 'नॉलेज बेस',
  Memory: 'मेमोरी',
  'Agents & automation': 'एजेंट और ऑटोमेशन',
  'AI Agents': 'एआई एजेंट',
  'Agent Builder': 'एजेंट बिल्डर',
  Automation: 'ऑटोमेशन',
  Approvals: 'अनुमोदन',
  Reminders: 'रिमाइंडर',
  Platform: 'प्लेटफ़ॉर्म',
  'AI Models': 'एआई मॉडल',
  'MCP Servers': 'MCP सर्वर',
  Integrations: 'इंटीग्रेशन',
  'Social Media': 'सोशल मीडिया',
  Analytics: 'एनालिटिक्स',
  Notifications: 'सूचनाएँ',
  Account: 'खाता',
  Settings: 'सेटिंग्स',
  'Help & Support': 'सहायता',
  Profile: 'प्रोफ़ाइल',
  'Activity log': 'गतिविधि लॉग',
  Admin: 'एडमिन',
  Home: 'होम',
  Soon: 'जल्द',
  'Search or ask anything…': 'कुछ भी खोजें या पूछें…',
  'System online': 'सिस्टम ऑनलाइन',
  Connecting: 'कनेक्ट हो रहा है',
  'Backend offline': 'बैकएंड ऑफ़लाइन',
  'Light theme': 'लाइट थीम',
  'Dark theme': 'डार्क थीम',
  'Open menu': 'मेनू खोलें',
  'Close menu': 'मेनू बंद करें',
  'Loading your workspace…': 'आपका वर्कस्पेस लोड हो रहा है…',
  'Still waiting for the server at {url}. It may be starting up or stuck.':
    '{url} पर सर्वर का इंतज़ार है। हो सकता है वह शुरू हो रहा हो या अटका हुआ हो।',
  'Continue without waiting': 'बिना इंतज़ार किए आगे बढ़ें',
  'Cannot reach the Autopilot server at {url}. Start the backend (python run.py in the backend folder), then retry.':
    '{url} पर Autopilot सर्वर से जुड़ नहीं पा रहे। बैकएंड शुरू करें (backend फ़ोल्डर में python run.py), फिर दोबारा कोशिश करें।',
  Retry: 'दोबारा कोशिश करें',
  'The server was asleep and is starting. This can take up to a minute.':
    'सर्वर सो रहा था और अब शुरू हो रहा है। इसमें एक मिनट तक लग सकता है।',
  'The server did not answer. Check your internet connection and try again in a minute.':
    'सर्वर ने जवाब नहीं दिया। अपना इंटरनेट कनेक्शन देखें और एक मिनट बाद फिर कोशिश करें।',
  'Waiting for the server…': 'सर्वर का इंतज़ार है…',
  'Too many attempts. You can try again in {seconds} seconds.':
    'बहुत ज़्यादा कोशिशें हुईं। आप {seconds} सेकंड बाद फिर कोशिश कर सकते हैं।',
  'If this is your site: sign in with your password, then open Admin and turn it on under Sign-in options.':
    'अगर यह आपकी साइट है: पासवर्ड से साइन इन करें, फिर Admin खोलें और Sign-in options में इसे चालू करें।',
  Dismiss: 'बंद करें',

  'Customer support': 'ग्राहक सहायता',
  'Support overview': 'सहायता अवलोकन',
  Cases: 'केस',
  Customers: 'ग्राहक',
  'Call center': 'कॉल सेंटर',
  'Support settings': 'सहायता सेटिंग्स',

  // chat workspace
  Agent: 'एजेंट',
  'Auto — orchestrator decides': 'ऑटो — ऑर्केस्ट्रेटर तय करेगा',
  'Plans and delegates to the best specialists.': 'योजना बनाकर सबसे सही विशेषज्ञ एजेंटों को काम सौंपता है।',
  New: 'नई चैट',
  'Universal problem solver': 'यूनिवर्सल प्रॉब्लम सॉल्वर',
  'What problem should we solve today?': 'आज हम कौन-सी समस्या हल करें?',
  'Describe your goal or problem. Autopilot understands it, asks only what it must, plans the work, hands it to specialist agents, checks the result and asks before anything risky.':
    'अपना लक्ष्य या समस्या बताइए। Autopilot उसे समझता है, केवल ज़रूरी सवाल पूछता है, काम की योजना बनाता है, विशेषज्ञ एजेंटों को सौंपता है, नतीजे की जाँच करता है और किसी भी जोखिम भरे काम से पहले आपसे पूछता है।',
  'Describe your problem or task…': 'अपनी समस्या या काम लिखिए…',
  'Listening…': 'सुन रहा हूँ…',
  'Risky actions require your approval': 'जोखिम भरे काम आपकी अनुमति से ही होंगे',
  'Speak replies aloud': 'जवाब बोलकर सुनाएँ',
  'Voice input': 'आवाज़ से लिखें',
  'Voice input not supported in this browser': 'इस ब्राउज़र में वॉइस इनपुट उपलब्ध नहीं है',
  Send: 'भेजें',
  Stop: 'रोकें',
  'Live trace': 'लाइव ट्रेस',
  History: 'इतिहास',
  'No saved conversations yet.': 'अभी कोई सहेजी गई बातचीत नहीं है।',
  'Delete conversation': 'बातचीत हटाएँ',
  Copy: 'कॉपी करें',
  'Copied to clipboard': 'क्लिपबोर्ड पर कॉपी हो गया',
  Regenerate: 'फिर से बनाएँ',
  Helpful: 'उपयोगी',
  'Not helpful': 'उपयोगी नहीं',
  'What could be better? (optional)': 'क्या बेहतर हो सकता है? (वैकल्पिक)',
  'Save note': 'नोट सहेजें',
  'Thanks — future answers will take this into account.': 'धन्यवाद — आगे के जवाबों में इसका ध्यान रखा जाएगा।',
  Export: 'एक्सपोर्ट',
  'Markdown (.md)': 'मार्कडाउन (.md)',
  'JSON (.json)': 'JSON (.json)',
  'Print / save as PDF': 'प्रिंट / PDF के रूप में सहेजें',
  'Writing the answer…': 'जवाब लिखा जा रहा है…',
  'Reviewing and combining results…': 'नतीजों की जाँच और संयोजन हो रहा है…',
  'Orchestrator is planning…': 'ऑर्केस्ट्रेटर योजना बना रहा है…',
  '{agent} is working…': '{agent} काम कर रहा है…',
  '{n} agents working in parallel: {list}…': '{n} एजेंट साथ-साथ काम कर रहे हैं: {list}…',
  'Stopped. The partial answer was saved.': 'रोक दिया गया। अधूरा जवाब सहेज लिया गया है।',
  'Answer the questions above to continue.': 'आगे बढ़ने के लिए ऊपर दिए सवालों के जवाब दीजिए।',

  // starters
  'Fix my resume': 'मेरा रिज़्यूमे सुधारें',
  'Explain a medical report': 'मेडिकल रिपोर्ट समझाएँ',
  'Plan my budget': 'मेरा बजट बनाएँ',
  'Start a business': 'व्यवसाय शुरू करें',
  'Build an app': 'ऐप बनाएँ',
  'Learn a skill': 'नई स्किल सीखें',
  'Understand a contract': 'अनुबंध समझें',
  'Create content': 'कंटेंट बनाएँ',

  // problem-solving pipeline
  receive: 'प्राप्त',
  understand: 'समझना',
  clarify: 'स्पष्टीकरण',
  analyze: 'विश्लेषण',
  plan: 'योजना',
  delegate: 'सौंपना',
  execute: 'कार्य',
  verify: 'जाँच',
  deliver: 'प्रस्तुति',
  improve: 'सुधार',
  Pending: 'प्रतीक्षा में',
  Planning: 'योजना बन रही है',
  Running: 'चल रहा है',
  'Waiting for approval': 'अनुमति की प्रतीक्षा',
  Completed: 'पूरा हुआ',
  Failed: 'विफल',
  Cancelled: 'रोका गया',
  'Needs your input': 'आपकी जानकारी चाहिए',
  Plan: 'योजना',
  'Tool calls': 'टूल कॉल',
  'No tools used yet.': 'अभी तक कोई टूल इस्तेमाल नहीं हुआ।',
  'Review in Approvals': 'अनुमोदन में देखें',
  Understanding: 'समझ',
  Domain: 'क्षेत्र',
  Urgency: 'तात्कालिकता',
  Complexity: 'जटिलता',
  'Root cause': 'मूल कारण',
  Constraints: 'सीमाएँ',
  Dependencies: 'निर्भरताएँ',
  'Clarifying questions': 'स्पष्टीकरण के सवाल',
  'QA review': 'गुणवत्ता जाँच',
  parallel: 'समानांतर',
  'Safety notice added': 'सुरक्षा सूचना जोड़ी गई',
  'Send a task to watch Autopilot receive, understand, clarify, analyze, plan, delegate, execute, verify, deliver and improve — live.':
    'कोई काम भेजिए और देखिए कि Autopilot उसे कैसे प्राप्त करता है, समझता है, स्पष्ट करता है, विश्लेषण करता है, योजना बनाता है, सौंपता है, पूरा करता है, जाँचता है, प्रस्तुत करता है और सुधारता है — लाइव।',

  // sign-in
  'Sign in': 'साइन इन करें',
  'Log in': 'लॉग इन',
  'Sign up': 'साइन अप',
  Account: 'खाता',
  'Create your account': 'अपना खाता बनाएँ',
  'Reset your password': 'पासवर्ड रीसेट करें',
  'Enter your code': 'अपना कोड दर्ज करें',
  'Two-step verification': 'दो-चरणीय सत्यापन',
  'Create the Super Admin account': 'सुपर एडमिन खाता बनाएँ',
  'Welcome back. Sign in to your workspace.': 'फिर से स्वागत है। अपने वर्कस्पेस में साइन इन करें।',
  'We will send a one-time code. No password needed.': 'हम एक वन-टाइम कोड भेजेंगे। पासवर्ड की ज़रूरत नहीं।',
  'Enter the 6-digit code from your authenticator app.': 'अपने ऑथेंटिकेटर ऐप से 6 अंकों का कोड दर्ज करें।',
  'Enter one of the recovery codes you saved.': 'अपने सहेजे हुए रिकवरी कोड में से एक दर्ज करें।',
  'Use a recovery code instead': 'इसके बजाय रिकवरी कोड इस्तेमाल करें',
  'Use the authenticator app': 'ऑथेंटिकेटर ऐप इस्तेमाल करें',
  'Authenticator code': 'ऑथेंटिकेटर कोड',
  'Recovery code': 'रिकवरी कोड',
  Verify: 'सत्यापित करें',
  'Continue with Google': 'Google के साथ जारी रखें',
  or: 'या',
  Name: 'नाम',
  Email: 'ईमेल',
  Password: 'पासवर्ड',
  'Forgot password?': 'पासवर्ड भूल गए?',
  'Create account': 'खाता बनाएँ',
  'Send code': 'कोड भेजें',
  'Sign in with': 'साइन इन का तरीका',
  'Send the code by': 'कोड भेजने का तरीका',
  'Show characters': 'पासवर्ड दिखाएँ',
  'Hide characters': 'पासवर्ड छिपाएँ',
  'Specialist AI agents': 'विशेषज्ञ एआई एजेंट',
  'Plan, do and check your work together': 'मिलकर आपका काम प्लान, पूरा और जाँच करते हैं',
  'Automation that runs for you': 'आपके लिए चलने वाला ऑटोमेशन',
  'From one command to a finished job': 'एक कमांड से पूरा काम',
  'You stay in control': 'नियंत्रण आपके हाथ में',
  'Risky actions wait for your approval': 'जोखिम वाले काम आपकी मंज़ूरी का इंतज़ार करते हैं',
  'Back to sign in': 'साइन इन पर वापस जाएँ',
  'New here?': 'नए हैं?',
  'Create an account': 'खाता बनाइए',
  'Already have an account?': 'पहले से खाता है?',
  'At least 10 characters, mixing letters and numbers.': 'कम से कम 10 अक्षर, जिनमें अक्षर और अंक दोनों हों।',
  'Your private owner link is in use: this account becomes the Super Admin.':
    'आपका निजी मालिक लिंक इस्तेमाल हो रहा है: यह खाता सुपर एडमिन बनेगा।',
  'This server has no account yet. Choose Sign up to create the first one.':
    'इस सर्वर पर अभी कोई खाता नहीं है। पहला खाता बनाने के लिए साइन अप चुनें।',
  'There is no account on this server yet, so create yours now. Your email and password are filled in.':
    'इस सर्वर पर अभी कोई खाता नहीं है, इसलिए अपना खाता अभी बनाइए। आपका ईमेल और पासवर्ड भरा हुआ है।',
  'Continue without an account': 'बिना खाते के आगे बढ़ें',
  'Private and temporary: your work is deleted when you sign out. Email, calls, publishing and computer control need an account.':
    'निजी और अस्थायी: साइन आउट करने पर आपका काम हटा दिया जाता है। ईमेल, कॉल, प्रकाशन और कंप्यूटर नियंत्रण के लिए खाता चाहिए।',
  'Your AI problem-solving team.': 'आपकी एआई समस्या-समाधान टीम।',
  'Understand, plan, delegate, verify and deliver — with your approval on anything risky.':
    'समझना, योजना बनाना, काम सौंपना, जाँचना और प्रस्तुत करना — हर जोखिम भरे काम पर आपकी अनुमति के साथ।',
  'Signing you in…': 'साइन इन हो रहा है…',

  // consent + analytics
  'Privacy & analytics': 'गोपनीयता और एनालिटिक्स',
  'With your permission we use Google Analytics to see which features are used, so we can improve them. No chat content is ever sent.':
    'आपकी अनुमति से हम Google Analytics का उपयोग करते हैं ताकि पता चले कि कौन-सी सुविधाएँ इस्तेमाल होती हैं और हम उन्हें बेहतर बना सकें। चैट की कोई सामग्री कभी नहीं भेजी जाती।',
  Accept: 'स्वीकार करें',
  Decline: 'अस्वीकार करें',
  'Usage analytics': 'उपयोग एनालिटिक्स',
  Allowed: 'अनुमति है',
  'Not allowed': 'अनुमति नहीं',

  // settings
  Language: 'भाषा',
  'Interface language and the language agents answer in.': 'इंटरफ़ेस की भाषा और वह भाषा जिसमें एजेंट जवाब देंगे।',
  Appearance: 'रूप-रंग',
  Theme: 'थीम',

  // profile: MFA
  'Set up two-step verification': 'दो-चरणीय सत्यापन सेट करें',
  'Turn off two-step verification': 'दो-चरणीय सत्यापन बंद करें',
  'New recovery codes': 'नए रिकवरी कोड',
  'Save these recovery codes somewhere safe. Each works once if you lose your phone. They will not be shown again.':
    'इन रिकवरी कोड को किसी सुरक्षित जगह सहेज लें। फ़ोन खो जाने पर हर कोड एक बार काम करेगा। ये दोबारा नहीं दिखाए जाएँगे।',
  'I have saved them': 'मैंने इन्हें सहेज लिया है',
  On: 'चालू',
  Off: 'बंद',
  // sidebar categories (lib/nav.js)
  'AI assistants': 'एआई असिस्टेंट',
  'Home & overview': 'होम और अवलोकन',
  'Build with AI': 'एआई से बनाएँ',
  'Knowledge & memory': 'ज्ञान और मेमोरी',
  'Sales & CRM': 'बिक्री और CRM',
  'Support & calls': 'सहायता और कॉल',
  'Social & content': 'सोशल और कंटेंट',
  'Travel & bookings': 'यात्रा और बुकिंग',
  'Cyber security': 'साइबर सुरक्षा',
  'Platform & integrations': 'प्लेटफ़ॉर्म और इंटीग्रेशन',
  'Account & admin': 'खाता और एडमिन',
  'Social leads': 'सोशल लीड',
  'My life': 'मेरी ज़िंदगी',
  'My Day': 'मेरा दिन',
  'Goals & habits': 'लक्ष्य और आदतें',
  Money: 'पैसा',
  'Career & learning': 'करियर और सीखना',
  Reviews: 'समीक्षा',
  Health: 'सेहत',
  'Your day, goals, health, money and career, run by voice': 'आपका दिन, लक्ष्य, सेहत, पैसा और करियर, आवाज़ से',
  'Talk to your AI by voice or text': 'आवाज़ या टेक्स्ट से अपने एआई से बात करें',
  'Where things stand and what needs you': 'क्या स्थिति है और किसे आपकी ज़रूरत है',
  'Projects, apps and models the AI builds for you': 'एआई आपके लिए जो प्रोजेक्ट, ऐप और मॉडल बनाता है',
  'Specialist agents and background work': 'विशेषज्ञ एजेंट और बैकग्राउंड काम',
  'Documents and what your AI remembers': 'दस्तावेज़ और आपके एआई को क्या याद है',
  'Leads, deals and customer conversations': 'लीड, डील और ग्राहक बातचीत',
  'Customer cases and the AI phone agent': 'ग्राहक केस और एआई फ़ोन एजेंट',
  'Create, schedule and measure posts and videos': 'पोस्ट और वीडियो बनाएँ, शेड्यूल करें और मापें',
  'Search, compare and book trips': 'यात्रा खोजें, तुलना करें और बुक करें',
  'Authorized testing, monitoring and response': 'अधिकृत परीक्षण, निगरानी और प्रतिक्रिया',
  'Models, connections and usage': 'मॉडल, कनेक्शन और उपयोग',
  'Your profile, settings and administration': 'आपकी प्रोफ़ाइल, सेटिंग्स और प्रशासन',
}

const DICTS = { hi: HI }

function initial() {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved && LANGUAGES.some((l) => l.id === saved)) return saved
  } catch {
    /* storage unavailable */
  }
  return typeof navigator !== 'undefined' && /^hi\b/i.test(navigator.language || '') ? 'hi' : 'en'
}

let current = initial()
const listeners = new Set()
if (typeof document !== 'undefined') document.documentElement.lang = current

export function getLang() {
  return current
}

export function setLang(lang) {
  if (!LANGUAGES.some((l) => l.id === lang) || lang === current) return
  current = lang
  try {
    localStorage.setItem(KEY, lang)
  } catch {
    /* storage unavailable: lasts until reload */
  }
  document.documentElement.lang = lang
  listeners.forEach((fn) => fn())
}

/** Translate an English string; {placeholders} are filled from `vars`. */
export function t(text, vars) {
  let out = DICTS[current]?.[text] ?? text
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v))
  return out
}

/** Re-render on language change and get the translator: const { t, lang } = useI18n() */
export function useI18n() {
  const lang = useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => current,
  )
  return { t, lang, speechLang: LANGUAGES.find((l) => l.id === lang)?.speech || 'en-IN' }
}
