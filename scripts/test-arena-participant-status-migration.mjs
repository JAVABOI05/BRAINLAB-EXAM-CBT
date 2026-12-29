import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
try {
  await db.exec(`
    create schema if not exists public;
    create table public.competition_participants (
      id uuid primary key,
      status text not null default 'registered'
        check (status in ('registered', 'active', 'submitted', 'disqualified'))
    );
  `);

  const migration = await readFile(
    resolve(process.cwd(), "supabase/migrations/20261229130000_arena_participant_approval_statuses.sql"),
    "utf8"
  );
  await db.exec(migration);

  const allowed = ["registered", "pending_approval", "approved", "rejected", "active", "submitted", "disqualified"];
  for (const [index, status] of allowed.entries()) {
    await db.query(
      "insert into public.competition_participants (id, status) values ($1, $2)",
      [`00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, status]
    );
  }

  await assert.rejects(
    db.query(
      "insert into public.competition_participants (id, status) values ($1, $2)",
      ["00000000-0000-4000-8000-999999999999", "unrecognised"]
    ),
    /check constraint|violates check/i
  );

  const { rows } = await db.query("select status from public.competition_participants order by status");
  assert.equal(rows.length, allowed.length);
  console.log("PASS: all six Arena participant lifecycle statuses are accepted; invalid status is rejected.");
} finally {
  await db.close();
}
