import asyncio
import time

import pytest

from app.agents import claim_check

SOURCES = [
    {"id": 1, "content": "GraphRAG builds a knowledge graph over the corpus."},
    {"id": 2, "content": "Latency fell by 40% in the benchmark."},
    {"id": 3, "content": "   "},
]


@pytest.fixture
def judge(monkeypatch):
    calls = []

    def fake(claim, excerpts):
        calls.append((claim, excerpts))
        return {"verdict": "no", "quote": "", "quote_ok": False, "adds_details": True}

    monkeypatch.setattr(claim_check, "claim_support", fake)
    return calls


def test_cited_sentences_are_judged_against_their_own_excerpts(judge):
    report = "## Findings\nGraphRAG cuts retrieval latency sharply [1][2][1]. This sentence has no citation."
    result = claim_check.check_claims(report, SOURCES)
    assert judge == [("GraphRAG cuts retrieval latency sharply [1][2][1].", [SOURCES[0]["content"], SOURCES[1]["content"]])]
    assert result["status"] == "checked" and result["flagged"] == 1
    assert result["claims"][0]["source_ids"] == [1, 2]


def test_a_claim_citing_only_empty_evidence_is_flagged_without_an_llm_call(judge):
    result = claim_check.check_claims("This claim cites an empty source [3].", SOURCES)
    assert judge == []
    assert result["claims"][0]["verdict"] == "no_evidence" and result["flagged"] == 1


def test_judging_is_capped(judge):
    report = " ".join(f"Claim number {i} is here [1]." for i in range(claim_check.MAX_CLAIMS + 2))
    assert len(claim_check.check_claims(report, SOURCES)["claims"]) == claim_check.MAX_CLAIMS


def test_reports_without_cited_claims_are_skipped(judge):
    assert claim_check.check_claims("Hello there, how are you?", SOURCES)["status"] == "skipped"
    assert judge == []


def test_a_failing_check_never_fails_the_answer(monkeypatch):
    def boom(report, sources):
        raise RuntimeError("judge down")

    monkeypatch.setattr(claim_check, "check_claims", boom)
    assert asyncio.run(claim_check.verify_claims("run", "Report [1].", SOURCES)) == {
        "status": "unavailable", "claims": [], "flagged": 0,
    }


def test_a_slow_check_times_out(monkeypatch):
    monkeypatch.setattr(claim_check, "_TIMEOUT_SECONDS", 0.01)
    monkeypatch.setattr(claim_check, "check_claims", lambda report, sources: time.sleep(0.1))
    assert asyncio.run(claim_check.verify_claims("run", "Report [1].", SOURCES))["status"] == "unavailable"
