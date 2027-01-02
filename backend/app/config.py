"""Application settings, loaded from environment variables and backend/.env."""
import os
from functools import cached_property
from pathlib import Path

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
DATA_DIR = Path("/tmp/autopilot") if os.environ.get("VERCEL") else BACKEND_DIR / "data"  # Vercel: only /tmp is writable

PLACEHOLDER_KEYS = {"", "change-me", "replace-with-a-long-random-secret"}
SQLITE_PREFIX = "sqlite:///"


def _csv(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


def _anchor(path: str) -> Path:
    """Relative paths in settings/.env mean "relative to backend/", never to whatever folder the server
    happened to be started from (otherwise the sandbox and database silently move around)."""
    p = Path(path).expanduser()
    return (p if p.is_absolute() else BACKEND_DIR / p).resolve()


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    app_name: str = "Autopilot"
    app_version: str = "2.4.2"
    environment: str = "development"  # development | production

    # --- Security -----------------------------------------------------------
    # Signing key for access tokens. Generate: python -c "import secrets; print(secrets.token_urlsafe(48))"
    jwt_secret: str = ""
    access_token_minutes: int = 15
    refresh_token_days: int = 14
    allow_registration: bool = True  # the first account created becomes admin
    allow_guests: bool = False  # "Continue without an account": private, temporary accounts (security/guests.py)
    # With a code set, the first account (the owner) needs it, so a stranger cannot claim a new public server.
    owner_setup_code: str = ""
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080,http://127.0.0.1:4173,app://copilot"
    rate_limit_per_minute: int = 30
    auth_rate_limit_per_minute: int = 10

    # --- Storage ------------------------------------------------------------
    database_url: str = f"sqlite:///{(DATA_DIR / 'copilot.db').as_posix()}"
    workspace_dir: str = str(DATA_DIR / "workspace")

    # --- Language model -----------------------------------------------------
    # demo      : no model; the orchestration pipeline runs with transparent placeholder output
    # openai    : any OpenAI-compatible endpoint (OpenAI, Ollama, LM Studio, vLLM, Groq, OpenRouter...)
    # anthropic : Anthropic Messages API
    llm_provider: str = "demo"
    llm_base_url: str = "http://localhost:11434/v1"
    llm_api_key: str = ""
    llm_model: str = "llama3.1"
    llm_temperature: float = 0.3
    # Extra models users may pick in the AI Chat (comma-separated names on the same provider), e.g.
    # "gpt-4o-mini,gpt-4o". With Ollama the installed models are offered automatically.
    llm_model_choices: str = ""
    llm_max_tokens: int = 2048
    llm_timeout_seconds: float = 120
    # a model that has not said a word after this long gets company from the next one, and the first to speak answers
    llm_patience_seconds: float = 6  # the everyday model (0 = wait for it to fail)
    llm_strong_patience_seconds: float = 12  # the strong model, which thinks before it speaks
    llm_max_retries: int = 2  # retries on 429 / 5xx / network errors, with backoff
    # Optional fallback model, used when the primary provider fails (e.g. cloud primary, local Ollama fallback)
    llm_fallback_provider: str = ""  # "" disables | openai | anthropic
    llm_fallback_base_url: str = ""
    llm_fallback_api_key: str = ""
    llm_fallback_model: str = ""
    # Strong model for hard requests (complex reasoning, code, maths, long multi-step work). Simple chat stays on
    # LLM_MODEL, which is faster. Empty = automatic: gemini-4-helium on Gemini, otherwise no routing. "off" disables.
    # When the strong model is busy or over its limit, the request falls back to LLM_MODEL (then LLM_FALLBACK_MODEL).
    llm_model_strong: str = ""
    llm_strong_reasoning_effort: str = "high"  # Gemini "thinking" budget on the strong model: none|low|medium|high
    llm_smart_routing: bool = True  # pick the strong model by itself when the AI Chat user has not chosen a model
    # Cost estimate per 1K tokens in your currency (0 = not tracked). Check your provider's current pricing.
    llm_cost_input_per_1k: float = 0.0
    llm_cost_output_per_1k: float = 0.0

    # --- Embeddings (semantic search). OpenAI-compatible /embeddings endpoint; "" = keyword search only.
    # Ollama: EMBEDDING_MODEL=nomic-embed-text (ollama pull nomic-embed-text), base URL http://localhost:11434/v1
    embedding_model: str = ""
    embedding_base_url: str = ""  # defaults to LLM_BASE_URL
    embedding_api_key: str = ""  # defaults to LLM_API_KEY
    upload_max_mb: int = 10
    nexora_max_upload_mb: int = 1024

    # --- Agent runtime ------------------------------------------------------
    max_plan_steps: int = 4
    max_tool_iterations: int = 6
    max_parallel_agents: int = 3  # specialist agents working at the same time inside one request
    enable_qa_review: bool = True  # QA reviewer checks multi-agent results before synthesis
    history_messages: int = 12
    # Comma-separated tool names that may run WITHOUT human approval even though
    # they are approval-gated by default (e.g. "run_python" inside a container).
    auto_approve_tools: str = ""
    python_exec_timeout_seconds: int = 20

    # --- Concurrent job execution ------------------------------------------
    job_max_concurrency: int = 3  # jobs running at the same time (per API process)
    job_max_attempts: int = 2
    job_timeout_seconds: int = 900
    cron_secret: str = ""  # lets the schedule wake a serverless copy: GET /api/cron/tick (empty = off)
    workflow_scheduler_seconds: int = 30  # how often scheduled workflows are checked (0 = off)

    # --- Web tools ----------------------------------------------------------
    web_allowed_domains: str = ""  # empty = any public host (private networks are always blocked)
    search_provider: str = "duckduckgo"  # duckduckgo | tavily | none
    tavily_api_key: str = ""
    # Weather tool (Open-Meteo): free for non-commercial use; commercial use needs an Open-Meteo API key
    weather_enabled: bool = True
    open_meteo_api_key: str = ""

    # --- Account verification and one-time codes (OTP) -----------------------
    # auto = email verification is required whenever an email channel exists (Brevo, SMTP, or the dev console)
    require_verification: str = "auto"  # auto | true | false
    otp_length: int = 6
    otp_ttl_seconds: int = 600
    otp_max_attempts: int = 5
    otp_resend_seconds: int = 60
    otp_max_sends_per_hour: int = 5  # per destination (email address / phone number)
    # Email codes: smtp (needs SMTP_*), brevo, console (development only: code goes to the server log), none
    email_otp_provider: str = "auto"  # auto | smtp | brevo | console | none
    default_country_code: str = ""  # e.g. +91: lets users type 10-digit local numbers
    public_api_url: str = ""  # public https URL of this API, for provider delivery-status webhooks
    # SMS: twilio | msg91 | "" (disabled)
    sms_provider: str = ""
    twilio_account_sid: str = ""
    twilio_auth_token: str = ""
    twilio_from_number: str = ""  # or use a Messaging Service:
    twilio_messaging_service_sid: str = ""
    msg91_auth_key: str = ""
    msg91_otp_template_id: str = ""
    # WhatsApp Business Cloud API (Meta). Needs an approved AUTHENTICATION template with one {{1}} code variable.
    whatsapp_token: str = ""
    whatsapp_phone_number_id: str = ""
    whatsapp_otp_template: str = ""
    whatsapp_template_language: str = "en_US"
    whatsapp_otp_copy_button: bool = True  # authentication templates have a copy-code button
    whatsapp_api_version: str = "v21.0"
    # speech-to-text for WhatsApp voice notes: any OpenAI-compatible /audio/transcriptions endpoint
    # (OpenAI whisper-1, Groq whisper-large-v3 ...). Empty = voice notes are stored, marked "awaiting STT".
    stt_api_url: str = ""  # e.g. https://api.openai.com/v1
    stt_api_key: str = ""
    stt_model: str = "whisper-1"
    whatsapp_app_secret: str = ""  # verifies webhook signatures
    whatsapp_verify_token: str = ""  # webhook subscription handshake

    # --- Customer support voice calls (Twilio Programmable Voice) -------------
    # Uses TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN above, a voice-capable number and an https PUBLIC_API_URL.
    twilio_voice_number: str = ""  # defaults to TWILIO_FROM_NUMBER
    voice_en: str = "Google.en-IN-Neural2-A"  # any Twilio <Say> voice, e.g. Polly.Kajal-Neural
    voice_hi: str = "Google.hi-IN-Neural2-A"
    support_worker_seconds: int = 30  # scheduled calls, retries and follow-ups (0 = off)

    # --- Sign in with Google (OpenID Connect) ---------------------------------
    # Create an OAuth client (type "Web application") in Google Cloud Console > APIs & Services > Credentials.
    # Authorised redirect URI: <PUBLIC_API_URL>/api/auth/oauth/google/callback
    google_client_id: str = ""
    google_client_secret: str = ""
    oauth_redirect_base: str = ""  # defaults to PUBLIC_API_URL (the API's public base URL)
    alexa_skill_id: str = ""  # ALEXA_SKILL_ID from the Alexa Developer Console

    # --- Social media studio ----------------------------------------------------
    # Accounts are connected with tokens from each platform's developer portal (stored encrypted).
    social_worker_seconds: int = 60  # scheduled publishing, verification retries, metrics refresh (0 = off)
    life_worker_seconds: int = 60  # My Life routine, bill and important-date reminders (0 = off)
    crm_worker_seconds: int = 60  # CRM SLA breaches, no-reply follow-ups, task reminders, daily summary (0 = off)

    # --- Cyber Command (authorized security testing) ---------------------------
    # Loopback targets (this machine) are auto-authorized only when this is on. Turn it OFF on a shared/hosted
    # server, otherwise users could probe the server's own internal ports.
    # --- JARVIS (local-first assistant) ----------------------------------------
    jarvis_ollama_url: str = "http://127.0.0.1:11434"  # local engine; JARVIS prefers it when it is running
    # Model per kind of task on the cloud engine (jarvis/mind.py); empty = the main LLM_MODEL. Example for Gemini:
    # JARVIS_MODEL_FAST=gemini-flash-lite-latest, JARVIS_MODEL_REASONING=gemini-2.5-pro
    jarvis_model_fast: str = ""
    jarvis_model_reasoning: str = ""
    jarvis_model_coding: str = ""
    jarvis_model_research: str = ""
    jarvis_worker_seconds: int = 60  # monitors and the scheduled briefing (0 = off)
    # Computer control (open allow-listed apps, list/search your folders, organize Downloads with undo). Off by
    # default; even when on it only answers requests from this same machine (loopback), never a hosted server's users.
    jarvis_allow_computer_control: bool = False
    # PC Intelligence (read-only: hardware, live load, apps, startup, errors, history). Only answers this same machine
    # and switches itself off on hosted servers (Render, Heroku, Cloud Run, Vercel), so it never describes a server.
    jarvis_pc_insight: bool = True
    jarvis_pc_sample_seconds: int = 60  # one history sample per minute for the trend charts (0 = off)
    # Desktop agents run from Autopilot's Jiwa and Freefall pages (only with computer control on, only for this
    # machine). Empty = the folders they were cloned to under your user folder (~/jiwa, ~/freefall).
    jiwa_dir: str = ""
    jiwa_flow_seconds: int = 20  # checks for scheduled Jiwa workflows, on this PC only (0 = off)
    freefall_dir: str = ""

    # --- Creator Studio -----------------------------------------------------
    # Optional YouTube Data API v3 key (Google Cloud console, "YouTube Data API v3", API key). With it the
    # opportunity score also measures competition and originality from recent uploads. Without it those two
    # criteria are marked unknown. Each topic checked costs ~101 of the default 10,000 daily quota units.
    youtube_api_key: str = ""
    creator_daily: bool = True  # daily opportunity report for users who set a niche (JARVIS worker)

    # ALTRON mailbox: your Gmail (or any IMAP/SMTP mailbox) through an app password — Google Account > Security >
    # 2-Step Verification > App passwords. Only the sign-in emails in JARVIS_MAIL_OWNERS (default: the mailbox address
    # itself) may read it or send from it, so other users of a hosted server never see your mail. Replies are only
    # sent after you approve the final text.
    jarvis_mail_address: str = ""
    jarvis_mail_app_password: str = ""
    jarvis_mail_owners: str = ""  # comma-separated Autopilot sign-in emails allowed to use the mailbox
    jarvis_mail_imap_host: str = "imap.gmail.com"
    jarvis_mail_smtp_host: str = "smtp.gmail.com"
    # AI Autopilot: may generated projects' commands (tests, builds, installs) run on this server? Only roles with
    # autopilot.exec ever run them; false = static checks only for everyone.
    autopilot_exec: bool = True
    # Files the Autopilot builder drafts at the same time (model calls in parallel; 1 = one by one).
    autopilot_parallel_files: int = 3
    cyber_allow_local_targets: bool = True
    cyber_max_concurrent: int = 3  # assessments running at once per installation
    cyber_lab_runtime: str = "docker"  # container CLI used for practice labs (labs need it installed)
    social_video_max_mb: int = 300  # largest video a person may upload to the social studio
    social_max_retries: int = 3  # automatic retries for failures that are safe to retry
    meta_graph_version: str = "v23.0"  # Facebook / Instagram Graph API version
    linkedin_api_version: str = ""  # YYYYMM; empty = two months ago (LinkedIn supports roughly a year back)
    x_client_id: str = ""  # X OAuth 2.0 client, needed only to refresh expired X tokens automatically
    x_client_secret: str = ""
    pinterest_client_id: str = ""  # Pinterest app, needed only to refresh expired Pinterest tokens
    pinterest_client_secret: str = ""

    # --- Travel & bookings ------------------------------------------------------
    # Flights (and hotels with Duffel Stays access) book through Duffel, a licensed travel API. A test token
    # (duffel_test_...) books against Duffel's sandbox airline; a live token makes real, paid bookings.
    duffel_access_token: str = ""
    travel_http_user_agent: str = "AAMIR-AI-travel/1.0 (self-hosted travel assistant)"  # OSM, Wikivoyage policies

    # --- Multi-factor authentication ------------------------------------------
    mfa_attempts_per_minute: int = 5  # per account, on top of the per-IP sign-in limit

    # --- MCP (Model Context Protocol) client connections ---------------------
    # stdio servers start a local process, so only admins can add them and only allow-listed launchers run.
    # MCP_ALLOW_STDIO unset = allowed in development, blocked in production unless explicitly enabled.
    mcp_allow_stdio: bool | None = None
    mcp_allowed_commands: str = "npx,uvx,uv,node,python,python3,py,docker,deno,bunx"
    mcp_health_interval_seconds: int = 300  # background health checks of enabled servers (0 = off)
    # Key for encrypting stored secrets (MCP env vars / headers). Defaults to a key derived from JWT_SECRET.
    secrets_key: str = ""

    # --- Email (send_email tool, always approval-gated) ---------------------
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_use_tls: bool = True
    # Brevo (brevo.com) sends over HTTPS, for hosts that block SMTP (Render's free plan). SMTP_FROM is the sender.
    brevo_api_key: str = ""

    @model_validator(mode="after")
    def _gemini_from_key(self):
        """A Google AI key with no provider settings means Gemini: on a host where only LLM_API_KEY was added (the
        one secret), the model works without also setting LLM_PROVIDER / LLM_BASE_URL / LLM_MODEL. An explicit
        LLM_PROVIDER (including "demo") is always respected."""
        if "llm_provider" in self.model_fields_set or not self.llm_api_key.strip().startswith("AIza"):
            return self
        self.llm_provider = "openai"
        if "llm_base_url" not in self.model_fields_set:
            self.llm_base_url = GEMINI_BASE_URL
        if "llm_model" not in self.model_fields_set:
            self.llm_model = "gemini-2.5-flash"
        if not self.llm_model_choices:
            self.llm_model_choices = "gemini-2.5-flash,gemini-flash-lite-latest"
        if not self.llm_fallback_provider:
            self.llm_fallback_provider, self.llm_fallback_model = "openai", "gemini-flash-lite-latest"
        return self

    @field_validator("workspace_dir")
    @classmethod
    def _anchor_workspace(cls, value: str) -> str:
        return str(_anchor(value or str(DATA_DIR / "workspace")))

    @field_validator("database_url")
    @classmethod
    def _anchor_sqlite_file(cls, value: str) -> str:
        if value.startswith(SQLITE_PREFIX):
            file = value[len(SQLITE_PREFIX):]
            if file and file != ":memory:" and not file.startswith("file:"):
                return SQLITE_PREFIX + _anchor(file).as_posix()
        return value

    @cached_property
    def cors_origin_list(self) -> list[str]:
        return _csv(self.cors_origins)

    @cached_property
    def auto_approve_set(self) -> set[str]:
        return set(_csv(self.auto_approve_tools))

    @cached_property
    def web_allowed_domain_list(self) -> list[str]:
        return [d.lower() for d in _csv(self.web_allowed_domains)]

    @property
    def mcp_stdio_allowed(self) -> bool:
        return self.mcp_allow_stdio if self.mcp_allow_stdio is not None else self.environment != "production"

    @cached_property
    def mcp_allowed_command_set(self) -> set[str]:
        return {c.lower() for c in _csv(self.mcp_allowed_commands)}

    @property
    def auth_configured(self) -> bool:
        return self.jwt_secret not in PLACEHOLDER_KEYS and len(self.jwt_secret) >= 32

    @property
    def workspace_path(self) -> Path:
        path = Path(self.workspace_dir)
        path.mkdir(parents=True, exist_ok=True)
        return path


settings = Settings()
