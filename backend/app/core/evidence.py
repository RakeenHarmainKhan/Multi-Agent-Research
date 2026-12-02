"""Persist the final, numbered source snapshot without blocking answers on failures."""
import asyncio
import hashlib
import json
import logging
import ssl
import uuid
from typing import Any, Literal

from sqlalchemy import (
    Column, DateTime, Float, Integer, MetaData, String, Table, Text, UniqueConstraint,
    delete, func, insert,
)
from sqlalchemy.engine import make_url
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import settings

logger = logging.getLogger(__name__)

metadata = MetaData()
evidence_records = Table(
    "evidence_records",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("run_id", String(36), nullable=False),
    Column("source_number", Integer, nullable=False),
    Column("source_type", String(16), nullable=False),
    Column("title", Text, nullable=False),
    Column("url", Text, nullable=False),
    Column("excerpt", Text, nullable=False),
    Column("score", Float, nullable=True),
    Column("source_query", Text, nullable=True),
    Column("retrieved_at", DateTime(timezone=True), nullable=True),
    Column("content_hash", String(64), nullable=False),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    UniqueConstraint("run_id", "source_number", name="uq_evidence_run_source"),
)

PersistenceStatus = Literal["success", "failed", "not_configured", "skipped"]
_TIMEOUT_SECONDS = 5


def postgres_url(url: str):
    """Accept standard Neon PostgreSQL URLs with the psycopg driver."""
    parsed = make_url(url)
    if parsed.get_backend_name() not in ("postgres", "postgresql"):
        raise ValueError("Evidence persistence requires a PostgreSQL URL")
    return parsed.set(drivername="postgresql+psycopg")


def async_postgres_connection(url: str):
    parsed = postgres_url(url)
    options = dict(parsed.query)
    sslmode = options.pop("sslmode", None)
    channel_binding = options.pop("channel_binding", None)
    if channel_binding not in (None, "disable", "prefer", "require"):
        raise ValueError("Unsupported channel_binding setting")
    if channel_binding in ("prefer", "require"):
        # asyncpg lacks channel binding; verify the server certificate and hostname instead.
        sslmode = "verify-full"
    connect_args: dict[str, Any] = {"timeout": 3}
    if sslmode == "verify-full":
        connect_args["ssl"] = ssl.create_default_context()
    elif sslmode:
        options["ssl"] = sslmode
    return parsed.set(drivername="postgresql+asyncpg", query=options), connect_args


def _records(run_id: str, sources: list[dict[str, Any]]) -> list[dict[str, Any]]:
    records = []
    for source in sources:
        content = {
            "type": source["type"],
            "title": source.get("title") or "",
            "url": source.get("url") or "",
            "excerpt": source.get("content") or "",
        }
        digest = hashlib.sha256(
            json.dumps(content, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        ).hexdigest()
        records.append({
            "id": str(uuid.uuid4()),
            "run_id": run_id,
            "source_number": source["id"],
            "source_type": content["type"],
            "title": content["title"],
            "url": content["url"],
            "excerpt": content["excerpt"],
            "score": source.get("score"),
            "source_query": source.get("source_query"),
            "content_hash": digest,
        })
    return records


async def _replace_snapshot(url: str, run_id: str, records: list[dict[str, Any]]) -> None:
    async_url, connect_args = async_postgres_connection(url)
    engine = create_async_engine(async_url, poolclass=NullPool, connect_args=connect_args)
    try:
        async with engine.begin() as connection:
            await connection.execute(delete(evidence_records).where(evidence_records.c.run_id == run_id))
            await connection.execute(insert(evidence_records), records)
    finally:
        await engine.dispose()


async def persist_evidence(run_id: str, sources: list[dict[str, Any]]) -> PersistenceStatus:
    if not sources:
        return "skipped"
    if not settings.DATABASE_URL:
        logger.info("Evidence persistence not configured for run %s", run_id)
        return "not_configured"
    try:
        records = _records(run_id, sources)
        for attempt in range(2):
            try:
                await asyncio.wait_for(
                    _replace_snapshot(settings.DATABASE_URL, run_id, records),
                    timeout=_TIMEOUT_SECONDS,
                )
                logger.info("Evidence persistence succeeded for run %s", run_id)
                return "success"
            except (OperationalError, TimeoutError, OSError) as exc:
                sqlstate = getattr(getattr(exc, "orig", None), "sqlstate", None)
                transient = not sqlstate or sqlstate.startswith("08") or sqlstate in {"53300", "57P01", "57P02", "57P03"}
                if attempt or not transient:
                    raise
                logger.warning("Retrying evidence persistence for run %s (%s)", run_id, type(exc).__name__)
    except Exception as exc:
        # Provider exception messages can contain connection credentials.
        logger.warning("Evidence persistence failed for run %s (%s)", run_id, type(exc).__name__)
        return "failed"
    raise AssertionError("unreachable")
