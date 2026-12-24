import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient, getUserFromRequest, resolveAdminRole } from "../../../lib/supabaseServer";
import { getStudentSubscriptionAndEntitlements } from "../../../lib/subscriptionEntitlements";
import crypto from "crypto";
import { generateExamPaper, freezeAttemptSnapshot, resolveUtme4Subjects, isAcademicSubject } from "../../../lib/examEngine";
import { getMaintenanceModeConfig } from "../../../lib/platformConfig";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const { code = "", name = "", phone = "", elective = "", subjects = [] } = body;

    const supabase = getSupabaseServerClient();
    // Exposure history is keyed only from a verified Supabase user, never a client-supplied ID.
    const registeredUser = await getUserFromRequest(request);
    const suppliedCode = String(code || "").trim().toUpperCase();
    const cleanName = String(name || "").trim() || "Candidate";
    const cleanPhone = String(phone || "").trim() || "08000000000";

    // Read the authoritative access policy before using the supplied code for
    // recovery, maintenance checks, or a new attempt. Disabled codes are ignored.
    const { data: policyRows, error: policyError } = await supabase
      .from("exam_config")
      .select("config_key, config_value")
      .in("config_key", ["access_code_required", "premium_mock_only"]);

    if (policyError) {
      console.error("[exam/start] Access policy lookup failed:", policyError.message);
      return NextResponse.json(
        { ok: false, error: "access_policy_unavailable", message: "Exam access settings are temporarily unavailable. Please try again shortly." },
        { status: 503 }
      );
    }

    const policyValues = new Map((policyRows || []).map((row) => [row.config_key, row.config_value]));
    const readPolicyBoolean = (value: unknown, fallback: boolean) => {
      if (typeof value === "boolean") return value;
      if (typeof value === "string") return value.trim().toLowerCase() === "true";
      return fallback;
    };
    const accessCodeRequired = readPolicyBoolean(policyValues.get("access_code_required"), true);
    const premiumMockOnly = readPolicyBoolean(policyValues.get("premium_mock_only"), false);

    // Resolve paid/admin entitlement before selecting a launch mode. Premium
    // students and verified administrators do not need to submit a voucher.
    let hasPremiumMockAccess = false;
    if (registeredUser && (premiumMockOnly || accessCodeRequired)) {
      try {
        const adminRole = await resolveAdminRole(registeredUser.id);
        if (adminRole) {
          hasPremiumMockAccess = true;
        } else {
          const entitlement = await getStudentSubscriptionAndEntitlements(registeredUser.id);
          hasPremiumMockAccess =
            entitlement.isSubscribed &&
            ["premium", "plus", "pro", "apex", "admin_vip"].includes(String(entitlement.planId || "").toLowerCase());
        }
      } catch (entitlementError) {
        console.error("[exam/start] Could not verify premium mock eligibility:", entitlementError);
      }
    }

    const cleanCode = accessCodeRequired && !hasPremiumMockAccess ? suppliedCode : "";
    const sessionCode = cleanCode || "OPEN-CBT";

    // Maintenance Mode Guard
    const maintenance = await getMaintenanceModeConfig().catch(() => null);
    if (maintenance?.cbt_maintenance_enabled) {
      let bypass = false;
      if (maintenance.allow_admin_bypass && registeredUser) {
        try {
          const { resolveAdminRole } = await import("../../../lib/supabaseServer");
          const adminRole = await resolveAdminRole(registeredUser.id);
          if (adminRole) bypass = true;
        } catch {}
      }

      let hasActiveAttempt = false;
      const { data: activeAttemptForMaintenance, error: activeAttemptCheckError } = await supabase
        .from("exam_sessions")
        .select("id")
        .eq("phone", cleanPhone)
        .eq("access_code", sessionCode)
        .eq("status", "started")
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!activeAttemptCheckError) hasActiveAttempt = Boolean(activeAttemptForMaintenance);

      if (!bypass && !hasActiveAttempt) {
        return NextResponse.json(
          {
            ok: false,
            error: "cbt_maintenance",
            title: maintenance.title || "CBT Examination Engine Maintenance",
            message: maintenance.message || "The CBT Examination Engine is currently undergoing scheduled maintenance.",
            estimated_resumption: maintenance.estimated_resumption,
          },
          { status: 503 }
        );
      }
    }

    // Recover an existing active attempt before checking new-attempt eligibility or consuming its PIN.
    const { data: existingSession, error: existingSessionError } = await supabase
      .from("exam_sessions")
      .select("id, attempt_token, status, deadline_at, last_saved_at, phone, access_code, is_master_code")
      .eq("phone", cleanPhone)
      .eq("access_code", sessionCode)
      .eq("status", "started")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingSessionError) {
      console.error("[exam/start] Could not inspect an existing candidate attempt:", existingSessionError.message);
      return NextResponse.json(
        { ok: false, error: "recovery_lookup_failed", message: "We could not verify your previous examination. Please try again." },
        { status: 503 }
      );
    }

    if (existingSession) {
      // A shared master code or OPEN-CBT has no candidate-specific secret. Do not
      // treat a phone number alone as proof of identity for recovering that attempt.
      if (existingSession.is_master_code || sessionCode === "OPEN-CBT") {
        return NextResponse.json(
          { ok: false, error: "recovery_identity_required", message: "This attempt used shared/open access and cannot be safely recovered using a phone number alone. Contact the invigilator for identity verification." },
          { status: 403 }
        );
      }
      const { data: recovered, error: recoveryError } = await supabase.rpc("resume_exam", {
        p_session: existingSession.id,
        p_token: existingSession.attempt_token,
      });
      if (recoveryError || !recovered || recovered.ok === false) {
        console.error("[exam/start] Existing attempt recovery failed:", recoveryError?.message || recovered?.message);
        return NextResponse.json(
          { ok: false, error: recovered?.error || "recovery_failed", message: recovered?.message || "Your previous examination could not be restored. Please contact the invigilator." },
          { status: 409 }
        );
      }
      if (recovered.finished) return NextResponse.json({ ...recovered, resumed: true, last_saved_at: existingSession.last_saved_at });
      const recoveredQuestions = Array.isArray(recovered.questions) ? recovered.questions : [];
      if (recoveredQuestions.length === 0) {
        return NextResponse.json(
          { ok: false, error: "recovery_paper_unavailable", message: "Your saved examination was found, but its question paper could not be loaded. Please contact the invigilator; do not start a new attempt." },
          { status: 503 }
        );
      }
      return NextResponse.json({
        ...recovered,
        resumed: true,
        last_saved_at: existingSession.last_saved_at,
        subjects: [...new Set(recoveredQuestions.map((question: { subject?: string }) => question.subject).filter(Boolean))],
      });
    }

    if (premiumMockOnly && !hasPremiumMockAccess) {
      return NextResponse.json(
        {
          ok: false,
          error: "premium_plan_required",
          message: "This mock is reserved for students with an active Premium, Plus, Pro or Apex subscription.",
        },
        { status: 403 }
      );
    }

    if (accessCodeRequired && !cleanCode && !hasPremiumMockAccess) {
      return NextResponse.json(
        { ok: false, error: "access_code_required", message: "A valid examination access code is required before starting this mock." },
        { status: 403 }
      );
    }

    // 1. Validate a supplied access code only when the authoritative policy
    // requires codes. Disabled-code mode has already normalized it to empty.
    let isMasterCode = false;
    let preconfiguredSubject: string | null = null;
    let expectedCodeSubject: string | null = null;

    if (cleanCode) {
      // Check master code in exam_config
      const { data: masterRow, error: masterCodeError } = await supabase
        .from("exam_config")
        .select("config_value")
        .eq("config_key", "master_access_code")
        .maybeSingle();

      if (masterCodeError) {
        console.error("[exam/start] Master-code configuration lookup failed:", masterCodeError.message);
        return NextResponse.json(
          { ok: false, error: "master_code_config_unavailable", message: "Exam access settings are temporarily unavailable. Please try again shortly." },
          { status: 503 }
        );
      }

      // Never fall back to a hard-coded staging/test master code in a live route.
      const masterCode = String(masterRow?.config_value ?? "").trim().toUpperCase();

      if (masterCode && cleanCode === masterCode) {
        isMasterCode = true;
      } else {
        // Check normal access codes
        const { data: codeRecord, error: codeLookupError } = await supabase
          .from("access_codes")
          .select("id, code, subject, is_used, used_by")
          .eq("code", cleanCode)
          .maybeSingle();

        if (codeLookupError) {
          console.error("[exam/start] Access-code lookup failed:", codeLookupError.message);
          return NextResponse.json(
            { ok: false, error: "access_code_lookup_unavailable", message: "We could not verify that access code right now. Please try again." },
            { status: 503 }
          );
        }
        if (!codeRecord) {
          return NextResponse.json({ ok: false, error: "invalid_code", message: "Invalid access code." }, { status: 400 });
        }
        if (codeRecord.is_used) {
          return NextResponse.json(
            { ok: false, error: "code_used", message: "This access code has already been used." },
            { status: 400 }
          );
        }
        expectedCodeSubject = codeRecord.subject ?? null;
        if (codeRecord.subject && isAcademicSubject(codeRecord.subject)) {
          preconfiguredSubject = codeRecord.subject;
        }
      }
    }

    // 2. Authoritatively resolve examination subjects (English + 3 electives = exactly 4 subjects)
    const selectedSubjects = resolveUtme4Subjects({
      candidateSubjects: Array.isArray(subjects) ? subjects : undefined,
      primaryElective: typeof elective === "string" ? elective : undefined,
      preconfiguredSubject: preconfiguredSubject,
    });

    // 3. Generate exam paper. Registered candidates receive unseen questions first.
    // Anonymous/open-code attempts retain the existing random-selection behaviour.
    let masteredQuestionIds: number[] = [];
    let previouslySeenQuestionIds: number[] = [];
    if (registeredUser) {
      const { data: seenRows, error: seenError } = await supabase
        .from("question_exposure_history")
        .select("question_id, is_correct")
        .eq("user_id", registeredUser.id)
        .eq("surface", "full_mock");
      if (!seenError && seenRows) {
        masteredQuestionIds = [...new Set(seenRows
          .filter((row: { is_correct: boolean | null }) => row.is_correct === true)
          .map((row: { question_id: number }) => Number(row.question_id))
          .filter(Number.isFinite))];
        previouslySeenQuestionIds = [...new Set(seenRows
          .filter((row: { is_correct: boolean | null }) => row.is_correct !== true)
          .map((row: { question_id: number }) => Number(row.question_id))
          .filter(Number.isFinite))];
      } else if (seenError) {
        // Fail closed for registered candidates: without verified history, the
        // engine cannot guarantee that correctly mastered questions stay excluded.
        console.error("Unable to load learner question exposure history:", seenError.message);
        return NextResponse.json(
          {
            ok: false,
            error: "rotation_history_unavailable",
            message: "We could not verify your mock-exam question history. Please try again shortly.",
          },
          { status: 503 }
        );
      }
    }
    const attemptToken = crypto.randomUUID();
    const durationSeconds = 7200; // 2 hours
    const provisionalSessionId = crypto.randomUUID();

    const generated = await generateExamPaper({
      sessionId: provisionalSessionId,
      token: attemptToken,
      subjects: selectedSubjects,
      durationSeconds,
      excludeQuestionIds: masteredQuestionIds,
      previouslySeenQuestionIds,
      // Persist the immutable snapshot only after the real session row exists.
      persistSnapshot: false,
    });

    if (!generated.success || generated.paperIds.length !== 180 || generated.clientQuestions.length !== 180) {
      return NextResponse.json(
        {
          ok: false,
          error: "incomplete_paper",
          message: generated.errors.join(" ") || "The question bank cannot currently produce the complete 180-question UTME paper. Please contact the administrator.",
          expected_questions: 180,
          generated_questions: generated.paperIds.length,
          subjects: selectedSubjects,
        },
        { status: 422 }
      );
    }

    let paperIds = generated.paperIds;

    // Fallback safeguard if bank had temporary network or query issue
    if (!paperIds || paperIds.length === 0) {
      const { data: fallbackQ } = await supabase
        .from("questions")
        .select("id")
        .eq("is_active", true)
        .limit(180);
      if (fallbackQ && fallbackQ.length > 0) {
        paperIds = fallbackQ.map((q) => q.id);
      }
    }

    if (!paperIds || paperIds.length === 0) {
      return NextResponse.json(
        { ok: false, error: "no_questions", message: "No active questions found in the question bank." },
        { status: 400 }
      );
    }

    // Create the exam session and consume a voucher in one database transaction.
    // The RPC is intentionally executable only by service_role. Do not let the
    // shared server-client helper silently fall back to the public anon key.
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      console.error("[exam/start] Atomic launch requires SUPABASE_SERVICE_ROLE_KEY.");
      return NextResponse.json(
        { ok: false, error: "session_creation_unavailable", message: "Secure exam launch is temporarily unavailable. Please contact support." },
        { status: 503 }
      );
    }
    // For open/master access the RPC receives the original code value (empty for open),
    // never the persisted OPEN-CBT session label.
    const deadlineAt = new Date(Date.now() + durationSeconds * 1000).toISOString();
    const { data: transactionResult, error: transactionError } = await supabase.rpc(
      "create_exam_session_and_consume_code",
      {
        p_candidate_name: cleanName,
        p_phone: cleanPhone,
        p_subject: selectedSubjects.join(", "),
        p_code: cleanCode,
        p_expected_code_subject: expectedCodeSubject,
        p_paper_ids: paperIds,
        p_duration_seconds: durationSeconds,
        p_deadline_at: deadlineAt,
        p_attempt_token: attemptToken,
        p_is_master_code: isMasterCode,
        p_elective: selectedSubjects[selectedSubjects.length - 1] || "",
      }
    );

    if (transactionError) {
      console.error("[exam/start] Atomic session creation failed:", transactionError.message);
      return NextResponse.json(
        { ok: false, error: "session_creation_unavailable", message: "We could not securely initialize your examination. Please try again shortly." },
        { status: 503 }
      );
    }

    const transaction = transactionResult as { ok?: boolean; session_id?: string; error?: string } | null;
    if (!transaction?.ok || !transaction.session_id) {
      const transactionCode = transaction?.error || "session_creation_failed";
      const status =
        transactionCode === "invalid_code" ? 400 :
        ["code_used", "ambiguous_code", "code_subject_changed", "active_attempt_exists", "active_attempt_exists_identity_required"].includes(transactionCode) ? 409 :
        ["invalid_master_code", "invalid_access_mode"].includes(transactionCode) ? 403 : 422;
      const messages: Record<string, string> = {
        invalid_code: "Invalid access code.",
        code_used: "This access code has already been used.",
        ambiguous_code: "This access code needs administrator attention. Please contact support.",
        code_subject_changed: "The access code changed while your exam was being prepared. Please try again.",
        active_attempt_exists: "An active attempt already exists for this access code and candidate.",
        active_attempt_exists_identity_required: "An open or shared-access attempt already exists. Contact the invigilator to verify your identity before recovery.",
        invalid_master_code: "The configured master access code could not be verified.",
        invalid_access_mode: "This access code is not valid for the selected access mode.",
        invalid_candidate: "Please provide your candidate name and phone number.",
        invalid_session_payload: "The examination session details could not be validated.",
        invalid_paper_ids: "The examination paper could not be validated. Please try again.",
      };
      return NextResponse.json(
        { ok: false, error: transactionCode, message: messages[transactionCode] || "The examination could not be initialized. Please try again." },
        { status }
      );
    }

    const sessionRow = { id: transaction.session_id };

    // Record question exposure for this registered candidate only after the session exists.
    if (registeredUser && paperIds.length) {
      const exposureRows = [...new Set(paperIds)].map((question_id) => ({
        user_id: registeredUser.id,
        question_id,
        surface: "full_mock",
        attempt_id: sessionRow.id,
      }));
      const { error: exposureError } = await supabase
        .from("question_exposure_history")
        .upsert(exposureRows, { onConflict: "user_id,question_id,surface,attempt_id", ignoreDuplicates: true });
      if (exposureError) {
        console.error("Unable to record full-mock question exposure:", exposureError.message);
      }
    }

    // 6. Freeze immutable attempt snapshot using actual session ID
    if (generated.snapshot?.questions_snapshot) {
      await freezeAttemptSnapshot(
        sessionRow.id,
        generated.snapshot.blueprint_id || "jamb_utme_full_mock",
        generated.snapshot.blueprint_version || 1,
        paperIds,
        selectedSubjects,
        generated.snapshot.questions_snapshot,
        "english_90_to_100"
      );
    }

    // 7. Use clientQuestions from engine (already includes option_e, stripped of correct_answer/explanation)
    let questionsPayload = generated.clientQuestions || [];

    if (!questionsPayload || questionsPayload.length === 0) {
      // Fallback query via _paper_json RPC or questions table
      const { data: questionsJson } = await supabase.rpc("_paper_json", {
        p_ids: paperIds,
      });

      if (questionsJson && questionsJson.length > 0) {
        questionsPayload = questionsJson;
      } else {
        const { data: rawQ } = await supabase
          .from("questions")
          .select(
            "id, subject, section, category, passage_id, passage_title, passage_text, question, question_image_url, question_image_alt, option_a, option_a_image_url, option_a_image_alt, option_b, option_b_image_url, option_b_image_alt, option_c, option_c_image_url, option_c_image_alt, option_d, option_d_image_url, option_d_image_alt, option_e, option_e_image_url, option_e_image_alt, marks"
          )
          .in("id", paperIds);
        questionsPayload = (rawQ || []) as typeof questionsPayload;
      }
    }

    return NextResponse.json({
      ok: true,
      session_id: sessionRow.id,
      token: attemptToken,
      duration_seconds: durationSeconds,
      time_left_seconds: durationSeconds,
      tab_switch_count: 0,
      elective: selectedSubjects[selectedSubjects.length - 1] || "",
      subjects: selectedSubjects,
      questions: questionsPayload,
      answers: {},
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: "unexpected_error", message: err instanceof Error ? err.message : "Exam launch failed." },
      { status: 500 }
    );
  }
}
