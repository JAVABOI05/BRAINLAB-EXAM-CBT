/**
 * Security remediation regression tests (PGlite, in-memory; no real database is touched).
 *
 *   F1  legacy exam-code fallback removed from start_organisation_assessment
 *   F2  custom_questions (answer keys) unreadable by signed-in users via the Data API
 *   F3  unused TRUNCATE / TRIGGER / REFERENCES privileges removed
 *
 * The harness uses the real table shapes, the LIVE function definition recovered from staging
 * (the rollback file, checked against its recorded md5) and the real migration / rollback files.
 * Only small helper functions the change does not touch (_err, _paper_json, redeem) are stubbed.
 */
import { PGlite } from "@electric-sql/pglite";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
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
// Normalise CRLF so the checks behave identically on Windows checkouts (core.autocrlf=true).
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n");

const F1 = "supabase/migrations/20261129130000_remove_legacy_exam_code_fallback_from_assessment_start.sql";
const F1_ROLLBACK = "supabase/rollbacks/20261129130000_remove_legacy_exam_code_fallback_from_assessment_start.rollback.sql";
const F3 = "supabase/migrations/20261129130100_revoke_unused_learning_assessments_privileges.sql";
const F3_ROLLBACK = "supabase/rollbacks/20261129130100_revoke_unused_learning_assessments_privileges.rollback.sql";
const F2 = "supabase/migrations/20261129130200_restrict_custom_questions_for_signed_in_users.sql";
const F2_ROLLBACK = "supabase/rollbacks/20261129130200_restrict_custom_questions_for_signed_in_users.rollback.sql";
const LIVE_MD5 = "cc2e1150b73e18fcb61e096949999206"; // md5 of the live definition recovered 2026-11-29

const LEARNER = "00000000-0000-0000-0000-0000000000c1";
const LEARNER_2 = "00000000-0000-0000-0000-0000000000c2";
const LEARNER_3 = "00000000-0000-0000-0000-0000000000c3";
const MEMBER = "00000000-0000-0000-0000-0000000000a1";
const OUTSIDER = "00000000-0000-0000-0000-0000000000b2";
const ADMIN = "00000000-0000-0000-0000-0000000000ad";
const ORG = "00000000-0000-0000-0000-00000000000a";

const LEGACY_CODE = "LEGACY-EXAM-0001";
const QUESTION_JSON = JSON.stringify([
  { prompt: "2 + 2 = ?", options: { A: "3", B: "4", C: "5", D: "6" }, correct_answer: "B" },
]);

const db = new PGlite();

async function asRole<T>(role: string, uid: string | null, fn: () => Promise<T>): Promise<T> {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid ?? ""]);
  await db.exec(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
  }
}

async function fails(role: string, uid: string | null, sql: string): Promise<string | null> {
  return asRole(role, uid, async () => {
    try {
      await db.exec(sql);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message.split("\n")[0] : String(error);
    }
  });
}

async function start(uid: string | null, assessmentId: string, code: string | null): Promise<Json> {
  return asRole("authenticated", uid, async () => {
    const result = await db.query<{ r: Json }>("select public.start_organisation_assessment($1::uuid, $2::text) as r", [assessmentId, code]);
    return result.rows[0]!.r;
  });
}

const one = async <T>(sql: string, params: unknown[] = []): Promise<T> => (await db.query<T>(sql, params)).rows[0] as T;

async function resetState(): Promise<void> {
  await db.exec(`
    delete from public.learning_practice_attempts;
    delete from public.learning_access_code_redemptions;
    update public.learning_access_codes set redemption_count = 0;
    update public.access_codes set is_used = false, used_by = null, used_at = null;
  `);
}

