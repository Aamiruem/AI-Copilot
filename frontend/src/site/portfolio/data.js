// Centralized portfolio data: the profile, categories and every project shown on /projects.
// Facts come from the author's own repositories (README files), live demos and published portfolio
// (aamir-hussain-azad.vercel.app). Nothing here is a placeholder: a link appears only when it exists, and a
// section of a project page appears only when it has real content.

const GH = 'https://github.com/Aamiruem'

export const PROFILE = {
  name: 'Aamir Hussain Azad',
  short: 'Aamir',
  role: 'AI/ML Engineer & Full-Stack Developer',
  location: 'Gurugram, Haryana, India',
  intro:
    'I am an AI/ML Engineer and Full-Stack Developer passionate about building intelligent, scalable, and impactful technology solutions.',
  about:
    'I am an AI/ML Engineer and Full-Stack Developer focused on developing practical software, intelligent applications, machine learning solutions, and data-driven systems.',
  current: 'AI/ML Engineer · Root Developers, Gurugram',
  experience: [
    {
      role: 'AI/ML Engineer',
      org: 'Root Developers, Gurugram',
      text: 'Object detection, image generation and crop yield prediction models, shipped inside full-stack web apps.',
    },
    {
      role: 'Data Analyst (2 years)',
      org: 'Delta 360 Services',
      text: 'Data cleaning, SQL and Pandas analysis, Excel and Power BI dashboards that teams used for decisions.',
    },
    {
      role: 'Web Development Intern',
      org: 'OctaNet',
      text: 'Responsive pages, HubSpot forms and Mautic CRM integrations; improved the site’s web-performance score.',
    },
  ],
  education: [
    {
      title: 'B.Tech, Computer Science & Engineering (AI & ML)',
      org: 'University of Engineering and Management, Jaipur',
      when: '2020 – 2024',
      note: 'CGPA 8.6 / 10 · Major project: Crop Yield Prediction System',
    },
    { title: 'NPTEL — Python for Data Science', org: 'IIT Madras', when: '2022', note: 'Elite + Silver' },
    { title: 'NPTEL — Programming in Java', org: 'IIT Kharagpur', when: '2023', note: 'Certified' },
    { title: 'NPTEL — The Joy of Computing Using Python', org: 'IIT Kanpur', when: '2022', note: 'Certified' },
  ],
  interests: ['Machine learning', 'Generative AI & RAG', 'AI agents', 'Data science', 'Full-stack development'],
  approach: [
    ['Understand', 'Define the real problem and what success looks like.'],
    ['Build', 'Prepare the data and create the working solution.'],
    ['Evaluate', 'Test results honestly with suitable metrics.'],
    ['Explain', 'Turn the output into clear visuals and decisions.'],
  ],
  githubUser: 'Aamiruem',
  links: {
    github: GH,
    linkedin: 'https://www.linkedin.com/in/aamir-hussain-azad-62623924b',
    resume: 'https://aamir-hussain-azad.vercel.app/resume/',
    portfolio: 'https://aamir-hussain-azad.vercel.app',
    leetcode: 'https://leetcode.com/u/Aamiruem/',
    email: 'aamirhussainazad786@gmail.com',
    whatsapp: '919931879953',
  },
  avatar: '/images/projects/aamir-hussain-azad.webp',
}

export const CATEGORIES = [
  { id: 'all', label: 'All Projects' },
  { id: 'ai', label: 'Artificial Intelligence' },
  { id: 'ml', label: 'Machine Learning' },
  { id: 'data-science', label: 'Data Science' },
  { id: 'analytics', label: 'Data Analytics' },
  { id: 'fullstack', label: 'Full-Stack Development' },
  { id: 'web', label: 'Web Applications' },
  { id: 'automation', label: 'Automation' },
  { id: 'genai', label: 'Generative AI' },
  { id: 'dashboards', label: 'Dashboards' },
]
export const categoryLabel = (id) => CATEGORIES.find((c) => c.id === id)?.label || id

// Status labels are the author's own: Live = deployed and usable, Completed = finished code, Prototype = a
// working proof of concept, In development = not finished yet.
export const STATUS = {
  live: { label: 'Live', tone: 'green' },
  completed: { label: 'Completed', tone: 'blue' },
  prototype: { label: 'Prototype', tone: 'amber' },
  building: { label: 'In development', tone: 'violet' },
}

const shot = (name) => `/images/projects/${name}`

