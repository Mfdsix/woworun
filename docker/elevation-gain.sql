-- Adds the elevation_gain_m column (PR #21) to an existing Walk Log database.
-- Run once on a server whose Postgres volume predates the elevation gain:
--
--   docker compose exec -T db psql -U walklog -d walklog < docker/elevation-gain.sql
--
-- Safe to re-run.

ALTER TABLE "manual_activities" ADD COLUMN IF NOT EXISTS "elevation_gain_m" DOUBLE PRECISION;
