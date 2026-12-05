#!/bin/bash
# Runs once, when the database volume is first created.
# Creates the runtime login role. It is NOT a superuser and does NOT own the tables,
# so PostgreSQL Row-Level Security policies always apply to it.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'society_app') THEN
    CREATE ROLE society_app LOGIN PASSWORD '${APP_DB_PASSWORD}';
  ELSE
    ALTER ROLE society_app LOGIN PASSWORD '${APP_DB_PASSWORD}';
  END IF;
END \$\$;
GRANT CONNECT ON DATABASE ${POSTGRES_DB} TO society_app;
SQL
