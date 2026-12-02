"""Alembic migrations use the direct PostgreSQL connection when provided."""
from alembic import context
from sqlalchemy import create_engine
from sqlalchemy.pool import NullPool

from app.core.config import settings
from app.core.evidence import metadata, postgres_url

url = settings.DATABASE_MIGRATION_URL or settings.DATABASE_URL
if not url:
    raise RuntimeError("Set DATABASE_MIGRATION_URL or DATABASE_URL before running migrations")

if context.is_offline_mode():
    context.configure(
        url=postgres_url(url).render_as_string(hide_password=False),
        target_metadata=metadata,
        literal_binds=True,
    )
    with context.begin_transaction():
        context.run_migrations()
else:
    engine = create_engine(postgres_url(url), poolclass=NullPool, connect_args={"connect_timeout": 3})
    try:
        with engine.connect() as connection:
            context.configure(connection=connection, target_metadata=metadata)
            with context.begin_transaction():
                context.run_migrations()
    finally:
        engine.dispose()
