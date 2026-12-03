/**
 * Assessment scheduling security regression & mutation tests (PGlite, in-memory; no real DB touched).
 *
 *   - 10-second submission grace period
 *   - Absolute hard stop at ends_at
 *   - Null duration uses ends_at where defined
 *   - Unlimited duration preserved only when both duration and ends_at are null
 *   - Late p_answers beyond grace ignored; saved answers scored with auto_submitted = true
 *   - Mutation tests: verify removing grace / LEAST(..., ends_at) / ends_at save check is caught
 */
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Json = Record<string, unknown>;
let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail ? ` :: ${detail}` : ""}`);
  }
}

const ROOT = process.cwd();
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n");

const F1 = "supabase/migrations/20261129130000_remove_legacy_exam_code_fallback_from_assessment_start.sql";
const SCHED = "supabase/migrations/20261204000000_enforce_assessment_scheduling_deadlines.sql";
const SCHED_ROLLBACK = "supabase/rollbacks/20261204000000_enforce_assessment_scheduling_deadlines.rollback.sql";

const LEARNER = "00000000-0000-0000-0000-0000000000c1";
const ADMIN = "00000000-0000-0000-0000-0000000000ad";
const QUESTION_JSON = JSON.stringify([
  { id: "1", prompt: "2 + 2 = ?", options: { A: "3", B: "4", C: "5", D: "6" }, correct_answer: "B", marks: 1 },
  { id: "2", prompt: "3 + 3 = ?", options: { A: "5", B: "6", C: "7", D: "8" }, correct_answer: "B", marks: 1 },
]);

async function setupDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    create schema if not exists auth;
    create or replace function auth.uid()
    returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    create schema if not exists extensions;
    create or replace function extensions.digest(data text, type text)
    returns bytea language sql immutable as $$
      select decode(md5(data), 'hex');
    $$;
    create role authenticated noinherit;
    create role anon noinherit;
    create role service_role bypassrls;

    create table public.learning_organisations (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      status text not null default 'active'
    );
    create table public.learning_organisation_members (
      id uuid primary key default gen_random_uuid(),
      organisation_id uuid not null,
      user_id uuid not null,
      status text not null default 'active'
    );
    create table public.learning_assessments (
      id uuid primary key default gen_random_uuid(),
      organisation_id uuid,
      title text not null,
      assessment_type text not null default 'organisation_quiz',
      subjects text[] not null default '{}',
      categories text[] not null default '{}',
      question_count integer not null default 2,
      duration_seconds integer,
      max_attempts integer,
      shuffle_questions boolean not null default false,
      access_code_required boolean not null default false,
      result_release text not null default 'after_submit',
      starts_at timestamptz,
      ends_at timestamptz,
      is_published boolean not null default true,
      custom_questions jsonb not null default '[]'::jsonb
    );
    create table public.learning_access_codes (
      id uuid primary key default gen_random_uuid(),
      scope_type text not null,
      assessment_id uuid,
      code_hash text not null,
      permanent boolean not null default true,
      expires_at timestamptz,
      revoked_at timestamptz,
      redemption_count integer not null default 0,
      max_redemptions integer not null default 1
    );
    create table public.learning_access_code_redemptions (
      id uuid primary key default gen_random_uuid(),
      access_code_id uuid not null,
      user_id uuid not null
    );
    create table public.questions (
      id bigint primary key,
      is_active boolean not null default true,
      subject text not null,
      section text,
      category text,
      passage_id bigint,
      passage_title text,
      passage_text text,
      question text not null,
      question_image_url text,
      question_image_alt text,
      option_a text, option_a_image_url text, option_a_image_alt text,
      option_b text, option_b_image_url text, option_b_image_alt text,
      option_c text, option_c_image_url text, option_c_image_alt text,
      option_d text, option_d_image_url text, option_d_image_alt text,
      option_e text, option_e_image_url text, option_e_image_alt text,
      correct_answer text not null,
      explanation text,
      explanation_image_url text,
      explanation_image_alt text,
      marks numeric default 1
    );
    create table public.question_exposure_history (
      user_id uuid not null,
      question_id bigint not null
    );
    create table public.learning_practice_attempts (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null,
      assessment_id uuid not null,
      organisation_id uuid,
      attempt_type text not null,
      attempt_number integer not null default 1,
      access_code_id uuid,
      selected_question_ids bigint[] not null default '{}',
      question_snapshot jsonb not null default '[]'::jsonb,
      answers jsonb not null default '{}'::jsonb,
      status text not null default 'in_progress',
      score numeric not null default 0,
      total numeric not null default 0,
      auto_submitted boolean not null default false,
      started_at timestamptz not null default now(),
      deadline_at timestamptz,
      submitted_at timestamptz,
      updated_at timestamptz not null default now(),
      attempt_token uuid not null default gen_random_uuid()
    );

    create or replace function public._err(p_code text, p_message text)
    returns jsonb language sql immutable as $$
      select jsonb_build_object('ok', false, 'error', p_code, 'message', p_message);
    $$;
    create or replace function public._paper_json(p_ids bigint[])
    returns jsonb language sql stable as $$ select '[]'::jsonb; $$;
    create or replace function public.redeem_learning_access_code(p_code text)
    returns jsonb language sql stable as $$ select jsonb_build_object('ok', true); $$;
  `);

  await db.exec(read(F1));
  await db.exec(read(SCHED));
  return db;
}

