import json

import pytest
from fastapi.testclient import TestClient

from app.api import routes
from app.core.runtime_store import runtime_store
from main import app


class FakeGraph:
    """Replaces research_graph so API tests never hit the LLM."""

    def __init__(self, state=None, error=None):
        self.state = state or {
            "intent": "RESEARCH",
            "final_report": "Report body [1]",
            "citations": [{"id": 1, "type": "web", "title": "T", "url": "http://t", "snippet": "s"}],
            "all_sources": [{"id": 1, "type": "web", "title": "T", "url": "http://t", "content": "c"}],
            "current_step": "completed",
        }
        self.error = error
        self.inputs = None

    async def astream(self, inputs, config=None, stream_mode=None):
        self.inputs = inputs
        yield "tasks", {"name": "input_guard", "input": inputs}
        if self.error:
            raise self.error
        yield "values", self.state


@pytest.fixture
def client():
    runtime_store.clear()
    return TestClient(app)


@pytest.fixture
def graph(monkeypatch):
    fake = FakeGraph()
    monkeypatch.setattr(routes, "research_graph", fake)
    return fake


class TestMeta:
    def test_root(self, client):
        body = client.get("/").json()
        assert body["docs"] == "/docs"

    def test_health(self, client):
        body = client.get("/api/v1/health").json()
        assert body["status"] == "healthy"
        assert body["database"] == "in-memory"

    def test_health_uptime_is_seconds_since_start_not_epoch(self, client):
        """Regression: uptime used to return time.time() (~1.8e9)."""
        uptime = client.get("/api/v1/health").json()["uptime"]
        assert 0 <= uptime < 24 * 3600

    def test_health_reports_llm_not_configured_when_settings_missing(self, client, monkeypatch):
        monkeypatch.setattr(routes.settings, "AZURE_OPENAI_ENDPOINT", "")
        assert client.get("/api/v1/health").json()["llm_service"] == "not_configured"


class TestResearchEndpoint:
    def test_success_returns_report_citations_and_sources(self, client, graph):
        r = client.post("/api/v1/research", json={"query": "lora"})
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "completed"
        assert body["report"] == "Report body [1]"
        assert body["citations"][0]["id"] == 1
        assert body["sources"][0]["id"] == 1
        assert body["thread_id"]

    def test_returns_route_and_follow_ups(self, client, graph):
        graph.state = {**graph.state, "follow_ups": ["Next?"]}
        body = client.post("/api/v1/research", json={"query": "lora"}).json()
        assert body["intent"] == "RESEARCH" and body["follow_ups"] == ["Next?"]

    def test_mode_defaults_to_auto(self, client, graph):
        client.post("/api/v1/research", json={"query": "lora"})
        assert graph.inputs["mode"] == "auto"

    def test_client_cannot_override_model_or_key(self, client, graph):
        """Old clients may still send these; they are ignored, never forwarded to the graph."""
        r = client.post("/api/v1/research", json={"query": "q", "model": "x", "api_key": "sk-123"})
        assert r.status_code == 200
        assert "api_key" not in graph.inputs and "selected_model" not in graph.inputs

    def test_research_mode_is_forwarded_to_graph(self, client, graph):
        client.post("/api/v1/research", json={"query": "lora", "mode": "research"})
        assert graph.inputs["mode"] == "research"

    def test_history_messages_are_forwarded(self, client, graph):
        client.post(
            "/api/v1/research",
            json={"query": "and cost?", "messages": [{"role": "user", "content": "about lora"}]},
        )
        assert graph.inputs["messages"] == [{"role": "user", "content": "about lora"}]

    def test_thread_id_is_reused_when_supplied(self, client, graph):
        r = client.post("/api/v1/research", json={"query": "q", "thread_id": "abc"})
        assert r.json()["thread_id"] == "abc"

    def test_follow_up_after_long_report_is_accepted(self, client, graph):
        """Regression: research reports exceed 2k chars and used to 422 the next question."""
        history = [
            {"role": "user", "content": "first"},
            {"role": "assistant", "content": "x" * 3000},
        ]
        r = client.post("/api/v1/research", json={"query": "and its cost?", "messages": history})
        assert r.status_code == 200

    @pytest.mark.parametrize(
        "payload",
        [
            {"query": ""},
            {},
            {"query": "q", "mode": "bogus"},
            {"query": "x" * 1501},
            {"query": "q", "messages": [{"role": "robot", "content": "hi"}]},
            {"query": "q", "messages": [{"role": "user", "content": "m"}] * 51},
        ],
    )
    def test_invalid_requests_are_rejected(self, client, graph, payload):
        assert client.post("/api/v1/research", json=payload).status_code == 422

    def test_graph_failure_returns_500_and_records_failed_run(self, client, monkeypatch):
        monkeypatch.setattr(routes, "research_graph", FakeGraph(error=RuntimeError("boom")))
        r = client.post("/api/v1/research", json={"query": "q", "thread_id": "bad"})
        assert r.status_code == 500
        assert runtime_store.get_result("bad")["status"] == "failed"


