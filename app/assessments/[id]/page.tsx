"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { BookOpen, Clock3, Target, Repeat2 } from "lucide-react";
import { supabase } from "../../lib/supabase";
import FloatingCalculator from "../../components/FloatingCalculator";

interface AssessmentInfo {
  id: string;
  title: string;
  description?: string;
  assessment_type: string;
  question_count: number;
  duration_seconds: number | null;
  max_attempts: number;
  access_code_required: boolean;
  result_release: string;
  status?: string;
  theme: "blue" | "red" | "gold";
  anti_tab_enabled?: boolean;
  anti_tab_grace_seconds?: number;
  leaderboard_enabled?: boolean;
}

interface AssessmentReviewItem {
  id: string | number;
  subject?: string;
  type?: string;
  text: string;
  options?: Record<string, string>;
  questionImageUrl?: string | null;
  questionImageAlt?: string;
  optionImages?: Record<string, string | null>;
  optionImageAlts?: Record<string, string>;
  explanationImageUrl?: string | null;
  explanationImageAlt?: string;
  correctAnswer: string;
  userAnswer?: string | null;
  isCorrect: boolean;
  explanation?: string;
  marks?: number;
}

interface QuestionItem {
  id: number;
  subject: string;
  question: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  question_image_url?: string | null;
  question_image_alt?: string | null;
}

