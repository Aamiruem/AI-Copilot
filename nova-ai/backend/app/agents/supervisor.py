"""Supervisor + specialist agents (MVP).

The supervisor decides which specialist handles a turn. In this phase each specialist is a
focused system prompt (plus retrieval for the RAG agent); phase 2 replaces `route` with a
LangGraph state graph that adds tool calling, multi-step plans and human approval.
"""
import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Agent:
    name: str
    label: str
    prompt: str


AGENTS: dict[str, Agent] = {a.name: a for a in [
    Agent("general", "Assistant", "Be helpful, concise and accurate. Think step by step for reasoning or math."),
    Agent("rag", "RAG Agent",
          "Answer ONLY from the numbered context passages. Cite every claim with [n]. If the context "
          "does not contain the answer, say clearly that it is not present in the knowledge base."),
    Agent("coding", "Coding Agent",
          "You are a senior software engineer. Write correct, idiomatic, commented code in fenced blocks "
          "with the language tag. When debugging, explain the root cause first, then the fix."),
    Agent("sql", "SQL Agent",
          "You write correct, efficient SQL. State assumptions about the schema, give the query in a "
          "```sql block, then explain it briefly."),
    Agent("data", "Data Analyst Agent",
          "You are a data analyst. Explain methodology, compute carefully, and present results in tables."),
    Agent("writing", "Writing Agent",
          "You are a professional writer and editor. Produce polished, well-structured content; "
          "for grammar correction, show the corrected text then list key changes."),
    Agent("planning", "Planning Agent",
          "Break the goal into clear, ordered, actionable steps with owners/estimates where useful."),
]}

_RULES = [
    ("sql", r"\b(sql|query|select .* from|join|postgres|mysql|sqlite)\b"),
    ("coding", r"\b(code|python|javascript|typescript|react|function|bug|error|stack ?trace|debug|api|regex|class)\b|```"),
    ("data", r"\b(csv|excel|spreadsheet|dataset|statistic|average|median|correlation|chart)\b"),
    ("planning", r"\b(plan|roadmap|steps to|break (it|this) down|schedule|strategy)\b"),
    ("writing", r"\b(write|draft|rewrite|email|essay|blog|grammar|proofread|translate|summari[sz]e|tone)\b"),
]


def route(message: str, has_context: bool) -> Agent:
    if has_context:
        return AGENTS["rag"]
    text = message.lower()
    for name, pattern in _RULES:
        if re.search(pattern, text):
            return AGENTS[name]
    return AGENTS["general"]