async function insertCode(plain: string, assessmentId: string, opts: { revoked?: boolean; expired?: boolean; max?: number; used?: number } = {}): Promise<string> {
  const permanent = !opts.expired;
  const row = await one<{ id: string }>(
    `insert into public.learning_access_codes
       (code_hash, code_hint, scope_type, assessment_id, permanent, expires_at, max_redemptions, redemption_count, revoked_at)
     values (encode(extensions.digest(upper(trim($1)), 'sha256'), 'hex'), 'hint', 'assessment', $2::uuid, $3, $4, $5, $6, $7)
     returning id`,
    [plain, assessmentId, permanent, permanent ? null : "2020-01-01T00:00:00Z", opts.max ?? 100, opts.used ?? 0, opts.revoked ? "2026-01-01T00:00:00Z" : null]
  );
  return row.id;
}

async function addAssessment(title: string, fields: string, values: unknown[] = []): Promise<string> {
  const row = await one<{ id: string }>(`insert into public.learning_assessments (title, ${fields}) values ($1, ${values.map((_, i) => `$${i + 2}`).join(", ")}) returning id`, [title, ...values]);
  return row.id;
}

function questionColumns(): string {
  const cols = ["subject", "section", "category", "passage_id", "passage_title", "passage_text", "question", "question_image_url", "question_image_alt", "correct_answer", "explanation", "explanation_image_url", "explanation_image_alt"];
  for (const letter of ["a", "b", "c", "d", "e"]) cols.push(`option_${letter}`, `option_${letter}_image_url`, `option_${letter}_image_alt`);
  return cols.map((c) => `${c} text`).join(", ");
}