export default function AssessmentRunnerPage() {
  const params = useParams();
  const router = useRouter();
  const assessmentId = params?.id as string;

  const [assessment, setAssessment] = useState<AssessmentInfo | null>(null);
  const [isPreview, setIsPreview] = useState(false);
  const [accessCode, setAccessCode] = useState("");
  const [candidateDisplayName, setCandidateDisplayName] = useState("");
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [attemptToken, setAttemptToken] = useState<string | null>(null);
  const [questions, setQuestions] = useState<QuestionItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [deadline, setDeadline] = useState<Date | null>(null);
  const [timeLeftSec, setTimeLeftSec] = useState<number | null>(null);
  const [startCountdown, setStartCountdown] = useState<number | null>(null);
  const [antiTabCountdown, setAntiTabCountdown] = useState<number | null>(null);
  const [isFocusBlurred, setIsFocusBlurred] = useState(false);
  const antiTabActiveRef = useRef(false);
  const antiTabDeadlineRef = useRef<number | null>(null);

  const [phase, setPhase] = useState<"briefing" | "countdown" | "running" | "submitting" | "completed">("briefing");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [resultScore, setResultScore] = useState<{ score: number; total: number; percentage: number } | null>(null);
  const [reviewItems, setReviewItems] = useState<AssessmentReviewItem[]>([]);
  const [showCorrections, setShowCorrections] = useState(false);
  const [reviewStatusMessage, setReviewStatusMessage] = useState("");
  const [bannerImageFailed, setBannerImageFailed] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);

  const autoSaveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const answersRef = useRef<Record<string, string>>({});
  const submitInFlightRef = useRef(false);

  const assessmentBanner = assessment?.theme === "red"
    ? "/images/assessment/assessment-crimson.webp"
    : assessment?.theme === "gold"
      ? "/images/assessment/assessment-prestige-gold.webp"
      : "/images/assessment/assessment-brainlab-blue.webp";
  const themeName = assessment?.theme === "red"
    ? "Crimson"
    : assessment?.theme === "gold"
      ? "Prestige Gold"
      : "BrainLab Blue";


  // 1. Load assessment metadata
  useEffect(() => {
    let active = true;

    async function loadMeta() {
      setLoading(true);
      setError("");

      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (!active) return;
      if (authError) {
        console.error("[Assessment launch] Auth lookup failed:", {
          name: authError.name,
          status: authError.status,
          code: authError.code,
          message: authError.message,
        });
        setError(`Unable to verify your sign-in session (${authError.code || authError.status || "AUTH_ERROR"}): ${authError.message}`);
        setLoading(false);
        return;
      }
      if (!auth.user) {
        router.replace(`/login?next=/assessments/${assessmentId}`);
        return;
      }

      const savedDisplayName = auth.user.user_metadata?.full_name;
      setCandidateDisplayName(typeof savedDisplayName === "string" ? savedDisplayName.trim().slice(0, 80) : "");

      const searchParams = new URLSearchParams(window.location.search);
      if (searchParams.get("preview") === "1") {
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        const accessToken = sessionData.session?.access_token;
        if (sessionError || !accessToken) {
          setError("Administrator session required to preview this draft.");
          setLoading(false);
          return;
        }

        const response = await fetch(`/api/admin/assessments/${encodeURIComponent(assessmentId)}/preview`, {
          cache: "no-store",
          credentials: "same-origin",
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        const previewData = await response.json();
        if (!active) return;
        if (!response.ok || !previewData?.ok || !previewData.assessment || !Array.isArray(previewData.questions)) {
          setError(previewData?.error || "Unable to load the secure draft preview.");
          setLoading(false);
          return;
        }

        setAssessment(previewData.assessment as AssessmentInfo);
        setQuestions(previewData.questions as QuestionItem[]);
        setAnswers({});
        answersRef.current = {};
        setIsPreview(true);
        setPhase("running");
        setLoading(false);
        return;
      }

      // Candidate metadata is served by a SECURITY DEFINER RPC with an explicit
      // field allow-list. This avoids exposing the full assessment row or making
      // organisation assessments publicly readable through table RLS.
      const { data, error: err } = await supabase.rpc(
        "get_candidate_assessment_metadata",
        { p_assessment_id: assessmentId }
      );

      if (!active) return;

      if (err || !data) {
        console.error("[Assessment launch] Candidate metadata lookup failed:", err ? {
          name: err.name,
          code: err.code,
          message: err.message,
        } : { message: "Assessment is not available to candidates." });

        if (err) {
          setError("We couldn't load this assessment right now. Please try again later.");
        } else {
          setError("This assessment is not currently available. It may be unpublished, closed, or its host organisation may be inactive. Please contact the assessment administrator if you believe this is a mistake.");
        }
      } else {
        setAssessment(data as AssessmentInfo);
      }
      setLoading(false);
    }

    if (assessmentId) void loadMeta();

    if (typeof window !== "undefined") {
      try {
        const sp = new URLSearchParams(window.location.search);
        const qCode = sp.get("code")?.trim();
        if (qCode) {
          setAccessCode(qCode.toUpperCase());
        }
      } catch {}
    }

    return () => {
      active = false;
    };
  }, [assessmentId, router]);

  // 3. Start Assessment
  async function launchAssessment() {
    setError("");
    setLoading(true);

    try {
      const { data, error: rpcErr } = await supabase.rpc("start_organisation_assessment", {
        p_assessment_id: assessmentId,
        p_access_code: accessCode.trim() || null,
      });

      if (rpcErr || !data?.ok) {
        setError(data?.message || rpcErr?.message || "Failed to start assessment.");
        setLoading(false);
        return;
      }

      answersRef.current = {};
      submitInFlightRef.current = false;
      setAnswers({});
      setAttemptId(data.attempt_id);
      setAttemptToken(data.attempt_token);
      setQuestions(data.questions || []);

      if (data.deadline_at) {
        const d = new Date(data.deadline_at);
        setDeadline(d);
        setTimeLeftSec(Math.max(0, Math.floor((d.getTime() - Date.now()) / 1000)));
      }

      setPhase("running");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error starting assessment.");
    } finally {
      setLoading(false);
    }
  }

  async function handleStart() {
    if (isPreview) {
      void launchAssessment();
      return;
    }

    {
      const cleanName = candidateDisplayName.trim().replace(/\s+/g, " ");
      if (cleanName.length < 2) {
        setError("Enter your name as you want it displayed on the leaderboard.");
        return;
      }
      if (cleanName.length > 80) {
        setError("Your leaderboard name must be 80 characters or fewer.");
        return;
      }

      setLoading(true);
      const { data: updateData, error: updateError } = await supabase.auth.updateUser({
        data: { full_name: cleanName },
      });
      setLoading(false);
      if (updateError || !updateData.user) {
        setError(updateError?.message || "We couldn't save your leaderboard name. Please try again.");
        return;
      }
      setCandidateDisplayName(cleanName);
    }

    setError("");
    setStartCountdown(3);
    setPhase("countdown");
  }

  // launchAssessment reads the latest access code and assessment ID when the countdown ends.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (phase !== "countdown" || startCountdown === null) return;
    if (startCountdown <= 0) {
      setStartCountdown(null);
      setPhase("briefing");
      void launchAssessment();
      return;
    }
    const timer = window.setTimeout(() => setStartCountdown((value) => value === null ? null : value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [phase, startCountdown]);

  // 4. Select answer & autosave
  function handleSelectOption(option: "A" | "B" | "C" | "D") {
    const q = questions[currentIndex];
    if (!q) return;

    const nextAnswers = { ...answersRef.current, [String(q.id)]: option };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);

    // Draft previews are interactive for visual review, but never persist answers.
    if (isPreview) return;

    // Debounced autosave
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      if (attemptId && attemptToken) {
        void supabase.rpc("save_organisation_assessment_progress", {
          p_attempt_id: attemptId,
          p_attempt_token: attemptToken,
          p_answers: nextAnswers,
        });
      }
    }, 1200);
  }

  // 5. Submit Attempt
  const submitAttempt = useCallback(async () => {
    if (isPreview || !attemptId || !attemptToken || submitInFlightRef.current) return;
    submitInFlightRef.current = true;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    setPhase("submitting");

    try {
      const { data, error: submitErr } = await supabase.rpc("submit_organisation_assessment", {
        p_attempt_id: attemptId,
        p_attempt_token: attemptToken,
        p_answers: answersRef.current,
      });

      if (submitErr || !data?.ok) {
        setError(data?.message || "Failed to finalize submission.");
        submitInFlightRef.current = false;
        setPhase("running");
        return;
      }

      if (data.score !== undefined) {
        setResultScore({
          score: Number(data.score),
          total: Number(data.total),
          percentage: Number(data.percentage || 0),
        });
      }
      setReviewItems(
        data.results_available === true && Array.isArray(data.items)
          ? (data.items as AssessmentReviewItem[])
          : []
      );
      setShowCorrections(false);

      // The submission is already committed. XP/activity recording is secondary:
      // even a thrown network error here must not send the learner back into the exam.
      try {
        const { error: awardError } = await supabase.rpc("record_verified_assessment_activity", {
          p_attempt_id: attemptId,
        });
        if (awardError) {
          console.error("Verified assessment XP award failed:", awardError.message);
        }
      } catch (awardException) {
        console.error(
          "Verified assessment XP award failed after submission:",
          awardException instanceof Error ? awardException.message : awardException
        );
      }
      setPhase("completed");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Submission error.");
      submitInFlightRef.current = false;
      setPhase("running");
    }
  }, [attemptId, attemptToken, isPreview]);

  const handleAutoSubmit = useCallback(async () => {
    await submitAttempt();
  }, [submitAttempt]);

  // Re-check the same finalized attempt after an after-close release window.
  // The RPC only returns answer keys when its server-side release policy permits it.
  async function checkReleasedCorrections() {
    if (!attemptId || !attemptToken) return;
    setReviewStatusMessage("Checking whether corrections have been released...");
    const { data, error: reviewError } = await supabase.rpc("submit_organisation_assessment", {
      p_attempt_id: attemptId,
      p_attempt_token: attemptToken,
      p_answers: answersRef.current,
    });
    if (reviewError || !data?.ok) {
      setReviewStatusMessage(data?.message || reviewError?.message || "Unable to check corrections right now.");
      return;
    }
    if (data.results_available === true && Array.isArray(data.items)) {
      setReviewItems(data.items as AssessmentReviewItem[]);
      setResultScore({
        score: Number(data.score ?? 0),
        total: Number(data.total ?? 0),
        percentage: Number(data.percentage ?? 0),
      });
      setShowCorrections(true);
      setReviewStatusMessage("Corrections have been released.");
    } else {
      setReviewStatusMessage(data.message || "Corrections are not available yet.");
    }
  }

  // 2. Timer tick
  useEffect(() => {
    if (isPreview || phase !== "running" || !deadline) return;

    const interval = setInterval(() => {
      const remaining = Math.max(0, Math.floor((deadline.getTime() - Date.now()) / 1000));
      setTimeLeftSec(remaining);

      if (remaining <= 0) {
        clearInterval(interval);
        void handleAutoSubmit();
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [phase, deadline, handleAutoSubmit, isPreview]);

  useEffect(() => {
    if (phase !== "running" || isPreview || assessment?.anti_tab_enabled !== true) return;
    const grace = Math.min(120, Math.max(5, Number(assessment.anti_tab_grace_seconds) || 15));
    let timer: number | null = null;

    const clearViolation = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      antiTabActiveRef.current = false;
      antiTabDeadlineRef.current = null;
      setAntiTabCountdown(null);
      setIsFocusBlurred(false);
    };
    const triggerViolation = () => {
      if (submitInFlightRef.current || antiTabActiveRef.current) return;
      antiTabActiveRef.current = true;
      antiTabDeadlineRef.current = Date.now() + grace * 1000;
      setIsFocusBlurred(true);
      setAntiTabCountdown(grace);
      timer = window.setInterval(() => {
        const remaining = Math.max(0, Math.ceil(((antiTabDeadlineRef.current ?? Date.now()) - Date.now()) / 1000));
        setAntiTabCountdown(remaining);
        if (remaining <= 0) {
          if (timer !== null) window.clearInterval(timer);
          timer = null;
          void submitAttempt();
        }
      }, 1000);
    };
    const returnFromViolation = () => {
      if (antiTabActiveRef.current && antiTabDeadlineRef.current !== null && Date.now() >= antiTabDeadlineRef.current) {
        if (timer !== null) window.clearInterval(timer);
        timer = null;
        void submitAttempt();
        return;
      }
      clearViolation();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") triggerViolation();
      else if (document.visibilityState === "visible" && document.hasFocus()) returnFromViolation();
    };
    const onBlur = () => triggerViolation();
    const onFocus = () => {
      if (document.visibilityState === "visible") returnFromViolation();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      if (timer !== null) window.clearInterval(timer);
    };
  }, [phase, isPreview, assessment?.anti_tab_enabled, assessment?.anti_tab_grace_seconds, submitAttempt]);

  function formatTime(seconds: number) {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  }

  if (loading && phase === "briefing") {
    return (
      <div data-assessment-theme={assessment?.theme || "blue"} className="assessment-detail-page flex min-h-screen flex-col bg-slate-50 text-slate-900">
                <main className="flex flex-1 items-center justify-center p-6">
          <p className="text-sm font-semibold text-slate-500">Loading assessment details...</p>
        </main>
      </div>
    );
  }

  return (
    <div data-assessment-theme={assessment?.theme || "blue"} className="assessment-detail-page flex min-h-screen flex-col bg-slate-50 text-slate-900">
      
      <main className="flex-1 pb-10 pt-5 sm:pb-14 sm:pt-8">
        <div className="mx-auto max-w-5xl px-4 sm:px-6">
          {assessment && (
            <div className="assessment-hero mb-6 overflow-hidden rounded-[1.75rem] border border-white/70 shadow-xl">
              {bannerImageFailed ? (
                <div className="flex min-h-40 items-center justify-center bg-[var(--assessment-navy)] px-6 py-10 text-center text-white sm:min-h-56">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[.24em] text-white/60">BrainLab Assessment</p>
                    <p className="mt-2 text-2xl font-black tracking-wide sm:text-3xl">{themeName}</p>
                  </div>
                </div>
              ) : (
                <Image
                  src={assessmentBanner}
                  alt={`BrainLab Assessment — ${themeName} theme`}
                  width={1536}
                  height={658}
                  priority
                  onError={() => setBannerImageFailed(true)}
                  className="block h-auto w-full object-cover"
                  sizes="(max-width: 768px) 100vw, 1024px"
                />
              )}
            </div>
          )}
          {error && (
            <div role="alert" className="mb-6 rounded-2xl border border-rose-300 bg-[#fff1f2] p-4 text-sm font-semibold leading-6 text-[#881337] shadow-sm dark:border-rose-400 dark:bg-[#4c0519] dark:text-[#ffe4e6]">
              {error}
            </div>
          )}

          {/* PHASE 1: Briefing & Access Code */}
          {phase === "briefing" && assessment && (
            <div className="assessment-briefing overflow-hidden rounded-[1.75rem] border border-[var(--assessment-border)] bg-white shadow-xl">
              <div className="relative overflow-hidden bg-[var(--assessment-navy)] px-6 py-7 text-white sm:px-9 sm:py-8">
                <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-20 h-56 w-56 rounded-full border-[28px] border-white/[0.06]" />
                <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 right-24 h-52 w-52 rounded-full border-[24px] border-white/[0.05]" />
                <div className="relative">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[10px] font-black uppercase tracking-[.2em] text-white/80">BrainLab Assessment</span>
                    <span className="rounded-full px-3 py-1 text-[10px] font-black uppercase tracking-[.16em]" style={{ backgroundColor: "var(--assessment-accent)", color: "#fff" }}>{themeName} theme</span>
                  </div>
                  <h1 className="mt-4 text-2xl font-black tracking-tight sm:text-3xl">{assessment.title}</h1>
                  <p className="mt-2 max-w-2xl text-sm leading-6 text-white/75">{assessment.description || "Your assessment starts here. Review the details and get ready."}</p>
                  <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] font-bold text-white/65">
                    <span>✓ Secure assessment session</span>
                    <span>✓ Answers save automatically</span>
                    <span>✓ 3-second start countdown</span>
                  </div>
                </div>
              </div>
              <div className="p-5 sm:p-9">
              <span className="assessment-type-label inline-flex items-center rounded-full border px-3 py-1.5 text-xs font-black uppercase tracking-wider shadow-sm">
                {assessment.assessment_type === "competition" ? "Official Competition" : "Organisation Assessment"}
              </span>
              <p className="mt-1 text-xs font-bold text-[var(--assessment-muted)]">Review your assessment details before you begin. Your assigned theme remains consistent regardless of your website display preference.</p>

              <div className="mt-6 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/80">
                  <span className="flex items-center gap-2 font-bold uppercase text-slate-600 dark:text-slate-300"><BookOpen aria-hidden="true" size={15} strokeWidth={2.2} /> Questions</span>
                  <span className="mt-2 block text-xl font-black text-slate-950 dark:text-white">{assessment.question_count}</span>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/80">
                  <span className="flex items-center gap-2 font-bold uppercase text-slate-600 dark:text-slate-300"><Clock3 aria-hidden="true" size={15} strokeWidth={2.2} /> Time</span>
                  <span className="mt-2 block text-xl font-black text-slate-950 dark:text-white">
                    {assessment.duration_seconds ? `${Math.round(assessment.duration_seconds / 60)} mins` : "Untimed"}
                  </span>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/80">
                  <span className="flex items-center gap-2 font-bold uppercase text-slate-600 dark:text-slate-300"><Repeat2 aria-hidden="true" size={15} strokeWidth={2.2} /> Attempts</span>
                  <span className="mt-2 block text-xl font-black text-slate-950 dark:text-white">{assessment.max_attempts}</span>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/80">
                  <span className="flex items-center gap-2 font-bold uppercase text-slate-600 dark:text-slate-300"><Target aria-hidden="true" size={15} strokeWidth={2.2} /> Scoring</span>
                  <span className="mt-2 block text-sm font-bold text-slate-950 dark:text-white">Auto-Graded</span>
                </div>
              </div>

              <div className="mt-6 rounded-2xl border border-blue-300 bg-[#eff6ff] p-5 dark:border-blue-700 dark:bg-[#10284a]">
                  <label htmlFor="candidate-leaderboard-name" className="block text-xs font-bold uppercase text-blue-950 dark:text-blue-100">
                    Your full name
                  </label>
                  <p className="mt-1 text-xs text-blue-800 dark:text-blue-200">
                    Required for every assessment. This name is saved to your BrainLab account and can be displayed if a leaderboard is enabled now or later.
                  </p>
                  <input
                    id="candidate-leaderboard-name"
                    type="text"
                    autoComplete="name"
                    maxLength={80}
                    required
                    value={candidateDisplayName}
                    onChange={(e) => setCandidateDisplayName(e.target.value)}
                    placeholder="Enter your full name"
                    className="mt-2 w-full max-w-sm rounded-xl border border-blue-300 bg-white p-3 text-sm font-semibold text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                  />
                </div>
              
              {assessment.access_code_required && (
                <div className="mt-6 rounded-2xl border border-amber-300 bg-[#fffbeb] p-5 dark:border-amber-700 dark:bg-[#3b2508]">
                  <label className="block text-xs font-bold uppercase text-amber-950 dark:text-amber-100">
                    🔑 Access Code Required
                  </label>
                  <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">
                    Enter the access pass code issued by your institution or competition host:
                  </p>
                  <input
                    type="text"
                    value={accessCode}
                    onChange={(e) => setAccessCode(e.target.value.toUpperCase())}
                    placeholder="e.g. BL-COMP-2026"
                    className="mt-2 w-full max-w-sm rounded-xl border border-amber-300 bg-white p-2.5 text-xs font-mono font-bold uppercase focus:border-indigo-600 focus:outline-none"
                  />
                </div>
              )}

              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={handleStart}
                  className="assessment-primary-action rounded-xl px-8 py-4 text-sm font-extrabold text-white shadow-lg transition hover:brightness-95 focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-4"
                >
                  Start Assessment →
                </button>
                <Link
                  href="/assessments"
                  className="rounded-xl border border-slate-300 bg-white px-6 py-4 text-center text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  Cancel &amp; Return
                </Link>
              </div>
              </div>
            </div>
          )}

          {phase === "countdown" && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#071a38]/95 px-6 text-center text-white backdrop-blur-xl">
              <div>
                <p className="text-xs font-black uppercase tracking-[.28em] text-white/65">Get ready</p>
                <div className="mt-4 text-[clamp(7rem,30vw,13rem)] font-black leading-none tabular-nums">{startCountdown ?? 3}</div>
                <p className="mt-5 text-lg font-bold">Your assessment begins in…</p>
              </div>
            </div>
          )}

          {/* PHASE 2: Running Assessment */}
          {phase === "running" && questions.length > 0 && (
            <div>
              {isPreview && (
                <div role="status" className="mb-5 rounded-2xl border border-amber-300 bg-[#fffbeb] px-4 py-3 text-xs font-bold text-amber-950 dark:border-amber-600 dark:bg-[#3b2508] dark:text-amber-100">
                  Administrator preview · This is the actual candidate interface. No attempt, timer, answer save, or submission is created.
                </div>
              )}
              {isFocusBlurred && antiTabCountdown !== null && (
                <div role="alertdialog" aria-modal="true" aria-live="assertive" aria-atomic="true" aria-labelledby="assessment-tab-switch-title" className="fixed inset-0 z-[110] flex items-center justify-center bg-[#071a38]/95 px-6 text-center text-white backdrop-blur-2xl">
                  <div className="max-w-md">
                    <p className="text-xs font-black uppercase tracking-[.24em] text-rose-200">Tab switch detected · Assessment paused</p>
                    <h2 id="assessment-tab-switch-title" className="mt-4 text-2xl font-black">Return to your assessment</h2>
                    <p className="mt-3 text-sm leading-6 text-white/75">You left the assessment tab or window. Return immediately to continue before the countdown expires.</p>
                    <div className="mt-5 text-7xl font-black tabular-nums" aria-label={`Automatic submission in ${antiTabCountdown} seconds`}>{antiTabCountdown}</div>
                    <p className="mt-2 text-xs font-bold text-white/65">seconds remaining · Your answers will be submitted automatically at zero.</p>
                  </div>
                </div>
              )}
              {/* Runner Header Bar */}
              <div className="assessment-runner-header sticky top-3 z-20 mb-5 overflow-hidden rounded-2xl border border-[var(--assessment-border)] bg-white/95 shadow-lg backdrop-blur"> 
                <div className="flex items-center justify-between gap-3 p-4 sm:px-5">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 truncate max-w-xs sm:max-w-md">
                    {assessment?.title}
                  </h2>
                  <span className="text-xs text-slate-500">
                    Question {currentIndex + 1} of {questions.length} · Answered{" "}
                    {Object.keys(answers).length} / {questions.length}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCalculator(true)}
                    className="inline-flex items-center gap-2 rounded-xl border border-[var(--assessment-border)] bg-[var(--assessment-muted-surface)] px-3 py-2 text-xs font-extrabold text-[var(--assessment-text)] transition hover:border-[var(--assessment-accent)]"
                    aria-label="Open exam calculator"
                  >
                    <span aria-hidden="true">▦</span> Calculator
                  </button>
                  {timeLeftSec !== null && (
                    <div
                      className={`rounded-xl px-3 py-1.5 font-mono text-sm font-black ${
                        timeLeftSec < 120
                          ? "bg-rose-100 text-rose-700 animate-pulse"
                          : "bg-slate-100 text-slate-800"
                      }`}
                    >
                      ⏱ {formatTime(timeLeftSec)}
                    </div>
                  )}
                </div>
                </div>
                <div className="h-1.5 w-full bg-slate-100">
                  <div className="h-full rounded-r-full bg-[var(--assessment-accent)] transition-all duration-300" style={{ width: `${((currentIndex + 1) / questions.length) * 100}%` }} />
                </div>
              </div>

              {/* Question Card */}
              {(() => {
                const q = questions[currentIndex];
                const selected = answers[String(q.id)];

                return (
                  <div className="assessment-question-card rounded-[1.75rem] border border-[var(--assessment-border)] bg-white p-5 shadow-xl sm:p-9">
                    <span className="text-[11px] font-black uppercase tracking-[.18em] text-[var(--assessment-accent)]">
                      {q.subject}
                    </span>

                    <h3 className="mt-3 text-lg font-semibold leading-relaxed text-slate-950 sm:text-2xl">
                      {q.question}
                    </h3>
                    {q.question_image_url && (
                      <figure className="mt-5 overflow-hidden rounded-2xl border border-[var(--assessment-border)] bg-[var(--assessment-muted-surface)] p-2 sm:p-3">
                        <Image
                          src={q.question_image_url}
                          alt={q.question_image_alt || "Illustration for this question"}
                          width={1200}
                          height={900}
                          unoptimized
                          className="mx-auto h-auto max-h-[min(65vh,34rem)] w-full object-contain"
                        />
                        {q.question_image_alt && <figcaption className="mt-2 text-center text-xs text-[var(--assessment-muted)]">{q.question_image_alt}</figcaption>}
                      </figure>
                    )}

                    {/* Options */}
                    <div className="mt-6 space-y-3">
                      {(["A", "B", "C", "D"] as const).map((optKey) => {
                        const optionKey = `option_${optKey.toLowerCase()}` as "option_a" | "option_b" | "option_c" | "option_d";
                        const optText = q[optionKey];
                        if (!optText) return null;
                        const isChosen = selected === optKey;

                        return (
                          <button
                            key={optKey}
                            type="button"
                            onClick={() => handleSelectOption(optKey)}
                            className={`flex w-full items-start gap-3.5 rounded-2xl border p-4 text-left transition ${
                              isChosen
                                ? "border-[var(--assessment-accent)] bg-[var(--assessment-soft)] ring-2 ring-[var(--assessment-accent)]"
                                : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60"
                            }`}
                          >
                            <span
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl text-xs font-black ${
                                isChosen ? "bg-[var(--assessment-accent)] text-white" : "bg-slate-100 text-slate-700"
                              }`}
                            >
                              {optKey}
                            </span>
                            <span className="pt-0.5 text-sm font-medium text-slate-800">
                              {optText}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Bottom Navigation */}
                    <div className="mt-10 flex items-center justify-between border-t border-slate-100 pt-6">
                      <button
                        type="button"
                        disabled={currentIndex === 0}
                        onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
                        className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        ← Previous
                      </button>

                      <div className="flex gap-2">
                        {currentIndex < questions.length - 1 ? (
                          <button
                            type="button"
                            onClick={() => setCurrentIndex((prev) => Math.min(questions.length - 1, prev + 1))}
                            className="rounded-xl bg-slate-900 px-5 py-2 text-xs font-bold text-white hover:bg-slate-800"
                          >
                            Next Question →
                          </button>
                        ) : isPreview ? (
                          <span className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-950">
                            Preview only · Submission disabled
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm("Submit your finalized answers now?")) {
                                void submitAttempt();
                              }
                            }}
                            className="rounded-xl bg-emerald-600 px-6 py-2 text-xs font-bold text-white hover:bg-emerald-700 shadow-sm"
                          >
                            Finalize &amp; Submit ✓
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Question Navigation Drawer */}
              <div className="mt-5 rounded-2xl border border-[var(--assessment-border)] bg-white p-4 shadow-sm">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-2">
                  Question Palette
                </span>
                <div className="flex flex-wrap gap-2">
                  {questions.map((q, idx) => {
                    const answered = Boolean(answers[String(q.id)]);
                    const isCurrent = idx === currentIndex;

                    return (
                      <button
                        key={q.id}
                        onClick={() => setCurrentIndex(idx)}
                        className={`h-8 w-8 rounded-lg text-xs font-bold transition ${
                          isCurrent
                            ? "bg-[var(--assessment-accent)] text-white ring-2 ring-[var(--assessment-accent)]"
                            : answered
                            ? "bg-[var(--assessment-soft)] text-[var(--assessment-accent-deep)] font-extrabold"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        }`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* PHASE 3: Submitting */}
          {phase === "submitting" && (
            <div className="rounded-3xl border border-blue-200 bg-white p-12 text-center shadow-sm">
              <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-indigo-600 border-t-transparent" />
              <h2 className="mt-4 text-xl font-bold text-slate-900">Finalizing &amp; Scoring Attempt...</h2>
              <p className="mt-1 text-xs text-slate-500">
                Your answers are being graded securely on the server with atomic integrity.
              </p>
            </div>
          )}

          {/* PHASE 4: Completed */}
          {phase === "completed" && (
            <div className="rounded-3xl border border-emerald-200 bg-emerald-50/50 p-8 sm:p-12 text-center shadow-sm">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500 text-2xl text-white">
                ✓
              </div>
              <span className="mt-4 inline-block rounded-full bg-emerald-100 px-3 py-1 text-xs font-black uppercase text-emerald-800">
                Attempt Finalized
              </span>
              <h2 className="mt-3 text-3xl font-black text-slate-950">Assessment Completed</h2>

              {resultScore ? (
                <div className="mx-auto mt-6 max-w-sm rounded-2xl border border-emerald-200 bg-white p-6 shadow-sm">
                  <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Your Score</span>
                  <p className="mt-2 text-4xl font-black text-emerald-700">
                    {resultScore.score} / {resultScore.total}
                  </p>
                  <p className="mt-1 text-sm font-extrabold text-slate-700">{resultScore.percentage}%</p>
                </div>
              ) : (
                <p className="mt-3 text-sm text-slate-600">
                  Your answers have been recorded. Results will be released once the competition closes.
                </p>
              )}

              {assessment?.leaderboard_enabled === true && (
                <div className="mx-auto mt-5 max-w-sm">
                  <Link href={`/assessments/${assessment.id}/leaderboard`} className="block rounded-xl bg-indigo-700 px-5 py-3 text-center text-sm font-extrabold text-white shadow-sm transition hover:bg-indigo-800">
                    View Assessment Leaderboard
                  </Link>
                </div>
              )}

              {reviewItems.length === 0 && attemptId && attemptToken && (
                <div className="mx-auto mt-6 max-w-xl">
                  <button type="button" onClick={() => void checkReleasedCorrections()} className="w-full rounded-xl border border-[var(--assessment-accent)] bg-[var(--assessment-card)] px-5 py-3 text-sm font-extrabold text-[var(--assessment-accent)] transition hover:bg-[var(--assessment-muted-surface)]">
                    Check for Released Corrections
                  </button>
                  {reviewStatusMessage && <p role="status" className="mt-2 rounded-xl border border-sky-300 bg-sky-50 px-4 py-3 text-center text-xs font-semibold text-sky-950 dark:border-sky-700 dark:bg-[#082f49] dark:text-sky-100">{reviewStatusMessage}</p>}
                </div>
              )}

              {reviewItems.length > 0 && (
                <section className="mx-auto mt-8 max-w-3xl text-left">
                  <div className="flex flex-col gap-3 rounded-2xl border border-[var(--assessment-border)] bg-[var(--assessment-card)] p-5 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-xs font-black uppercase tracking-wider text-[var(--assessment-accent)]">Answer review</p>
                      <h3 className="mt-1 text-lg font-black text-[var(--assessment-text)]">Your corrections are ready</h3>
                      <p className="mt-1 text-sm text-[var(--assessment-muted)]">Review your selected answers, the correct options and explanations.</p>
                    </div>
                    <button type="button" onClick={() => setShowCorrections((value) => !value)} className="rounded-xl bg-[var(--assessment-accent)] px-5 py-3 text-sm font-extrabold text-white shadow-sm transition hover:brightness-95">
                      {showCorrections ? "Hide Corrections" : "Review Corrections"}
                    </button>
                  </div>
                  {showCorrections && (
                    <div className="mt-4 space-y-4">
                      {reviewItems.map((item, index) => (
                        <article key={String(item.id)} className="rounded-2xl border border-[var(--assessment-border)] bg-[var(--assessment-card)] p-5 shadow-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-black uppercase tracking-wider text-[var(--assessment-muted)]">Question {index + 1}{item.subject ? ` · ${item.subject}` : ""}</span>
                            <span className={`rounded-full px-3 py-1 text-xs font-extrabold ${item.isCorrect ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"}`}>{item.isCorrect ? "Correct" : "Needs review"} · {item.marks ?? 0} mark(s)</span>
                          </div>
                          <h4 className="mt-3 text-base font-bold leading-relaxed text-[var(--assessment-text)]">{item.text}</h4>
                          {item.questionImageUrl && (
                            <div className="mt-3 overflow-hidden rounded-xl border border-[var(--assessment-border)] bg-[var(--assessment-muted-surface)]">
                              <Image src={item.questionImageUrl} alt={item.questionImageAlt || "Question illustration"} width={1200} height={800} className="h-auto max-h-80 w-full object-contain" unoptimized />
                            </div>
                          )}
                          {item.options && (
                            <div className="mt-3 grid gap-2 sm:grid-cols-2">
                              {(["A", "B", "C", "D", "E"] as const).map((key) => (
                                <div key={key} className="rounded-xl border p-3 text-sm font-medium"
                                  style={{
                                    color: key === item.correctAnswer ? "#064e3b" : key === item.userAnswer && !item.isCorrect ? "#881337" : "var(--assessment-text)",
                                    backgroundColor: key === item.correctAnswer ? "#dcfce7" : key === item.userAnswer && !item.isCorrect ? "#ffe4e6" : "var(--assessment-muted-surface)",
                                    borderColor: key === item.correctAnswer ? "#15803d" : key === item.userAnswer && !item.isCorrect ? "#be123c" : "var(--assessment-border)",
                                  }}>
                                  <span className="mr-2 font-black">{key}.</span>{item.options?.[key]}
                                  {item.optionImages?.[key] && <Image src={item.optionImages[key] as string} alt={item.optionImageAlts?.[key] || `Option ${key} illustration`} width={480} height={320} className="mt-2 max-h-40 w-full rounded-lg object-contain" unoptimized />}
                                  {key === item.correctAnswer ? " · Correct answer" : key === item.userAnswer ? " · Your answer" : ""}
                                </div>
                              ))}
                            </div>
                          )}
                          {!item.options && <p className="mt-2 text-sm text-[var(--assessment-muted)]">Your answer: {item.userAnswer || "Not answered"} · Correct answer: {item.correctAnswer}</p>}
                          {(item.explanation || item.explanationImageUrl) && <div className="mt-4 rounded-xl bg-[var(--assessment-muted-surface)] p-4"><p className="text-xs font-black uppercase tracking-wider text-[var(--assessment-accent)]">Explanation</p>{item.explanation && <p className="mt-1 text-sm leading-6 text-[var(--assessment-text)]">{item.explanation}</p>}{item.explanationImageUrl && <Image src={item.explanationImageUrl} alt={item.explanationImageAlt || "Explanation illustration"} width={1200} height={800} className="mt-3 h-auto max-h-80 w-full rounded-lg object-contain" unoptimized />}</div>}
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              )}

              <div className="mt-8 flex justify-center gap-3">
                <Link
                  href="/assessments"
                  className="rounded-xl bg-[#012153] px-6 py-3 text-xs font-bold text-white hover:bg-[#0a2e70]"
                >
                  Back to Assessments
                </Link>
                <Link
                  href="/dashboard"
                  className="rounded-xl border border-slate-300 bg-white px-6 py-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  My Dashboard
                </Link>
              </div>
            </div>
          )}
        </div>
      </main>
      <FloatingCalculator isOpen={showCalculator} onClose={() => setShowCalculator(false)} />
    </div>
  );
}