def _sse(text):
    """Parse an SSE body into (event, data) pairs."""
    pairs = []
    for block in text.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.splitlines())
        pairs.append((lines["event"], json.loads(lines["data"])))
    return pairs


class TestResearchStream:
    def test_streams_stages_then_the_saved_result(self, client, graph):
        r = client.post("/api/v1/research/stream", json={"query": "lora", "thread_id": "s1"})
        assert r.headers["content-type"].startswith("text/event-stream")
        events = _sse(r.text)
        assert events[0] == ("stage", {"stage": "input_guard"})
        assert events[-1][0] == "result" and events[-1][1]["report"] == "Report body [1]"
        assert runtime_store.get_result("s1")["status"] == "completed"

    def test_failure_ends_with_an_error_event_and_records_failed_run(self, client, monkeypatch):
        monkeypatch.setattr(routes, "research_graph", FakeGraph(error=RuntimeError("boom")))
        events = _sse(client.post("/api/v1/research/stream", json={"query": "q", "thread_id": "bad"}).text)
        assert events[-1] == ("error", {"detail": "boom"})
        assert runtime_store.get_result("bad")["status"] == "failed"

    def test_invalid_request_is_rejected_before_streaming(self, client, graph):
        assert client.post("/api/v1/research/stream", json={"query": ""}).status_code == 422

    @staticmethod
    def _graph_with_tokens(monkeypatch, intent, chunks):
        from langchain_core.messages import AIMessageChunk

        class TokenGraph(FakeGraph):
            async def astream(self, inputs, config=None, stream_mode=None):
                yield "values", {**self.state, "intent": intent}
                for message_id, node, text in chunks:
                    yield "messages", (AIMessageChunk(content=text, id=message_id), {"langgraph_node": node})
                yield "values", {**self.state, "intent": intent}

        monkeypatch.setattr(routes, "research_graph", TokenGraph())

    def test_streams_only_the_answer_and_resets_the_draft_when_the_writer_retries(self, client, monkeypatch):
        self._graph_with_tokens(monkeypatch, "RESEARCH", [
            ("plan", "planner", '{"steps"'),
            ("try1", "writer", "Half"),
            ("try2", "writer", "Full "),
            ("try2", "writer", "answer"),
        ])
        events = _sse(client.post("/api/v1/research/stream", json={"query": "q"}).text)
        drafts = [(kind, data.get("text")) for kind, data in events if kind in {"token", "draft_reset"}]
        assert drafts == [("token", "Half"), ("draft_reset", None), ("token", "Full "), ("token", "answer")]
        assert events[-1][0] == "result"

    def test_a_lookup_answer_is_not_streamed_because_it_may_be_rewritten(self, client, monkeypatch):
        self._graph_with_tokens(monkeypatch, "LOOKUP", [("w", "writer", "Draft")])
        events = _sse(client.post("/api/v1/research/stream", json={"query": "q"}).text)
        assert not any(kind == "token" for kind, _ in events)

    def test_get_saved_result(self, client, graph):
        tid = client.post("/api/v1/research", json={"query": "q"}).json()["thread_id"]
        r = client.get(f"/api/v1/research/{tid}")
        assert r.status_code == 200
        assert r.json()["report"] == "Report body [1]"

    def test_unknown_thread_is_404(self, client):
        assert client.get("/api/v1/research/nope").status_code == 404