async function buildHarness(): Promise<void> {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create schema extensions;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function extensions.digest(text, text) returns bytea language sql immutable
      as $$ select sha256(convert_to($1, 'UTF8')) $$;
    grant usage on schema auth, extensions, public to anon, authenticated, service_role;
    grant execute on function auth.uid() to anon, authenticated, service_role;
    grant execute on function extensions.digest(text, text) to authenticated, service_role;

    create table public.learning_organisations (id uuid primary key default gen_random_uuid(), name text, status text not null default 'active');
    create table public.learning_organisation_members (organisation_id uuid, user_id uuid, status text not null default 'active');
    create table public.learning_assessments (
      id uuid primary key default gen_random_uuid(),
      assessment_type text not null default 'academic_quiz', title text not null, description text,
      organisation_id uuid, question_source text not null default 'bank',
      subjects text[] not null default '{}', categories text[] not null default '{}',
      question_count integer not null default 1, duration_seconds integer, max_attempts integer not null default 0,
      starts_at timestamptz, ends_at timestamptz,
      access_code_required boolean not null default false, result_release text not null default 'after_submit',
      is_published boolean not null default false, created_by uuid,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      custom_questions jsonb default '[]'::jsonb, shuffle_questions boolean default true,
      pass_percentage integer default 70, status text default 'open', instructions text,
      slug text not null default replace(gen_random_uuid()::text, '-', ''),
      requires_sign_in boolean not null default true,
      check (ends_at is null or starts_at is null or ends_at > starts_at),
      check (assessment_type <> 'organisation_quiz' or organisation_id is not null)
    );
    create table public.learning_access_codes (
      id uuid primary key default gen_random_uuid(), code_hash text not null unique, code_hint text not null,
      scope_type text not null check (scope_type in ('membership','assessment','resource','organisation')),
      membership_type text, resource_key text, organisation_id uuid, assessment_id uuid references public.learning_assessments(id) on delete cascade,
      max_questions integer not null default 50, permanent boolean not null default false, expires_at timestamptz,
      max_redemptions integer not null default 1 check (max_redemptions between 1 and 100000),
      redemption_count integer not null default 0, revoked_at timestamptz, created_by uuid, created_at timestamptz not null default now(),
      check ((permanent and expires_at is null) or (not permanent and expires_at is not null))
    );
    create table public.learning_access_code_redemptions (
      id uuid primary key default gen_random_uuid(), access_code_id uuid not null references public.learning_access_codes(id),
      user_id uuid not null, entitlement_id uuid, redeemed_at timestamptz not null default now(), unique (access_code_id, user_id)
    );
    create table public.learning_practice_attempts (
      id uuid primary key default gen_random_uuid(), user_id uuid not null, assessment_id uuid, organisation_id uuid,
      attempt_type text not null, attempt_number integer not null default 1, access_code_id uuid,
      attempt_token uuid not null default gen_random_uuid(),
      selected_question_ids bigint[] not null check (cardinality(selected_question_ids) between 1 and 500),
      question_snapshot jsonb not null check (jsonb_typeof(question_snapshot) = 'array'),
      answers jsonb not null default '{}'::jsonb, status text not null default 'in_progress', score numeric, total numeric,
      auto_submitted boolean not null default false, started_at timestamptz not null default now(), deadline_at timestamptz,
      submitted_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
    );
    -- legacy CBT exam codes (same columns as staging)
    create table public.access_codes (
      id uuid primary key default gen_random_uuid(), code text not null, subject text, is_used boolean default false, used_by text,
      created_at timestamptz default now(), is_exported boolean default false, exported_at timestamptz, grants_plan text,
      validity_days integer, cohort text, used_at timestamptz, exam_session_id uuid
    );
    create table public.questions (id bigint primary key, is_active boolean not null default true, marks numeric, ${questionColumns()});
    create table public.question_exposure_history (user_id uuid, question_id bigint);

    create function public._err(p_code text, p_message text) returns jsonb language sql
      as $$ select jsonb_build_object('ok', false, 'error', p_code, 'message', p_message) $$;
    create function public._paper_json(p_ids bigint[]) returns jsonb language sql
      as $$ select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'question', q.question) order by array_position(p_ids, q.id)), '[]'::jsonb)
            from public.questions q where q.id = any(p_ids) $$;
    create function public.redeem_learning_access_code(p_code text) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
      declare c public.learning_access_codes%rowtype;
      begin
        select * into c from public.learning_access_codes where code_hash = encode(extensions.digest(upper(trim(p_code)), 'sha256'), 'hex');
        if not found then return public._err('invalid_code', 'This access code is invalid.'); end if;
        insert into public.learning_access_code_redemptions (access_code_id, user_id) values (c.id, auth.uid()) on conflict (access_code_id, user_id) do nothing;
        update public.learning_access_codes set redemption_count = (select count(*) from public.learning_access_code_redemptions r where r.access_code_id = c.id) where id = c.id;
        return jsonb_build_object('ok', true);
      end $$;
    create function public.learning_can_manage_all() returns boolean language sql stable
      as $$ select auth.uid() = '${ADMIN}'::uuid $$;
    grant execute on function public.learning_can_manage_all() to authenticated, service_role;

    -- LIVE posture on staging: blanket grant plus signed-in policies
    alter table public.learning_assessments enable row level security;
    grant all on table public.learning_assessments to authenticated, service_role;
    grant select on public.learning_organisation_members to authenticated;
    create policy learning_assessments_manage_admin on public.learning_assessments for all to authenticated
      using (public.learning_can_manage_all()) with check (public.learning_can_manage_all());
    create policy learning_assessments_read_published_scoped on public.learning_assessments for select to authenticated
      using (is_published and (organisation_id is null or exists (
        select 1 from public.learning_organisation_members m
        where m.organisation_id = learning_assessments.organisation_id and m.user_id = auth.uid() and m.status = 'active')));
  `);
}

function functionText(sql: string): string {
  const start = sql.indexOf("CREATE OR REPLACE FUNCTION");
  const end = sql.lastIndexOf("$function$") + "$function$".length;
  return sql.slice(start, end);
}

async function main(): Promise<void> {
  console.log("\nLearning-assessment security remediation (F1-F3) — isolated PGlite tests");
  await buildHarness();

  // ---- seed ----
  await db.exec(`insert into public.learning_organisations (id, name) values ('${ORG}', 'Org A');
    insert into public.learning_organisation_members values ('${ORG}', '${MEMBER}', 'active');
    insert into public.access_codes (code) values ('${LEGACY_CODE}'), ('LEGACY-EXAM-0002');
    insert into public.questions (id, subject, question, correct_answer, option_a, option_b, marks) values
      (1, 'Math', 'q1', 'A', 'x', 'y', 1), (2, 'Math', 'q2', 'B', 'x', 'y', 1), (3, 'Math', 'q3', 'A', 'x', 'y', 1);`);
  const A_CODE = await addAssessment("Code Protected", "question_source, access_code_required, is_published, custom_questions", ["custom_builder", true, true, QUESTION_JSON]);
  const A_OTHER = await addAssessment("Other Code Protected", "question_source, access_code_required, is_published, custom_questions", ["custom_builder", true, true, QUESTION_JSON]);
  const A_PUBLIC = await addAssessment("Public", "question_source, is_published, custom_questions", ["custom_builder", true, QUESTION_JSON]);
  const A_ORG = await addAssessment("Org Members Only", "assessment_type, organisation_id, question_source, is_published, custom_questions", ["organisation_quiz", ORG, "custom_builder", true, QUESTION_JSON]);
  const A_ORG_CODE = await addAssessment("Org With Code", "assessment_type, organisation_id, question_source, access_code_required, is_published, custom_questions", ["organisation_quiz", ORG, "custom_builder", true, true, QUESTION_JSON]);
  const A_COMP = await addAssessment("Competition", "assessment_type, question_source, is_published, custom_questions", ["competition", "custom_builder", true, QUESTION_JSON]);
  const A_BANK = await addAssessment("Bank Quiz", "question_source, subjects, question_count, is_published", ["bank", ["Math"], 2, true]);

  // ---------------- baseline: the LIVE definition ----------------
  console.log("\n  Baseline — live definition recovered from staging");
  const rollbackSql = read(F1_ROLLBACK);
  const baselineText = functionText(rollbackSql);
  check("recovered baseline matches the recorded live md5", createHash("md5").update(baselineText + "\n").digest("hex") === LIVE_MD5, createHash("md5").update(baselineText + "\n").digest("hex"));
  await db.exec(rollbackSql);
  await db.exec(`revoke execute on function public.start_organisation_assessment(uuid, text) from public, anon;
                 grant execute on function public.start_organisation_assessment(uuid, text) to authenticated, service_role;`);
  await insertCode("SCOPED-CODE-OTHER", A_OTHER);

  const legacyBefore = await start(LEARNER, A_CODE, LEGACY_CODE);
  const legacyRow = await one<{ is_used: boolean; used_by: string | null }>("select is_used, used_by from public.access_codes where code = $1", [LEGACY_CODE]);
  check("(documents F1) a legacy exam code unlocks a code-protected assessment", legacyBefore.ok === true);
  check("(documents F1) ...and the legacy exam code is consumed", legacyRow.is_used === true && legacyRow.used_by === LEARNER);
  await resetState();

  // ---------------- F1 ----------------
  console.log("\n  F1 — legacy exam-code fallback removed");
  const f1Sql = read(F1);
  await db.exec(f1Sql);
  check("F1 migration applies on top of the live definition", true);
  const rerunF1 = await fails("postgres", null, f1Sql);
  check("F1 migration is safe to re-run", rerunF1 === null, rerunF1 ?? "");

  const OLD_BLOCK = `    IF NOT FOUND THEN
      -- Check access_codes table as fallback
      IF EXISTS (
        SELECT 1 FROM public.access_codes
        WHERE upper(trim(code)) = upper(trim(p_access_code))
          AND is_used = false
      ) THEN
        UPDATE public.access_codes
        SET is_used = true, used_by = v_user::text, used_at = now()
        WHERE upper(trim(code)) = upper(trim(p_access_code));
      ELSE
        RETURN public._err('invalid_assessment_code', 'The access code or PIN entered is invalid for this assessment.');
      END IF;
    ELSE