export const PROJECTS = [
  {
    slug: 'crop-yield-prediction',
    title: 'Agricultural Production & Crop Yield Prediction',
    category: 'ml',
    categories: ['ml', 'ai', 'data-science', 'web'],
    status: 'live',
    featured: true,
    updated: '2026-11-14',
    cover: 'crop',
    summary:
      'An end-to-end machine-learning system that estimates crop yield from soil, weather, location, crop type and historical production, and turns it into planning insights.',
    tech: ['Python', 'NumPy', 'Pandas', 'Scikit-learn', 'TensorFlow', 'Keras', 'Matplotlib', 'Seaborn', 'Streamlit'],
    links: {
      demo: 'https://indian-crop-optimization-appuction-kqfhgqkn6wfg6qeb44efik.streamlit.app/',
      repo: `${GH}/Indian-Crop-Optimization-Production`,
      more: [
        ['Farm-service web app source', `${GH}/Agricultural-Production-Optimization`],
        ['First notebook version', `${GH}/Optimizing-Agricultural-Production`],
      ],
    },
    overview:
      'My B.Tech major project: a reusable ML pipeline that cleans agricultural records, engineers features, compares models and produces yield estimates with visual trends for crop and resource planning.',
    problem:
      'Yield planning is difficult when soil, rainfall, temperature and historical production data are considered separately.',
    objectives: [
      'Combine climate, soil, farm and history signals into one dataset.',
      'Predict yield with a model whose errors are measured and visible.',
      'Present results as decision-support charts, not raw numbers.',
    ],
    features: [
      'Missing-value treatment, duplicate checks, encoding, scaling and exploratory data analysis.',
      'Feature engineering that exposes relationships between climate, soil, crop selection and yield.',
      'Regression and neural-network model comparison with a clear evaluation workflow.',
      'Trend charts and a decision-support view for crop and resource planning.',
    ],
    architecture: ['Raw records', 'Clean + engineer features', 'Train & compare models', 'Predict yield', 'Visualize'],
    approach:
      'Inputs are crop, season, area, soil indicators, rainfall, temperature, location and previous production. Models are compared with MAE, RMSE, R², residual analysis and predicted-versus-actual plots.',
    results: [
      'Deployed as a live Streamlit app (Streamlit apps sleep when idle — wake it with one click).',
      'Model quality reported with MAE, RMSE and R² plus residual and actual-vs-predicted charts.',
    ],
    challenges: [
      [
        'Signals live in different tables and units.',
        'One cleaning + feature-engineering pipeline that every model shares.',
      ],
      ['Choosing a model fairly.', 'Same splits and metrics for every regression and neural-network candidate.'],
    ],
    gallery: [],
  },
  {
    slug: 'mental-health-score',
    title: 'Mental Health Score Prediction System',
    subtitle: 'Mansik Santulan',
    category: 'ml',
    categories: ['ml', 'ai', 'data-science', 'dashboards'],
    status: 'live',
    featured: true,
    updated: '2026-07-26',
    cover: 'mind',
    thumb: 'mansik',
    summary:
      'Student wellness analytics: predicts a mental-health score from 0 to 10 from daily habits — screen time, phone unlocks, study hours, activity, sleep and stress.',
    tech: ['Python', 'FastAPI', 'Streamlit', 'Pandas', 'Plotly', 'Scikit-learn'],
    links: {
      demo: 'https://mansik-santulan-scores-1.onrender.com',
      repo: `${GH}/Mansik-Santulan-Scores`,
      more: [['Earlier version', `${GH}/Mansik-Santulan-Score`]],
    },
    overview:
      'Mansik Santulan (“mental balance”), published as Mental Health Signal: a quick read on how habits, screen time and stress are trending, modelled from a student’s daily rhythm.',
    problem:
      'Students rarely connect screen time, sleep, study load and stress, so it is hard to notice when their balance is slipping.',
    objectives: [
      'Turn a short habits form into a single, understandable score.',
      'Train a regression model on student wellness data.',
      'Present the prediction clearly, as a signal rather than a diagnosis.',
    ],
    features: [
      'Profile inputs: age, gender, country and academic level.',
      'Digital habits: most-used platform, purpose, daily screen time and phone unlocks.',
      'Lifestyle and stress: study hours, physical activity and sleep per night.',
      'Predicted mental-health score from 0 to 10 shown on a gauge.',
    ],
    architecture: ['Habits form', 'Preprocessing', 'Regression model', 'Score 0–10', 'Gauge'],
    approach:
      'Data preprocessing (encoding, scaling) feeds a predictive model served behind the web form; the result is shown on a score gauge.',
    results: ['Deployed live on Render (the free host may take a moment to wake up).'],
    note: 'A self-awareness tool, not a medical diagnosis.',
    gallery: [[shot('mansik.webp'), 'Live app: Mental Health Signal']],
  },
  {
    slug: 'rag-chatbot',
    title: 'AI Chatbot with RAG',
    category: 'genai',
    categories: ['genai', 'ai', 'web'],
    status: 'prototype',
    featured: true,
    updated: '2026-10-01',
    cover: 'rag',
    summary:
      'A conversational assistant that retrieves verified passages from a curated document store before answering, so every reply is grounded in real sources.',
    tech: ['Python', 'LangChain', 'Hugging Face', 'FAISS', 'Sentence Transformers', 'React', 'Flask'],
    links: { demo: 'https://aamir-hussain-azad.vercel.app/codehub/' },
    overview:
      'Retrieval-Augmented Generation over my portfolio documents, project files and résumé: ask it about my projects, skills or experience and it answers from those sources.',
    problem: 'A plain LLM answers confidently even when it does not know, and cannot cite where an answer came from.',
    objectives: [
      'Ground every answer in retrieved passages.',
      'Show which documents an answer used.',
      'Keep the knowledge base easy to update.',
    ],
    features: [
      'Documents chunked into vector embeddings with Sentence Transformers.',
      'Top-k passages matched with FAISS cosine-similarity search.',
      'Retrieved context injected into the LLM prompt alongside the question.',
      'Grounded, source-cited answers streamed to a React chat interface.',
    ],
    architecture: ['Ingest docs', 'Embed (Sentence Transformers)', 'Retrieve (FAISS)', 'Augment prompt', 'Generate'],
    approach: 'Classic RAG pipeline: ingest → embed → retrieve → augment → generate, with sources shown under answers.',
    results: ['Connected to my portfolio as its knowledge source.'],
    challenges: [
      ['Hallucinated answers.', 'Answer only from retrieved context and show the sources used.'],
      ['Long documents exceed the prompt.', 'Chunk documents and retrieve only the top-k relevant passages.'],
    ],
    gallery: [[shot('codehub.webp'), 'Aamir CodeHub — the knowledge hub the chatbot is connected to']],
  },
  {
    slug: 'retail-sales-insights',
    title: 'Retail Sales & Customer Insights Dashboard',
    category: 'analytics',
    categories: ['analytics', 'dashboards', 'data-science'],
    status: 'live',
    featured: true,
    updated: '2026-11-02',
    cover: 'retail',
    summary:
      'A retail analytics dashboard that tracks sales trends and customer behaviour side by side — revenue movement, order value and repeat-customer patterns.',
    tech: ['Power BI', 'SQL', 'Excel', 'Power Query', 'DAX', 'Python', 'Pandas', 'Plotly', 'Streamlit'],
    links: {
      demo: 'https://retail-sales-customer-fdug7zphhdjmvfoonctdkw.streamlit.app/',
      repo: `${GH}/Retail-sales-customer`,
    },
    overview:
      'Business-intelligence work on retail data: SQL and Power Query preparation, DAX measures and Power BI visuals, plus an interactive Streamlit version deployed on the web.',
    problem: 'Sales and customer data sit in separate reports, so revenue changes are hard to explain.',
    objectives: [
      'Track sales trends and key KPIs in one view.',
      'Segment customers and surface repeat-purchase patterns.',
      'Make the dashboard usable by non-technical teams.',
    ],
    features: [
      'Sales trends next to customer-segment breakdowns.',
      'KPIs such as total sales movement and average order value.',
      'Interactive filters and charts; deployed as a live web app.',
    ],
    architecture: ['Raw sales data', 'SQL / Power Query', 'DAX measures', 'Dashboard', 'Insights'],
    results: ['Live interactive dashboard on Streamlit Community Cloud (wakes with one click when idle).'],
    gallery: [],
  },
  {
    slug: 'zerodha-trading-platform',
    title: 'Zerodha Trading Platform (Clone)',
    category: 'fullstack',
    categories: ['fullstack', 'web', 'dashboards'],
    status: 'completed',
    featured: true,
    updated: '2025-04-03',
    cover: 'trading',
    summary:
      'A trading-platform clone with authentication and a dashboard-style interface for holdings, positions and orders, built to practise real-world full-stack patterns.',
    tech: ['React', 'JavaScript', 'Node.js', 'Express', 'MongoDB'],
    links: {
      repo: `${GH}/Zerodha-Clone`,
      more: [['Course version', `${GH}/Apna-College-Zerodha-Clone`]],
    },
    overview:
      'A learning clone of a stock-broking web app: landing site plus a trading dashboard, built end to end with the MERN stack.',
    problem: 'Practise how a real financial dashboard connects UI, authentication, APIs and a database.',
    features: [
      'Dashboard-style interface built from reusable React components.',
      'Authentication and application data through backend APIs.',
      'Routing, state and database flow across the full stack.',
    ],
    architecture: ['React dashboard', 'Express REST API', 'MongoDB'],
    note: 'Educational clone; Zerodha is a trademark of its owner and this project is not affiliated with it.',
    gallery: [],
  },
  {
    slug: 'zoom-video-conferencing',
    title: 'Zoom Clone — Video Conferencing App',
    category: 'fullstack',
    categories: ['fullstack', 'web'],
    status: 'completed',
    featured: true,
    updated: '2025-10-12',
    cover: 'video',
    summary:
      'Real-time video conferencing with multi-participant rooms, in-call chat and mic/camera controls, using WebRTC and Socket.IO signalling.',
    tech: ['Node.js', 'Express', 'Socket.IO', 'WebRTC', 'JavaScript', 'HTML/CSS'],
    links: { repo: `${GH}/ApnaCollegeZoomClone` },
    overview:
      'A meeting app where people create or join a room by ID and talk peer to peer, with chat and media controls.',
    problem: 'Learn how real-time media and signalling work in the browser without a third-party meeting SDK.',
    features: [
      'Peer-to-peer video and audio via WebRTC with Socket.IO signalling.',
      'Room creation, joining by meeting ID and participant management.',
      'Live in-call chat, mute and camera-off toggles.',
    ],
    architecture: ['Browser (WebRTC)', 'Socket.IO signalling server', 'Peer-to-peer media'],
    note: 'Educational clone built in the Apna College curriculum; not affiliated with Zoom.',
    gallery: [],
  },
  {
    slug: 'real-estate-price-prediction',
    title: 'Real Estate Price Prediction',
    subtitle: 'EstateIQ',
    category: 'ml',
    categories: ['ml', 'ai', 'fullstack', 'web'],
    status: 'completed',
    featured: true,
    updated: '2026-10-21',
    cover: 'estate',
    summary:
      'Enter a property’s city, locality, size, rooms, floor, age and amenities to get an estimated price and the features that drove it — behind a secure login.',
    tech: ['Python', 'Scikit-learn', 'FastAPI', 'PostgreSQL', 'React', 'Vite', 'JWT', 'Docker'],
    links: { repo: `${GH}/Real-Estate-Price-Predictor` },
    overview:
      'A full-stack ML product: a scikit-learn pricing model served by FastAPI, a React property form, and authenticated accounts on PostgreSQL.',
    problem: 'Property prices depend on many interacting factors, and buyers rarely see why a price is what it is.',
    features: [
      'scikit-learn pipeline: imputation, one-hot encoding and a Random Forest regressor.',
      'Price estimate plus the feature importances that drove it.',
      'Valid cities and localities load from the API, so only supported inputs can be chosen.',
      'Sign-up and login with PostgreSQL and HttpOnly JWT access/refresh cookies.',
      'Docker Compose setup; a RAG/GenAI module is part of the backend.',
    ],
    architecture: ['React form', 'FastAPI + JWT', 'Random Forest pipeline', 'Price + drivers'],
    approach: 'Model evaluated with MAE, RMSE and R² before it is served.',
    challenges: [
      ['Users typing unsupported locations.', 'Locations come from the API, so the form only offers known values.'],
      ['Token theft through XSS.', 'Tokens live in HttpOnly cookies, never in local storage.'],
    ],
    gallery: [],
  },
  {
    slug: 'neurocity-ai',
    title: 'NeuroCity AI',
    category: 'ai',
    categories: ['ai', 'genai', 'data-science', 'automation'],
    status: 'building',
    featured: true,
    updated: '2026-12-01',
    cover: 'city',
    summary:
      'An AI/ML project combining generative AI, data science and AI agents for intelligent automation. Currently in development.',
    tech: ['Python', 'Generative AI', 'AI Agents', 'Data Science', 'Machine Learning'],
    links: {},
    overview:
      'NeuroCity AI brings together AI agents, generative AI and data science for intelligent automation. The case study, repository and demo will be published when the project is ready.',
    gallery: [],
  },
  {
    slug: 'arvixa-ecommerce',
    title: 'Arvixa E-Commerce Platform',
    category: 'fullstack',
    categories: ['fullstack', 'web', 'ml', 'ai', 'genai'],
    status: 'live',
    featured: true,
    updated: '2026-11-27',
    cover: 'shop',
    thumb: 'arvixa',
    summary:
      'A multi-seller marketplace: shoppers search, add to cart and pay; sellers manage products and orders in a Seller Hub with sales forecasts and ML insights.',
    tech: ['React', 'FastAPI', 'PostgreSQL', 'MongoDB', 'Scikit-learn', 'XGBoost', 'Razorpay', 'Docker', 'AWS'],
    links: { demo: 'https://arvixa-store.vercel.app', repo: `${GH}/Shopping-Cart` },
    overview:
      'A React storefront, a Python FastAPI API on PostgreSQL + MongoDB, a seller hub, and an analytics + machine-learning layer that helps sellers sell more and shoppers get faster support.',
    problem: 'Small sellers need a store, order management and data insights without stitching many tools together.',
    features: [
      'Search with suggestions, filters, 360° product view, cart, wishlist and order tracking.',
      '4-step checkout with Razorpay (UPI, cards, net banking) verified server-side, or cash on delivery.',
      'Seller Hub: product CRUD with photos and video, bulk edits, fulfilment, earnings and CSV exports.',
      'ML on the shop’s own data: 30-day sales forecast, best-seller prediction, RFM + K-Means segments, churn.',
      'AI assistant with RAG answers; support tickets triaged by an ML classifier.',
    ],
    architecture: ['React storefront', 'FastAPI API', 'PostgreSQL + MongoDB', 'ML & AI service'],
    approach:
      'Docker Compose locally; AWS templates (CloudFront, S3, ECS Fargate, RDS) and GitHub Actions CI that tests against real databases.',
    results: ['Storefront deployed live on Vercel.'],
    challenges: [
      [
        'Orders need transactions; the catalog needs flexible documents.',
        'PostgreSQL for users, orders and tickets; MongoDB for catalog, carts and behaviour events.',
      ],
      ['Payments must not be trusted from the browser.', 'Razorpay payments are verified on the server.'],
    ],
    gallery: [[shot('arvixa.webp'), 'Live storefront']],
  },
  {
    slug: 'jarvis-ai-assistant',
    title: 'JARVIS AI Assistant',
    category: 'automation',
    categories: ['automation', 'ai', 'genai', 'fullstack'],
    status: 'live',
    featured: true,
    updated: '2026-12-02',
    cover: 'jarvis',
    summary:
      'A voice-first AI assistant with wake word, neural voice, memory, research agents, vision and safe computer control — built on Python FastAPI and React.',
    tech: ['Python', 'FastAPI', 'React', 'AI Agents', 'Ollama', 'Web Speech API', 'MediaPipe', 'Node.js', 'MongoDB'],
    links: {
      demo: 'https://ai-copilot-7jkj.vercel.app',
      repo: `${GH}/AI-Copilot`,
      more: [['AZARVIS (MERN + FastAPI version)', `${GH}/Aamir-Jarvis-Assistant`]],
    },
    overview:
      'JARVIS is the assistant inside my Autopilot platform: it listens, speaks with a neural voice, remembers what you approve, runs research and monitoring agents, sees through the camera, and can organize files on your own PC only when you allow it.',
    problem: 'Most assistants are cloud-only, forget context, and either cannot act or act without asking.',
    objectives: [
      'Run local-first (Ollama) with cloud models as an option.',
      'Talk hands-free with a natural, loud voice and barge-in.',
      'Act on the computer only behind explicit permission and undo.',
    ],
    features: [
      'Wake word, clap-to-wake and hands-free voice with neural text-to-speech.',
      'Long-term memory the user approves, plus knowledge-base grounding.',
      'Digest, deep-research and monitor agents; parallel multi-task commands.',
      'Vision: camera gestures and on-screen text reading (OCR).',
      'Computer control (organize Downloads) with preview, confirm and undo — off by default.',
      'Presentation maker that writes real .pptx files.',
    ],
    architecture: ['Voice / text', 'Intent + skills', 'Agents & tools', 'LLM (local or cloud)', 'Speak + act'],
    approach:
      'Local-first routing with telemetry, a 👍/👎 learning loop and instruction-only skills. The separate AZARVIS repo explores the same idea on MERN + FastAPI with RAG, MCP and computer vision.',
    results: ['Live inside the Autopilot web app (sign-up required).'],
    challenges: [
      [
        'A loud assistant hears itself and interrupts.',
        'Barge-in is wake-word / “stop” gated so its own voice cannot trigger it.',
      ],
      [
        'Acting on a PC is risky.',
        'Gated by a server flag and loopback only; preview → confirm → move, with an undo journal; never deletes.',
      ],
    ],
    gallery: [
      ['/images/voice-assistant.webp', 'JARVIS voice assistant'],
      ['/images/command-hub.webp', 'Command hub'],
    ],
  },
  {
    slug: 'autopilot-ai-platform',
    title: 'Autopilot — Multi-Agent AI Platform',
    category: 'ai',
    categories: ['ai', 'genai', 'automation', 'fullstack', 'web', 'dashboards'],
    status: 'live',
    featured: false,
    updated: '2026-12-03',
    cover: 'agents',
    thumb: 'autopilot',
    summary:
      'A multi-agent AI platform: describe a problem and specialist agents plan it, do the work, verify the result and ask before anything risky.',
    tech: ['Python', 'FastAPI', 'SQLAlchemy', 'React', 'Vite', 'RAG', 'AI Agents', 'Twilio', 'Docker'],
    links: { demo: 'https://ai-copilot-7jkj.vercel.app', repo: `${GH}/AI-Copilot` },
    overview:
      'One workspace with AI chat, a knowledge base (RAG), automation, an AI voice call agent for customer support and sales, JARVIS, and security, travel and social-media modules.',
    features: [
      'Multi-agent orchestrator with approvals for sensitive actions.',
      'Knowledge base with document upload and grounded answers.',
      'AI call agent on Twilio: inbound/outbound calls, transcripts, human handover.',
      'Role-based access, MFA, audit log and a public website with blog and contact inbox.',
    ],
    architecture: ['React app', 'FastAPI', 'Agents + tools', 'SQL database', 'LLM providers'],
    results: ['Frontend live on Vercel, API on Render.'],
    gallery: [
      ['/images/agentic-orchestration.webp', 'Agent orchestration'],
      ['/images/voice-call-center.webp', 'AI call center'],
      ['/images/knowledge-rag.webp', 'Knowledge base (RAG)'],
      [shot('autopilot.webp'), 'Public website'],
    ],
  },
  {
    slug: 'airbnb-clone',
    title: 'WanderLust — Airbnb Clone',
    category: 'fullstack',
    categories: ['fullstack', 'web'],
    status: 'completed',
    featured: false,
    updated: '2024-12-15',
    cover: 'stay',
    summary:
      'A full-stack listings app with authentication, CRUD and a responsive booking-style interface backed by a REST API.',
    tech: ['Node.js', 'Express', 'MongoDB', 'JavaScript', 'EJS'],
    links: { repo: `${GH}/Airbnb-Clone-main` },
    features: [
      'Create, view, update and delete listings.',
      'Express APIs with MongoDB persistence.',
      'Responsive layouts and reusable components.',
    ],
    note: 'Educational clone; not affiliated with Airbnb.',
    gallery: [],
  },
  {
    slug: 'email-spam-classifier',
    title: 'Smart Email Spam Classifier',
    category: 'ml',
    categories: ['ml', 'ai'],
    status: 'prototype',
    featured: false,
    updated: '2025-10-22',
    cover: 'mail',
    summary:
      'Trains a text-classification model to detect spam, then serves live predictions through a small Flask web app.',
    tech: ['Python', 'Scikit-learn', 'TF-IDF', 'NLP', 'Flask'],
    links: { repo: `${GH}/EmailChecker` },
    features: [
      'Cleans and tokenizes email text before TF-IDF feature extraction.',
      'Compares Naive Bayes and SVM-style classifiers.',
      'Spam / ham prediction through a simple Flask interface.',
    ],
    architecture: ['Email text', 'Clean + tokenize', 'TF-IDF', 'Classifier', 'Spam / ham'],
    gallery: [],
  },
  {
    slug: 'professional-email-checker',
    title: 'Professional Email Checker',
    category: 'web',
    categories: ['web', 'automation'],
    status: 'completed',
    featured: false,
    updated: '2025-10-22',
    cover: 'check',
    summary:
      'Validates email addresses: syntax, domain existence, disposable-provider detection and MX records, with instant pass/fail feedback.',
    tech: ['JavaScript', 'Node.js', 'DNS lookup', 'HTML/CSS'],
    links: { repo: `${GH}/Professional-Email-Checker` },
    features: [
      'Validates format, domain and MX records in real time.',
      'Detects disposable / throwaway email providers.',
      'Responsive UI with colour-coded result badges.',
    ],
    gallery: [],
  },
]

