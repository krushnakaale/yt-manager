"""In-place SQLite schema upgrades, serialized across startup processes."""

from sqlalchemy import inspect

from .database import Base, engine


def migrate():
    with engine.connect() as connection:
        connection.exec_driver_sql("BEGIN IMMEDIATE")
        Base.metadata.create_all(connection)
        version = connection.exec_driver_sql("PRAGMA user_version").scalar_one()
        if version < 1:
            additions = {
                "subscriptions": {"channel_id": "VARCHAR(60)"},
                "videos": {"history_only": "BOOLEAN NOT NULL DEFAULT 0", "duration_seconds": "INTEGER"},
                "watch_history": {
                    "progress_seconds": "INTEGER DEFAULT 0",
                    "duration_seconds": "INTEGER DEFAULT 0",
                    "completed": "BOOLEAN DEFAULT 0",
                },
                "download_tasks": {"etag": "VARCHAR(500) DEFAULT ''"},
            }
            inspector = inspect(connection)
            for table, fields in additions.items():
                present = {column["name"] for column in inspector.get_columns(table)}
                for name, definition in fields.items():
                    if name not in present:
                        connection.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
            connection.exec_driver_sql(
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_subscriptions_channel_id ON subscriptions (channel_id)"
            )
            connection.exec_driver_sql("PRAGMA user_version=1")
        connection.commit()