`;
  const NEW_BLOCK = `    IF NOT FOUND THEN
      -- Only codes issued for THIS assessment (learning_access_codes) are accepted.
      -- Legacy CBT exam codes (access_codes) must never unlock, or be consumed by, an assessment.
      RETURN public._err('invalid_assessment_code', 'The access code or PIN entered is invalid for this assessment.');
    ELSE
`;
  const migrationText = functionText(f1Sql);
  check("migration differs from the live definition ONLY by the removed fallback branch", migrationText.includes(NEW_BLOCK) && migrationText.replace(NEW_BLOCK, OLD_BLOCK) === baselineText);
  check("migration function no longer references the legacy access_codes table", !/public\.access_codes/.test(migrationText));

  const legacyAfter = await start(LEARNER, A_CODE, LEGACY_CODE);
  check("legacy exam code is rejected", legacyAfter.ok === false && legacyAfter.error === "invalid_assessment_code", JSON.stringify(legacyAfter));
  check("padded / lower-case legacy code is also rejected", (await start(LEARNER, A_CODE, `  ${LEGACY_CODE.toLowerCase()} `)).error === "invalid_assessment_code");
  const untouched = await one<{ is_used: boolean; used_by: string | null }>("select is_used, used_by from public.access_codes where code = $1", [LEGACY_CODE]);
  check("rejected legacy code is NOT consumed", untouched.is_used === false && untouched.used_by === null);
  check("no attempt is created by a rejected code", (await one<{ n: number }>("select count(*)::int n from public.learning_practice_attempts")).n === 0);

  await insertCode("SCOPED-OK-0001", A_CODE);
  const ok = await start(LEARNER, A_CODE, "scoped-ok-0001");
  const attempt = await one<{ access_code_id: string | null; snapshot_answer: string | null; attempt_type: string }>(
    "select access_code_id, question_snapshot->0->>'correct_answer' as snapshot_answer, attempt_type from public.learning_practice_attempts where user_id = $1", [LEARNER]);
  check("a valid scoped code (case-insensitive) starts the assessment", ok.ok === true && attempt.access_code_id !== null);
  check("candidate paper contains no answer key, server snapshot keeps it", !JSON.stringify(ok.questions).includes("correct_answer") && attempt.snapshot_answer === "B");
  check("redemption is recorded exactly once", (await one<{ n: number }>("select redemption_count n from public.learning_access_codes where assessment_id = $1 and code_hint = 'hint' and code_hash <> ''", [A_CODE])).n === 1);
  check("a code issued for a DIFFERENT assessment is rejected", (await start(LEARNER_2, A_CODE, "SCOPED-CODE-OTHER")).error === "invalid_assessment_code");
  check("missing code → access_code_required", (await start(LEARNER_2, A_CODE, null)).error === "access_code_required");
  await insertCode("SCOPED-REVOKED-1", A_CODE, { revoked: true });
  await insertCode("SCOPED-EXPIRED-1", A_CODE, { expired: true });
  await insertCode("SCOPED-FULL-0001", A_CODE, { max: 1, used: 1 });
  check("revoked code → code_revoked", (await start(LEARNER_2, A_CODE, "SCOPED-REVOKED-1")).error === "code_revoked");
  check("expired code → code_expired", (await start(LEARNER_2, A_CODE, "SCOPED-EXPIRED-1")).error === "code_expired");
  check("fully redeemed code → code_fully_redeemed", (await start(LEARNER_2, A_CODE, "SCOPED-FULL-0001")).error === "code_fully_redeemed");
  check("signed-out caller → authentication_required", (await start(null, A_CODE, "SCOPED-OK-0001")).error === "authentication_required");
  check("anonymous role cannot execute the function at all", (await fails("anon", null, `select public.start_organisation_assessment('${A_CODE}', null)`)) !== null);

  console.log("\n  F1 — existing assessment workflows preserved");
  check("public assessment starts with no code", (await start(LEARNER_3, A_PUBLIC, null)).ok === true);
  check("organisation member starts a members-only assessment", (await start(MEMBER, A_ORG, null)).ok === true);
  check("non-member is still refused a members-only assessment", (await start(OUTSIDER, A_ORG, null)).error === "organisation_membership_required");
  await insertCode("SCOPED-ORG-0001", A_ORG_CODE);
  check("non-member with a valid scoped code starts an organisation assessment", (await start(OUTSIDER, A_ORG_CODE, "SCOPED-ORG-0001")).ok === true);
  await db.exec(`update public.learning_organisations set status = 'suspended' where id = '${ORG}'`);
  check("inactive organisation still blocks its assessments", (await start(MEMBER, A_ORG, null)).error === "organisation_unavailable");
  await db.exec(`update public.learning_organisations set status = 'active' where id = '${ORG}'`);
  check("competition attempts keep attempt_type 'competition'", (await start(LEARNER, A_COMP, null)).ok === true &&
    (await one<{ attempt_type: string }>("select attempt_type from public.learning_practice_attempts where assessment_id = $1", [A_COMP])).attempt_type === "competition");
  check("academic quizzes keep attempt_type 'organisation_quiz'", (await one<{ attempt_type: string }>("select attempt_type from public.learning_practice_attempts where assessment_id = $1 limit 1", [A_PUBLIC])).attempt_type === "organisation_quiz");
  const bank = await start(LEARNER, A_BANK, null);
  check("question-bank assessments still start with the requested number of questions", bank.ok === true && Array.isArray(bank.questions) && bank.questions.length === 2);
  await db.exec(`update public.learning_assessments set starts_at = now() + interval '1 day', ends_at = now() + interval '2 days' where id = '${A_PUBLIC}'`);
  check("start time still enforced", (await start(LEARNER_2, A_PUBLIC, null)).error === "assessment_not_started");
  await db.exec(`update public.learning_assessments set starts_at = now() - interval '2 days', ends_at = now() - interval '1 day' where id = '${A_PUBLIC}'`);
  check("end time still enforced at start", (await start(LEARNER_2, A_PUBLIC, null)).error === "assessment_closed");
  await db.exec(`update public.learning_assessments set starts_at = null, ends_at = null, max_attempts = 1 where id = '${A_PUBLIC}'`);
  await resetState();
  await start(LEARNER_2, A_PUBLIC, null);
  check("attempt limit still enforced", (await start(LEARNER_2, A_PUBLIC, null)).error === "attempt_limit_reached");
  const meta = await one<{ prosecdef: boolean; owner: string; config: string[]; anon: boolean; authed: boolean; service: boolean }>(
    `select p.prosecdef, pg_get_userbyid(p.proowner) as owner, p.proconfig as config,
            has_function_privilege('anon', p.oid, 'execute') as anon,
            has_function_privilege('authenticated', p.oid, 'execute') as authed,
            has_function_privilege('service_role', p.oid, 'execute') as service
     from pg_proc p where p.proname = 'start_organisation_assessment'`);
  check("function remains SECURITY DEFINER with a pinned search_path", meta.prosecdef === true && (meta.config ?? []).some((c) => c.startsWith("search_path=")));
  check("grants preserved: signed-in and service_role can run it, anonymous cannot", meta.authed && meta.service && !meta.anon);

  await resetState();
  await db.exec(rollbackSql);
  check("F1 rollback restores the live behaviour (documented, re-opens F1)", (await start(LEARNER, A_CODE, LEGACY_CODE)).ok === true);
  await resetState();
  await db.exec(f1Sql);
  check("F1 can be re-applied after a rollback", (await start(LEARNER, A_CODE, LEGACY_CODE)).error === "invalid_assessment_code");
  await resetState();

  // ---------------- F3 ----------------
  console.log("\n  F3 — unused table privileges removed");
  const priv = async (p: string): Promise<boolean> =>
    (await one<{ ok: boolean }>(`select has_table_privilege('authenticated', 'public.learning_assessments', '${p}') as ok`)).ok;
  check("(documents F3) signed-in users currently hold TRUNCATE, TRIGGER, REFERENCES", (await priv("TRUNCATE")) && (await priv("TRIGGER")) && (await priv("REFERENCES")));
  const f3Sql = read(F3);
  await db.exec(f3Sql);
  check("F3 revokes TRUNCATE, TRIGGER and REFERENCES", !(await priv("TRUNCATE")) && !(await priv("TRIGGER")) && !(await priv("REFERENCES")));
  check("F3 leaves SELECT, INSERT, UPDATE, DELETE untouched", (await priv("SELECT")) && (await priv("INSERT")) && (await priv("UPDATE")) && (await priv("DELETE")));
  check("F3 is safe to re-run", (await fails("postgres", null, f3Sql)) === null);

  const titleOf = async (id: string): Promise<string> => (await one<{ title: string }>("select title from public.learning_assessments where id = $1", [id])).title;
  check("learner still cannot insert (row-level security)", (await fails("authenticated", LEARNER, "insert into public.learning_assessments (title) values ('x')")) !== null);
  await asRole("authenticated", LEARNER, async () => { await db.exec(`update public.learning_assessments set title = 'hacked' where id = '${A_PUBLIC}'`); });
  check("learner cannot update an assessment", (await titleOf(A_PUBLIC)) === "Public");
  await asRole("authenticated", LEARNER, async () => { await db.exec(`delete from public.learning_assessments where id = '${A_COMP}'`); });
  check("learner cannot delete an assessment", (await one<{ n: number }>("select count(*)::int n from public.learning_assessments where id = $1", [A_COMP])).n === 1);
  await asRole("authenticated", ADMIN, async () => { await db.exec(`update public.learning_assessments set is_published = false where id = '${A_COMP}'`); });
  check("admin can still publish / unpublish from the browser", (await one<{ p: boolean }>("select is_published p from public.learning_assessments where id = $1", [A_COMP])).p === false);
  await db.exec(`update public.learning_assessments set is_published = true where id = '${A_COMP}'`);
  await asRole("authenticated", ADMIN, async () => { await db.exec("insert into public.learning_assessments (title) values ('admin created')"); });
  check("admin can still create assessments", (await one<{ n: number }>("select count(*)::int n from public.learning_assessments where title = 'admin created'")).n === 1);
  await db.exec(read(F3_ROLLBACK));
  check("F3 rollback restores the previous privileges", (await priv("TRUNCATE")) && (await priv("TRIGGER")) && (await priv("REFERENCES")));
  await db.exec(f3Sql);

  // ---------------- F2 ----------------
  console.log("\n  F2 — custom_questions unreadable by signed-in users");
  const before = await asRole("authenticated", LEARNER, async () => (await db.query<{ custom_questions: unknown }>(`select custom_questions from public.learning_assessments where id = '${A_PUBLIC}'`)).rows[0]);
  check("(documents F2) a signed-in learner can currently read the answer key", JSON.stringify(before?.custom_questions ?? "").includes("correct_answer"));
  const f2Sql = read(F2);
  await db.exec(f2Sql);
  check("F2 is safe to re-run", (await fails("postgres", null, f2Sql)) === null);
  check("learner cannot select custom_questions", /permission denied/i.test((await fails("authenticated", LEARNER, "select custom_questions from public.learning_assessments")) ?? ""));
  check("learner cannot select * (fail-closed)", /permission denied/i.test((await fails("authenticated", LEARNER, "select * from public.learning_assessments")) ?? ""));
  check("organisation member cannot read the key either", (await fails("authenticated", MEMBER, "select custom_questions from public.learning_assessments")) !== null);
  check("admin via the Data API cannot read it either (admin tooling uses the server-side route)", (await fails("authenticated", ADMIN, "select custom_questions from public.learning_assessments")) !== null);

  const columns = (await db.query<{ column_name: string }>("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'learning_assessments' order by ordinal_position")).rows.map((r) => r.column_name);
  const blocked: string[] = [];
  for (const column of columns.filter((c) => c !== "custom_questions")) {
    const error = await fails("authenticated", LEARNER, `select ${column} from public.learning_assessments limit 1`);
    if (error) blocked.push(column);
  }
  check(`every other column (${columns.length - 1}) stays readable`, blocked.length === 0, blocked.join(","));
  check("custom_questions is the only column hidden from signed-in users", (await one<{ n: number }>(
    `select count(*)::int n from information_schema.columns where table_schema='public' and table_name='learning_assessments' and not has_column_privilege('authenticated','public.learning_assessments', column_name, 'SELECT')`)).n === 1);

  // Every real browser-side select list must keep working (and never name the answer column).
  const lists: { file: string; list: string }[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(join(ROOT, dir))) {
      const rel = `${dir}/${name}`;
      if (statSync(join(ROOT, rel)).isDirectory()) { if (name !== "api") walk(rel); continue; }
      if (!/\.(ts|tsx)$/.test(name)) continue;
      const source = read(rel);
      for (const m of source.matchAll(/\.from\("learning_assessments"\)\s*\.select\(\s*"([^"]*)"/g)) lists.push({ file: rel, list: m[1]! });
    }
  };
  walk("app");
  check(`found the browser-side learning_assessments select lists (${lists.length})`, lists.length >= 6, String(lists.length));
  check("no browser select asks for custom_questions or *", lists.every(({ list }) => !/custom_questions|\*/.test(list)));
  const brokenLists: string[] = [];
  for (const { file, list } of lists) {
    const error = await fails("authenticated", LEARNER, `select ${list} from public.learning_assessments limit 1`);
    if (error) brokenLists.push(`${file}: ${error}`);
  }
  check("every existing browser select list still works for signed-in users", brokenLists.length === 0, brokenLists.join(" | "));

  const service = await asRole("service_role", null, async () => (await db.query<{ custom_questions: unknown }>(`select custom_questions from public.learning_assessments where id = '${A_PUBLIC}'`)).rows[0]);
  check("service_role (admin API routes) can still read custom_questions", JSON.stringify(service?.custom_questions ?? "").includes("correct_answer"));
  await insertCode("SCOPED-POST-F2", A_CODE);
  const afterF2 = await start(LEARNER_3, A_CODE, "SCOPED-POST-F2");
  const snapshot = await one<{ a: string | null }>("select question_snapshot->0->>'correct_answer' a from public.learning_practice_attempts where user_id = $1 and assessment_id = $2", [LEARNER_3, A_CODE]);
  check("start RPC (SECURITY DEFINER) still reads custom questions and snapshots the key", afterF2.ok === true && snapshot.a === "B");
  await db.exec("alter table public.learning_assessments add column future_column text");
  check("a column added later is NOT readable until granted (fail-closed)", (await fails("authenticated", LEARNER, "select future_column from public.learning_assessments")) !== null);
  await db.exec("alter table public.learning_assessments drop column future_column");
  await db.exec(read(F2_ROLLBACK));
  check("F2 rollback restores table-wide SELECT (re-opens F2)", (await fails("authenticated", LEARNER, "select custom_questions from public.learning_assessments")) === null);
  await db.exec(f2Sql);
  check("F2 can be re-applied after a rollback", (await fails("authenticated", LEARNER, "select custom_questions from public.learning_assessments")) !== null);

  // ---------------- repository hygiene ----------------
  console.log("\n  Repository hygiene");
  const migrations = readdirSync(join(ROOT, "supabase/migrations"));
  check("no rollback file is placed in supabase/migrations for the new versions", !migrations.some((f) => /^202611(29|3)/.test(f) && /rollback/i.test(f)));
  const rollbacks = readdirSync(join(ROOT, "supabase/rollbacks"));
  for (const version of ["20261129120000", "20261129130000", "20261129130100", "20261129130200"]) {
    check(`rollback exists outside migrations for ${version}`, rollbacks.some((f) => f.startsWith(version) && f.endsWith(".rollback.sql")));
  }

  console.log(`\n  RESULTS: ${passed} PASSED, ${failed} FAILED\n`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
