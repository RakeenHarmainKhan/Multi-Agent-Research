import asyncio
import ssl

from sqlalchemy.exc import OperationalError

from app.core import evidence


SOURCE = {
    "id": 1, "type": "web", "title": "Source", "url": "https://example.com",
    "content": "excerpt", "score": 0.9, "source_query": "search",
}


def persist(sources=None):
    return asyncio.run(evidence.persist_evidence("run-1", [SOURCE] if sources is None else sources))


def test_neon_url_keeps_secure_server_authentication():
    url, options = evidence.async_postgres_connection(
        "postgresql://test:test@localhost/test?sslmode=require&channel_binding=require"
    )
    assert url.drivername == "postgresql+asyncpg"
    assert url.query == {}
    assert options["ssl"].check_hostname
    assert options["ssl"].verify_mode == ssl.CERT_REQUIRED


def test_missing_configuration_and_empty_sources(monkeypatch):
    monkeypatch.setattr(evidence.settings, "DATABASE_URL", "")
    assert persist() == "not_configured"
    assert persist([]) == "skipped"


def test_final_numbered_sources_are_normalized_and_hashed_deterministically(monkeypatch):
    monkeypatch.setattr(evidence.settings, "DATABASE_URL", "postgresql://test:test@localhost/test")
    saved = []

    async def replace(url, run_id, records):
        saved.append(records)

    monkeypatch.setattr(evidence, "_replace_snapshot", replace)
    assert persist() == "success"
    assert persist() == "success"
    assert saved[0][0]["source_number"] == 1
    assert saved[0][0]["excerpt"] == "excerpt"
    assert saved[0][0]["content_hash"] == saved[1][0]["content_hash"]
    assert evidence._records("run-1", [{**SOURCE, "content": "changed"}])[0]["content_hash"] != saved[0][0]["content_hash"]


def test_transient_database_error_is_retried_once(monkeypatch):
    monkeypatch.setattr(evidence.settings, "DATABASE_URL", "postgresql://test:test@localhost/test")
    attempts = []

    async def replace(*args):
        attempts.append(1)
        if len(attempts) == 1:
            raise OperationalError("statement", {}, Exception("unavailable"))

    monkeypatch.setattr(evidence, "_replace_snapshot", replace)
    assert persist() == "success"
    assert len(attempts) == 2


def test_database_failure_is_logged_without_error_details(monkeypatch, caplog):
    monkeypatch.setattr(evidence.settings, "DATABASE_URL", "postgresql://test:secret@localhost/test")
    attempts = []

    async def replace(*args):
        attempts.append(1)
        raise OperationalError("statement", {}, Exception("secret"))

    monkeypatch.setattr(evidence, "_replace_snapshot", replace)
    assert persist() == "failed"
    assert len(attempts) == 2
    assert "run-1" in caplog.text and "OperationalError" in caplog.text
    assert "secret" not in caplog.text


def test_non_transient_database_error_is_not_retried(monkeypatch):
    monkeypatch.setattr(evidence.settings, "DATABASE_URL", "postgresql://test:test@localhost/test")
    attempts = []

    class AuthenticationError(Exception):
        sqlstate = "28P01"

    async def replace(*args):
        attempts.append(1)
        raise OperationalError("statement", {}, AuthenticationError())

    monkeypatch.setattr(evidence, "_replace_snapshot", replace)
    assert persist() == "failed"
    assert len(attempts) == 1


def test_timeout_is_bounded_and_retried(monkeypatch):
    monkeypatch.setattr(evidence.settings, "DATABASE_URL", "postgresql://test:test@localhost/test")
    monkeypatch.setattr(evidence, "_TIMEOUT_SECONDS", 0.01)
    attempts = []

    async def replace(*args):
        attempts.append(1)
        await asyncio.sleep(10)

    monkeypatch.setattr(evidence, "_replace_snapshot", replace)
    assert persist() == "failed"
    assert len(attempts) == 2


def test_invalid_snapshot_is_not_reported_as_success(monkeypatch, caplog):
    monkeypatch.setattr(evidence.settings, "DATABASE_URL", "postgresql://test:test@localhost/test")
    assert persist([{"id": 1}]) == "failed"
    assert "KeyError" in caplog.text
