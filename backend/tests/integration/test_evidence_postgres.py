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
            kwargs["connect_args"]["server_settings"] = {"search_path": schema}
            return create_async_engine(url, **kwargs)

        monkeypatch.setattr(evidence, "create_async_engine", schema_engine)
        backend = Path(__file__).resolve().parents[2]
        command.upgrade(Config(str(backend / "alembic.ini")), "head")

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

        engine = create_engine(url, poolclass=NullPool)
        try:
            with engine.connect() as connection:
                rows = connection.execute(
                    select(evidence.evidence_records).order_by(
                        evidence.evidence_records.c.run_id, evidence.evidence_records.c.source_number
                    )
                ).mappings().all()
        finally:
            engine.dispose()
        assert [(row["run_id"], row["source_number"], row["excerpt"]) for row in rows] == [
            ("run-a", 1, "paper"), ("run-a", 2, "updated"), ("run-b", 1, "first"),
        ]
    finally:
        if created:
            with admin.begin() as connection:
                connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin.dispose()
