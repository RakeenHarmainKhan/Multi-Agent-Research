"""
Shared state definition for LangGraph research workflow.
Uses TypedDict for zero-overhead state management (recommended by LangGraph).
"""
from typing import TypedDict, List, Dict, Any, Literal


class ConversationMessage(TypedDict, total=False):
    """Serializable conversation message."""
    role: Literal["user", "assistant", "system"]
    content: str


class ResearchState(TypedDict, total=False):
    """
    LangGraph state schema.
    
    """
    # Required input fields
    query: str
    thread_id: str
    mode: Literal["auto", "research"]

    # Guardrails
    guard_suspect: bool  # input rules want the LLM safety check to decide
    guardrails: Dict[str, Any]  # {"blocked": bool, "reasons": [...], "redactions": [...]}

    # Classification outputs
    intent: Literal["CHAT", "LOOKUP", "RESEARCH", "BLOCKED"]
    requires_academic: bool
    requires_web: bool
    
    # Planning
    plan: List[Dict[str, str]]  # [{"query": "...", "type": "web"}, ...]
    
    # Research results
    web_results: List[Dict[str, Any]]
    academic_results: List[Dict[str, Any]]
    search_diagnostics: List[Dict[str, Any]]
    extraction_diagnostics: List[Dict[str, Any]]
    stage_timings: Dict[str, float]
    stage_retries: Dict[str, Dict[str, Any]]
    all_sources: List[Dict[str, Any]]
    
    # Final outputs
    final_report: str
    citations: List[Dict[str, str]]
    follow_ups: List[str]  # suggested next questions, cut off the end of the answer

    # Chat history (for context)
    messages: List[ConversationMessage]

    # Tracking
    current_step: str
    error: str
