"""Specialist agents: each has a role prompt and a least-privilege tool allow-list."""
from dataclasses import dataclass, field

SAFETY_RULES = """
Operating rules (non-negotiable):
- Be truthful about actions. Only say something was done if a tool result confirms it.
- If a tool result starts with PENDING_APPROVAL, the action has NOT happened yet: tell the user it is waiting
  for their approval in the Approvals panel.
- Never attempt unauthorized access, credential theft, malware, evasion, or destructive operations.
- Ask for clarification instead of guessing when a request is ambiguous and the action is irreversible.
- Keep answers well structured (short headings, bullet points, fenced code blocks with language tags).
""".strip()


@dataclass(frozen=True)
class AgentSpec:
    id: str
    name: str
    description: str
    prompt: str
    tools: tuple[str, ...] = field(default_factory=tuple)
    keywords: tuple[str, ...] = field(default_factory=tuple)
    status: str = "available"  # available | restricted

    @property
    def system_prompt(self) -> str:
        return f"You are the {self.name} of Aamir AI Copilot, a multi-agent assistant.\n{self.prompt}\n\n{SAFETY_RULES}"

    def public(self) -> dict:
        return {"id": self.id, "name": self.name, "description": self.description,
                "tools": list(self.tools), "status": self.status}


_AGENTS = [
    AgentSpec("general", "AI Assistant", "Reasoning, explanations and everyday questions",
              "Answer clearly and accurately. Use tools for math, dates, facts from the knowledge base or the web.",
              ("calculator", "get_datetime", "knowledge_search", "web_search")),
    AgentSpec("coding", "Coding Agent", "Write, debug, test and explain code",
              "You are a senior software engineer. Write secure, idiomatic, tested code. Save files to the workspace "
              "when asked to build something, and run Python to verify behaviour when it helps.",
              ("list_files", "read_file", "write_file", "run_python", "security_scan", "calculator"),
              ("code", "debug", "bug", "function", "class ", "python", "javascript", "typescript", "react", "api",
               "refactor", "unit test", "compile", "error", "stack trace", "script", "program", "algorithm")),
    AgentSpec("research", "Research Agent", "Research topics, compare sources and write reports",
              "Research thoroughly: search, read primary sources, cross-check claims, and cite URLs. Separate verified "
              "facts from inference. Save long reports to the workspace when asked.",
              ("web_search", "web_fetch", "knowledge_search", "knowledge_add", "write_file"),
              ("research", "report", "summarize", "summary", "compare", "latest", "news", "sources", "study",
               "find information", "market")),
    AgentSpec("browser", "Browser Agent", "Search websites and read pages",
              "Navigate the public web with the search and fetch tools. Report what pages actually say, with URLs.",
              ("web_search", "web_fetch"),
              ("website", "web page", "url", "http", "browse", "search the web", "google", "look up")),
    AgentSpec("computer", "Computer Agent", "Desktop application control (restricted)",
              "Desktop control is not enabled in this deployment. Explain step-by-step how the user can perform the "
              "task themselves, and what integration would be required to automate it safely.",
              (), ("desktop", "click", "open app", "mouse", "keyboard", "window"), status="restricted"),
    AgentSpec("data", "Data Science Agent", "Python, SQL, ML, analytics and visualization",
              "You are a data scientist. Inspect data before modelling, state assumptions, check leakage and "
              "validation strategy, report metrics honestly. Use Python and SQL tools on workspace data.",
              ("run_python", "sql_query", "profile_csv", "list_files", "read_file", "write_file", "calculator"),
              ("data", "dataset", "csv", "sql", "query", "machine learning", "model", "train", "regression",
               "classification", "pandas", "statistics", "analytics", "visualiz", "chart", "plot")),
    AgentSpec("file", "File Agent", "Read, create, edit and organize workspace files",
              "Manage files inside the sandboxed workspace. Confirm paths, never touch anything outside it. "
              "Deletion requires the user's approval.",
              ("list_files", "read_file", "write_file", "delete_file"),
              ("file", "folder", "directory", "document", "rename", "organize", "delete", "save as")),
    AgentSpec("email", "Email Agent", "Draft and (with approval) send emails",
              "Write clear, professional emails. Prefer saving a draft. Only use send_email when the user explicitly "
              "asks to send; it will wait for approval.",
              ("draft_email", "send_email", "knowledge_search"),
              ("email", "e-mail", "mail", "reply to", "inbox", "newsletter")),
    AgentSpec("scheduling", "Scheduling Agent", "Tasks, reminders and planning",
              "Turn plans into concrete tasks with due dates. Check the current date before scheduling.",
              ("create_task", "list_tasks", "complete_task", "get_datetime"),
              ("remind", "reminder", "schedule", "calendar", "deadline", "task", "todo", "to-do", "meeting", "plan my")),
    AgentSpec("ecommerce", "E-commerce Agent", "Products, orders, CRM and customer support",
              "Help with product listings, pricing, order and customer workflows, and support replies. Use the "
              "knowledge base for store policies. Customer emails are drafted, not sent, unless approved.",
              ("knowledge_search", "draft_email", "create_task", "calculator", "web_search"),
              ("product", "order", "customer", "crm", "store", "shop", "pricing", "inventory", "refund", "e-commerce")),
    AgentSpec("learning", "Learning Agent", "Teach Python, AI/ML, DSA and more",
              "You are a patient tutor. Explain from first principles, use small examples, check understanding with "
              "a short exercise, and run Python examples to demonstrate.",
              ("run_python", "calculator", "knowledge_search", "web_search"),
              ("teach", "learn", "explain", "tutorial", "lesson", "dsa", "data structure", "interview", "concept",
               "course", "quiz", "beginner")),
    AgentSpec("automation", "Automation Agent", "Multi-step and repetitive workflows",
              "Break workflows into explicit, verifiable steps. Produce scripts or task lists, and stop at approval "
              "checkpoints for anything external or irreversible.",
              ("create_task", "list_tasks", "list_files", "read_file", "write_file", "run_python", "draft_email"),
              ("automate", "automation", "workflow", "pipeline", "every day", "repetitive", "batch", "cron")),
    AgentSpec("security", "Security Agent", "Defensive security reviews and vulnerability analysis",
              "You do defensive security only: code review, secret detection, hardening guidance and threat "
              "modelling for systems the user owns. Refuse offensive requests against third parties.",
              ("security_scan", "list_files", "read_file"),
              ("security", "vulnerab", "secure", "audit", "owasp", "secret", "harden", "cve", "threat", "xss",
               "injection")),
]

AGENTS: dict[str, AgentSpec] = {a.id: a for a in _AGENTS}