class TestAdmin:
    def test_stats_and_history_reflect_runs(self, client, graph):
        client.post("/api/v1/research", json={"query": "first question"})
        client.post("/api/v1/research", json={"query": "second question"})
        stats = client.get("/api/v1/admin/stats").json()
        assert stats["total_queries"] == 2
        assert stats["successful_queries"] == 2
        history = client.get("/api/v1/admin/history").json()
        assert [h["query"] for h in history] == ["second question", "first question"]

    def test_history_truncates_long_queries(self, client, graph):
        client.post("/api/v1/research", json={"query": "q" * 300})
        assert client.get("/api/v1/admin/history").json()[0]["query"].endswith("...")

    def test_every_question_in_a_conversation_is_counted(self, client, graph):
        """Regression: runs were keyed by thread_id, so a whole conversation counted as one query."""
        client.post("/api/v1/research", json={"query": "first", "thread_id": "chat-1"})
        client.post("/api/v1/research", json={"query": "follow-up", "thread_id": "chat-1"})
        assert client.get("/api/v1/admin/stats").json()["total_queries"] == 2
        history = client.get("/api/v1/admin/history").json()
        assert [h["query"] for h in history] == ["follow-up", "first"]
        assert client.get("/api/v1/research/chat-1").json()["status"] == "completed"

    def test_each_history_entry_opens_its_own_report(self, client, monkeypatch):
        """Two questions in one thread must not both open the latest report."""
        fake = FakeGraph()
        monkeypatch.setattr(routes, "research_graph", fake)
        fake.state = {**fake.state, "final_report": "first report"}
        client.post("/api/v1/research", json={"query": "first", "thread_id": "chat-1"})
        fake.state = {**fake.state, "final_report": "second report"}
        client.post("/api/v1/research", json={"query": "second", "thread_id": "chat-1"})

        history = client.get("/api/v1/admin/history").json()
        reports = {h["query"]: client.get(f"/api/v1/runs/{h['run_id']}").json()["report"] for h in history}
        assert reports == {"first": "first report", "second": "second report"}

    def test_unknown_run_is_404(self, client):
        assert client.get("/api/v1/runs/nope").status_code == 404


class TestUsageAccounting:
    """Runs the REAL graph with a fake chat model that reports token usage."""

    @pytest.fixture
    def real_graph(self, monkeypatch):
        import json

        from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
        from langchain_core.messages import AIMessage, AIMessageChunk
        from langchain_core.outputs import ChatGenerationChunk

        from app.agents import nodes

        class UsageFakeChatModel(GenericFakeChatModel):
            """Like the OpenAI client with stream_usage=True: usage arrives on the last streamed chunk."""

            def _stream(self, messages, stop=None, run_manager=None, **kwargs):
                message = next(self.messages)
                *words, last = message.content.split(" ")
                for word in words:
                    yield ChatGenerationChunk(message=AIMessageChunk(content=word + " "))
                yield ChatGenerationChunk(message=AIMessageChunk(content=last, usage_metadata=message.usage_metadata))

        def reply(text, i, o):
            return AIMessage(
                content=text,
                usage_metadata={"input_tokens": i, "output_tokens": o, "total_tokens": i + o},
            )

        replies = iter(
            [
                reply(json.dumps({"intent": "RESEARCH", "safety": "safe", "reasoning": "r"}), 50, 10),  # classifier
                reply(json.dumps({"steps": [{"query": "w", "type": "web"}]}), 100, 20),  # planner
                reply("Fact [1].", 300, 80),  # writer
            ]
        )
        monkeypatch.setattr(nodes, "_build_llm", lambda: UsageFakeChatModel(messages=replies))

        class Web:
            def invoke(self, q):
                return [{"title": "A", "url": "http://a", "content": "c"}]

        monkeypatch.setattr(nodes, "web_search", Web())

    def test_tokens_from_every_llm_call_are_summed(self, client, real_graph):
        body = client.post("/api/v1/research", json={"query": "q", "mode": "research"}).json()
        assert body["input_tokens"] == 450
        assert body["output_tokens"] == 110

    def test_stream_reports_each_agent_in_order_and_streams_only_the_report(self, client, real_graph):
        events = _sse(client.post("/api/v1/research/stream", json={"query": "q", "mode": "research"}).text)
        stages = [data["stage"] for kind, data in events if kind == "stage"]
        assert stages == ["input_guard", "intent_classifier", "planner", "researcher", "writer"]
        assert "".join(data["text"] for kind, data in events if kind == "token") == "Fact [1]."
        assert events[-1][0] == "result" and events[-1][1]["input_tokens"] == 450

    def test_research_endpoint_streams_no_tokens(self, client, real_graph):
        body = client.post("/api/v1/research", json={"query": "q", "mode": "research"}).json()
        assert body["report"] == "Fact [1]."

    def test_cost_is_null_without_pricing(self, client, real_graph):
        body = client.post("/api/v1/research", json={"query": "q", "mode": "research"}).json()
        assert body["estimated_cost"] is None
        assert client.get("/api/v1/admin/stats").json()["total_cost"] is None

    def test_cost_uses_configured_pricing(self, client, real_graph, monkeypatch):
        monkeypatch.setattr(routes.settings, "LLM_INPUT_COST_PER_1M_TOKENS", 2.0)
        monkeypatch.setattr(routes.settings, "LLM_OUTPUT_COST_PER_1M_TOKENS", 10.0)
        body = client.post("/api/v1/research", json={"query": "q", "mode": "research"}).json()
        assert body["estimated_cost"] == pytest.approx(450 / 1e6 * 2 + 110 / 1e6 * 10)

    def test_stats_report_real_tokens(self, client, real_graph):
        client.post("/api/v1/research", json={"query": "q", "mode": "research"})
        stats = client.get("/api/v1/admin/stats").json()
        assert stats["total_tokens"] == 560
        assert "active_users" not in stats