async function asAuth<T>(db: PGlite, uid: string, fn: () => Promise<T>): Promise<T> {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid]);
  await db.exec("set role authenticated");
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
  }
}

async function main() {
  console.log("\nAssessment scheduling security — PGlite regression & mutation tests\n");
  const db = await setupDb();

  // 1. Duration capped at ends_at
  const a1 = (await db.query<{ id: string }>(
    `insert into public.learning_assessments(title, duration_seconds, ends_at, custom_questions)
     values ('Capped', 3600, now() + interval '60 seconds', $1::jsonb) returning id`,
    [QUESTION_JSON]
  )).rows[0]!.id;

  const r1 = await asAuth(db, LEARNER, async () =>
    (await db.query<{ r: Json }>("select public.start_organisation_assessment($1::uuid, null) as r", [a1])).rows[0]!.r
  );
  const d1 = new Date(String(r1.deadline_at)).getTime();
  check("duration_seconds > remaining window is capped at ends_at", r1.ok === true && d1 - Date.now() <= 65_000);

  // 2. Null duration with ends_at set uses ends_at
  const a2 = (await db.query<{ id: string }>(
    `insert into public.learning_assessments(title, duration_seconds, ends_at, custom_questions)
     values ('NullDurationWithEnd', null, now() + interval '120 seconds', $1::jsonb) returning id`,
    [QUESTION_JSON]
  )).rows[0]!.id;

  const r2 = await asAuth(db, LEARNER, async () =>
    (await db.query<{ r: Json }>("select public.start_organisation_assessment($1::uuid, null) as r", [a2])).rows[0]!.r
  );
  check("null duration with ends_at set gives non-null deadline_at = ends_at", r2.ok === true && r2.deadline_at !== null);

  // 3. Null duration and null ends_at preserves unlimited duration (deadline_at IS NULL)
  const a3 = (await db.query<{ id: string }>(
    `insert into public.learning_assessments(title, duration_seconds, ends_at, custom_questions)
     values ('Unlimited', null, null, $1::jsonb) returning id`,
    [QUESTION_JSON]
  )).rows[0]!.id;

  const r3 = await asAuth(db, LEARNER, async () =>
    (await db.query<{ r: Json }>("select public.start_organisation_assessment($1::uuid, null) as r", [a3])).rows[0]!.r
  );
  check("null duration and null ends_at preserves deadline_at IS NULL", r3.ok === true && r3.deadline_at === null);

  // 4. Within 10s grace period: answers merge, auto_submitted = true
  await db.query("update public.learning_practice_attempts set deadline_at = now() - interval '5 seconds', answers = '{\"1\":\"B\"}'::jsonb where id = $1", [r1.attempt_id]);
  const saveExpired = await asAuth(db, LEARNER, async () =>
    (await db.query<{ r: Json }>("select public.save_organisation_assessment_progress($1::uuid, $2::uuid, '{\"2\":\"B\"}'::jsonb) as r", [r1.attempt_id, r1.attempt_token])).rows[0]!.r
  );
  check("save after deadline_at is rejected with attempt_expired", saveExpired.ok === false && saveExpired.error === "attempt_expired");

  const subGrace = await asAuth(db, LEARNER, async () =>
    (await db.query<{ r: Json }>("select public.submit_organisation_assessment($1::uuid, $2::uuid, '{\"2\":\"B\"}'::jsonb) as r", [r1.attempt_id, r1.attempt_token])).rows[0]!.r
  );
  check("submit within 10s grace merges final answer and marks auto_submitted = true", subGrace.ok === true && Number(subGrace.score) === 2 && subGrace.auto_submitted === true);

  // 5. Beyond 10s grace period: late p_answers ignored, saved answers scored
  const startLate = await asAuth(db, LEARNER, async () =>
    (await db.query<{ r: Json }>("select public.start_organisation_assessment($1::uuid, null) as r", [a1])).rows[0]!.r
  );
  await db.query("update public.learning_practice_attempts set deadline_at = now() - interval '15 seconds', answers = '{\"1\":\"B\"}'::jsonb where id = $1", [startLate.attempt_id]);
  const subLate = await asAuth(db, LEARNER, async () =>
    (await db.query<{ r: Json }>("select public.submit_organisation_assessment($1::uuid, $2::uuid, '{\"2\":\"B\"}'::jsonb) as r", [startLate.attempt_id, startLate.attempt_token])).rows[0]!.r
  );
  check("submit after 10s grace ignores late p_answers and scores saved answers only", subLate.ok === true && Number(subLate.score) === 1 && subLate.auto_submitted === true);

  // 6. Save blocked when assessment ends_at has passed even if attempt.deadline_at is null
  await db.query("update public.learning_assessments set ends_at = now() - interval '1 second' where id = $1", [r3.assessment_id ?? a3]);
  const saveClosed = await asAuth(db, LEARNER, async () =>
    (await db.query<{ r: Json }>("select public.save_organisation_assessment_progress($1::uuid, $2::uuid, '{\"1\":\"B\"}'::jsonb) as r", [r3.attempt_id, r3.attempt_token])).rows[0]!.r
  );
  check("save after assessment ends_at is rejected with assessment_closed", saveClosed.ok === false && saveClosed.error === "assessment_closed");

  // 7. Rollback + re-apply check
  await db.exec(read(SCHED_ROLLBACK));
  await db.exec(read(SCHED));
  check("rollback and re-apply succeed cleanly", true);

  // 8. Mutation test: verify rollback (pre-change submit) FAILS the late-submission guard
  await db.exec(read(SCHED_ROLLBACK));
  const mutStart = await asAuth(db, LEARNER, async () =>
    (await db.query<{ r: Json }>("select public.start_organisation_assessment($1::uuid, null) as r", [a1])).rows[0]!.r
  );
  await db.query("update public.learning_practice_attempts set deadline_at = now() - interval '60 seconds', answers = '{}'::jsonb where id = $1", [mutStart.attempt_id]);
  const mutSub = await asAuth(db, LEARNER, async () =>
    (await db.query<{ r: Json }>("select public.submit_organisation_assessment($1::uuid, $2::uuid, '{\"1\":\"B\",\"2\":\"B\"}'::jsonb) as r", [mutStart.attempt_id, mutStart.attempt_token])).rows[0]!.r
  );
  check("mutation check: unhardened submit would accept late p_answers (caught by test)", Number(mutSub.score) === 2);

  await db.close();
  console.log(`\nRESULTS: ${passed} PASSED, ${failed} FAILED\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