export const getProject = (slug) => PROJECTS.find((p) => p.slug === slug)

// Category sections (section 8): which project categories each one gathers.
export const SECTIONS = [
  {
    id: 'ai-ml',
    title: 'AI & Machine Learning',
    text: 'Prediction systems, intelligent applications, NLP, generative AI and RAG.',
    match: ['ml', 'ai', 'genai'],
    tone: 'blue',
  },
  {
    id: 'data',
    title: 'Data Science & Analytics',
    text: 'Data analysis, business intelligence, interactive dashboards and predictive analytics.',
    match: ['data-science', 'analytics', 'dashboards'],
    tone: 'cyan',
  },
  {
    id: 'fullstack',
    title: 'Full-Stack Development',
    text: 'E-commerce, trading platforms, video conferencing, authentication and web apps.',
    match: ['fullstack'],
    tone: 'violet',
  },
  {
    id: 'agents',
    title: 'AI Agents & Automation',
    text: 'Intelligent agents, workflow automation, AI assistants and automated research.',
    match: ['automation'],
    tone: 'emerald',
  },
]

export const TECH_STACK = [
  ['Languages', ['Python', 'JavaScript', 'Java', 'SQL', 'HTML', 'CSS']],
  ['AI / ML', ['NumPy', 'Pandas', 'Scikit-learn', 'TensorFlow', 'Keras', 'PyTorch', 'OpenCV']],
  ['Generative AI', ['LLMs', 'RAG', 'LangChain', 'AI Agents', 'Vector Databases']],
  ['Full Stack', ['React', 'Node.js', 'Express', 'MongoDB', 'FastAPI']],
  ['Analytics', ['Power BI', 'Excel', 'Power Query', 'DAX', 'Matplotlib']],
]