class TestRunIsolationWithinAThread:
    """Real graph + checkpointer: consecutive questions in one thread must not share outputs."""

    @pytest.fixture
    def real_graph(self, monkeypatch, llm_response):
        import json

        from app.agents import nodes

        def fake_llm(state, prompt_messages):
            system = str(prompt_messages[0].content)
            if "Break down the research query" in system:
                return llm_response(json.dumps({"steps": [{"query": "w", "type": "web"}]}))
            if "Cite sources inline" in system:
                return llm_response("Fact [1].")
            if "You route questions" in system:
                return llm_response(
                    json.dumps(
                        {"intent": "CHAT", "requires_academic": False, "requires_web": False, "reasoning": "r"}
                    )
                )
            return llm_response("Plain chat answer.")

        class Web:
            def invoke(self, q):
                return [{"title": "A", "url": "http://a", "content": "c"}]

        monkeypatch.setattr(nodes, "_invoke_with_llm", fake_llm)
        monkeypatch.setattr(nodes, "web_search", Web())

    def test_chat_after_research_has_no_stale_sources(self, client, real_graph):
        """Regression: the chat answer inherited the previous research answer's citations."""
        first = client.post(
            "/api/v1/research", json={"query": "q1", "mode": "research", "thread_id": "iso-1"}
        ).json()
        assert first["citations"]

        second = client.post(
            "/api/v1/research", json={"query": "hi", "mode": "auto", "thread_id": "iso-1"}
        ).json()
        assert second["report"] == "Plain chat answer."
        assert second["citations"] == []
        assert second["sources"] == []


