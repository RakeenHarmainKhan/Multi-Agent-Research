"""PostgreSQL integration test; MARA_TEST_DATABASE_URL must point to a dedicated test database."""
import asyncio
import os
import uuid
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, select, text
from sqlalchemy.pool import NullPool

from app.core import evidence


@pytest.mark.skipif(not os.environ.get("MARA_TEST_DATABASE_URL"), reason="Dedicated PostgreSQL test database not configured")
def test_migration_and_atomic_snapshot_replacement(monkeypatch):
    base_url = evidence.postgres_url(os.environ["MARA_TEST_DATABASE_URL"])
    schema = "mara_test_" + uuid.uuid4().hex
    admin = create_engine(base_url, poolclass=NullPool, connect_args={"connect_timeout": 3})
    created = False
    try:
        with admin.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        created = True
        url = base_url.update_query_dict({"options": f"-csearch_path={schema}"})
        monkeypatch.setattr(evidence.settings, "DATABASE_MIGRATION_URL", url.render_as_string(hide_password=False))
        monkeypatch.setattr(evidence.settings, "DATABASE_URL", base_url.render_as_string(hide_password=False))
        create_async_engine = evidence.create_async_engine

        def schema_engine(url, **kwargs):
            return create_async_engine(
                url, execution_options={"schema_translate_map": {None: schema}}, **kwargs,
            )

        monkeypatch.setattr(evidence, "create_async_engine", schema_engine)
        backend = Path(__file__).resolve().parents[2]
        command.upgrade(Config(str(backend / "alembic.ini")), "head")
        with admin.connect() as connection:
            assert connection.scalar(
                text("SELECT to_regclass(:table_name) IS NOT NULL"),
                {"table_name": f"{schema}.evidence_records"},
            ), "Migration did not create evidence_records in the test schema"

        one = {"id": 1, "type": "web", "title": "A", "url": "https://a", "content": "first"}
        two = {"id": 2, "type": "academic", "title": "B", "url": "https://b", "content": "paper"}

        def save(run_id, sources):
            return asyncio.run(evidence.persist_evidence(run_id, sources))

        assert save("run-a", [one, two]) == "success"
        assert save("run-a", [one, two]) == "success"
        assert save("run-b", [one]) == "success"
        changed = [{**two, "id": 1}, {**one, "id": 2, "content": "updated"}]
        assert save("run-a", changed) == "success"
        assert save("run-a", [one, one]) == "failed"

        from fastapi.testclient import TestClient

        from app.api import routes
        from app.core.runtime_store import runtime_store
        from main import app

        thread_id = "smoke-" + uuid.uuid4().hex

        class FakeGraph:
            async def astream(self, inputs, config=None, stream_mode=None):
                yield "tasks", {"name": "writer", "input": inputs}
                yield "values", {
                    "intent": "RESEARCH",
                    "final_report": "Smoke report [1].",
                    "citations": [{"id": 1, "type": "web", "title": "Smoke source",
                                   "url": "https://smoke.test", "snippet": "Smoke excerpt"}],
                    "all_sources": [{"id": 1, "type": "web", "title": "Smoke source",
                                     "url": "https://smoke.test", "content": "Smoke excerpt",
                                     "score": 0.9, "source_query": "smoke query"}],
                    "guardrails": {"blocked": False, "reasons": [], "redactions": []},
                    "follow_ups": [],
                    "query": "smoke query",
                }

        monkeypatch.setattr(routes, "research_graph", FakeGraph())
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/research", json={"query": "smoke query", "thread_id": thread_id},
            )
        assert response.status_code == 200
        assert response.json()["report"] == "Smoke report [1]."
        saved_run = runtime_store.get_result(thread_id)
        assert saved_run["persistence_status"] == "success"

        engine = create_engine(url, poolclass=NullPool)
        try:
            with engine.connect() as connection:
                rows = connection.execute(
                    select(evidence.evidence_records)
                    .where(evidence.evidence_records.c.run_id.in_(["run-a", "run-b"]))
                    .order_by(
                        evidence.evidence_records.c.run_id, evidence.evidence_records.c.source_number
                    )
                ).mappings().all()
                api_row = connection.execute(
                    select(evidence.evidence_records).where(
                        evidence.evidence_records.c.run_id == saved_run["run_id"]
                    )
                ).mappings().one()
        finally:
            engine.dispose()
        assert [(row["run_id"], row["source_number"], row["excerpt"]) for row in rows] == [
            ("run-a", 1, "paper"), ("run-a", 2, "updated"), ("run-b", 1, "first"),
        ]
        assert (
            api_row["source_number"], api_row["source_type"], api_row["url"],
            api_row["excerpt"], api_row["source_query"],
        ) == (1, "web", "https://smoke.test", "Smoke excerpt", "smoke query")
    finally:
        if created:
            with admin.begin() as connection:
                connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin.dispose()