/** Counts for the hero and statistics sections, computed from PROJECTS (never typed by hand). */
export function projectStats(list = PROJECTS) {
  const has = (p, ...ids) => ids.some((id) => p.categories.includes(id))
  return {
    total: list.length,
    aiml: list.filter((p) => has(p, 'ai', 'ml', 'genai')).length,
    fullstack: list.filter((p) => has(p, 'fullstack')).length,
    analytics: list.filter((p) => has(p, 'analytics', 'data-science', 'dashboards')).length,
    featured: list.filter((p) => p.featured).length,
    live: list.filter((p) => p.status === 'live').length,
    technologies: new Set(list.flatMap((p) => p.tech)).size,
  }
}

/** Search + filter + sort used by the discovery section (pure, so it is unit-tested). */
export function findProjects(list, { query = '', category = 'all', sort = 'latest' } = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const hay = (p) =>
    [
      p.title,
      p.subtitle,
      p.summary,
      p.overview,
      ...p.tech,
      ...p.categories.map(categoryLabel),
      STATUS[p.status]?.label,
      ...(p.features || []),
    ]
      .join(' ')
      .toLowerCase()
  let out = list.filter(
    (p) => (category === 'all' || p.categories.includes(category)) && words.every((w) => hay(p).includes(w)),
  )
  const by = {
    latest: (a, b) => b.updated.localeCompare(a.updated),
    featured: (a, b) => Number(b.featured) - Number(a.featured) || b.updated.localeCompare(a.updated),
    az: (a, b) => a.title.localeCompare(b.title),
    category: (a, b) =>
      categoryLabel(a.category).localeCompare(categoryLabel(b.category)) || a.title.localeCompare(b.title),
  }
  out = [...out].sort(by[sort] || by.latest)
  return out
}