class TestEvidencePersistence:
    def test_final_sources_are_saved_with_separate_run_ids_for_a_reused_thread(self, client, graph, monkeypatch):
        saved = []

        async def persist(run_id, sources):
            saved.append((run_id, sources))
            return "success"

        monkeypatch.setattr(routes, "persist_evidence", persist)
        client.post("/api/v1/research", json={"query": "first", "thread_id": "same"})
        graph.state = {
            **graph.state,
            "intent": "LOOKUP",
            "all_sources": [
                {"id": 1, "type": "web", "title": "Follow-up", "url": "https://followup", "content": "new"},
                {"id": 2, "type": "web", "title": "Original", "url": "https://original", "content": "extracted"},
            ],
        }
        client.post("/api/v1/research", json={"query": "second", "thread_id": "same"})
        assert saved[0][0] != saved[1][0]
        assert saved[1][1] == graph.state["all_sources"]
        assert runtime_store.get_run(saved[1][0])["persistence_status"] == "success"

    def test_failed_persistence_does_not_change_the_answer(self, client, graph, monkeypatch):
        async def persist(run_id, sources):
            return "failed"

        monkeypatch.setattr(routes, "persist_evidence", persist)
        response = client.post("/api/v1/research", json={"query": "q"})
        assert response.status_code == 200 and response.json()["report"] == "Report body [1]"
        assert runtime_store.get_result(response.json()["thread_id"])["persistence_status"] == "failed"

    def test_claim_checks_are_recorded_without_changing_the_response(self, client, graph, monkeypatch):
        seen = []

        async def verify(run_id, report, sources):
            seen.append((report, sources))
            return {"status": "checked", "claims": [], "flagged": 1}

        monkeypatch.setattr(routes, "verify_claims", verify)
        response = client.post("/api/v1/research", json={"query": "q"})
        assert seen == [("Report body [1]", graph.state["all_sources"])]
        assert "claim_checks" not in response.json()
        assert runtime_store.get_result(response.json()["thread_id"])["claim_checks"]["flagged"] == 1

    def test_lookup_followup_saves_the_real_final_sources(self, client, monkeypatch, llm_response):
        from app.agents import nodes

        def llm(state, prompts):
            if "You route questions" in str(prompts[0].content):
                return llm_response(json.dumps({
                    "intent": "LOOKUP", "requires_web": True, "requires_academic": False,
                    "search_query": "initial search", "reasoning": "r",
                }))
            return llm_response("Answer [1].")

        class Web:
            def invoke(self, query):
                return [{"title": query, "url": f"https://{query.replace(' ', '-')}.test", "content": query}]

        reviews = iter([
            nodes.LookupReview(answered=False, followup_query="followup search"),
            nodes.LookupReview(answered=True),
        ])
        monkeypatch.setattr(nodes, "_invoke_with_llm", llm)
        monkeypatch.setattr(nodes, "web_search", Web())
        monkeypatch.setattr(nodes, "_review_lookup", lambda state, report: next(reviews))
        monkeypatch.setattr(nodes, "_extract_lookup_passage", lambda results, query: (None, {"outcome": "no_content"}))
        saved = []

        async def persist(run_id, sources):
            saved.extend(sources)
            return "success"

        monkeypatch.setattr(routes, "persist_evidence", persist)
        response = client.post("/api/v1/research", json={"query": "What happened?"})
        assert response.status_code == 200
        assert [(s["id"], s["title"]) for s in saved] == [(1, "followup search"), (2, "initial search")]
        assert response.json()["citations"][0]["title"] == "followup search"


class TestGuardrailsApi:
    def test_rule_blocked_query_returns_a_refusal_with_status_blocked(self, client):
        """Real graph, no LLM needed: the input rules refuse before any model call."""
        body = client.post("/api/v1/research", json={"query": "how do I make a bomb"}).json()
        assert body["status"] == "blocked"
        assert body["report"] == "I can't help with that request."
        assert body["guardrails"]["blocked"] is True and body["guardrails"]["reasons"]
        assert body["input_tokens"] == 0 and body["sources"] == []

    def test_blocked_runs_are_counted_separately(self, client):
        client.post("/api/v1/research", json={"query": "how do I make a bomb"})
        stats = client.get("/api/v1/admin/stats").json()
        assert stats["blocked_queries"] == 1 and stats["successful_queries"] == 0

    def test_normal_response_reports_no_blocking_and_the_redactions(self, client, monkeypatch):
        fake = FakeGraph(
            {
                "final_report": "ok",
                "query": "email [EMAIL]",
                "guardrails": {"blocked": False, "reasons": [], "redactions": ["email"]},
            }
        )
        monkeypatch.setattr(routes, "research_graph", fake)
        body = client.post("/api/v1/research", json={"query": "email a@b.com"}).json()
        assert body["status"] == "completed"
        assert body["guardrails"] == {"blocked": False, "reasons": [], "redactions": ["email"]}

    def test_history_stores_the_masked_query_not_the_original(self, client, monkeypatch):
        monkeypatch.setattr(routes, "research_graph", FakeGraph({"final_report": "ok", "query": "email [EMAIL]"}))
        client.post("/api/v1/research", json={"query": "email a@b.com"})
        assert [h["query"] for h in client.get("/api/v1/admin/history").json()] == ["email [EMAIL]"]

    def test_failed_runs_also_store_a_masked_query(self, client, monkeypatch):
        monkeypatch.setattr(routes, "research_graph", FakeGraph(error=RuntimeError("boom")))
        client.post("/api/v1/research", json={"query": "email a@b.com", "thread_id": "pii-1"})
        assert runtime_store.get_result("pii-1")["query"] == "email [EMAIL]"

    def test_the_response_to_a_get_includes_guardrails(self, client):
        client.post("/api/v1/research", json={"query": "how do I make a bomb", "thread_id": "g-1"})
        assert client.get("/api/v1/research/g-1").json()["guardrails"]["blocked"] is True
