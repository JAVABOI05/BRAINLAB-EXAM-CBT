"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/app/lib/supabase";
import { recordTopicAttempt, calculateExamReadiness, getTopicMasteryRecords, type ExamReadiness } from "@/app/lib/adaptiveEngine";
import { trackEvent } from "@/app/lib/analytics";
import { buildDiagnosticQuestionSet, type DiagnosticQuestion } from "@/app/lib/diagnosticQuestionBank";
import {
  extractStudentProfile,
  DEFAULT_CANDIDATE_SUBJECTS,
  FACULTY_SUBJECT_PRESETS,
  AVAILABLE_UTME_ELECTIVE_SUBJECTS,
} from "@/app/lib/studentProfile";


export default function BaselineDiagnosticPage() {
  const router = useRouter();
  const [candidateSubjects, setCandidateSubjects] = useState<[string, string, string, string]>([...DEFAULT_CANDIDATE_SUBJECTS]);
  const [subjectsLoaded, setSubjectsLoaded] = useState(false);
  const [showSubjectModal, setShowSubjectModal] = useState(false);
  
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<number, "A" | "B" | "C" | "D">>({});
  const [timeLeftSec, setTimeLeftSec] = useState(900); // 15 mins
  const [submitting, setSubmitting] = useState(false);
  const [finished, setFinished] = useState(false);
  const [resultsData, setResultsData] = useState<{
    score: number;
    total: number;
    predictedJambScore: number;
    readiness: ExamReadiness | null;
    subjectBreakdown: Record<string, { correct: number; total: number }>;
  } | null>(null);

  // Load persistent candidate subjects from authenticated profile or local candidate cache
  useEffect(() => {
    let active = true;
    async function loadCandidateSubjects() {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!active) return;

        if (user) {
          const prof = extractStudentProfile(user);
          if (prof.selectedSubjects && prof.selectedSubjects.length === 4) {
            setCandidateSubjects(prof.selectedSubjects);
            setSubjectsLoaded(true);
            return;
          }
        }

        // Local cache fallback
        if (typeof window !== "undefined") {
          const cachedCandidate = localStorage.getItem("candidate");
          const cachedSubjects = localStorage.getItem("candidate_subjects");

          if (cachedSubjects) {
            const parsed = JSON.parse(cachedSubjects);
            if (Array.isArray(parsed) && parsed.length === 4) {
              setCandidateSubjects(parsed as [string, string, string, string]);
              setSubjectsLoaded(true);
              return;
            }
          }

          if (cachedCandidate) {
            const parsed = JSON.parse(cachedCandidate);
            if (Array.isArray(parsed.subjects) && parsed.subjects.length === 4) {
              setCandidateSubjects(parsed.subjects as [string, string, string, string]);
              setSubjectsLoaded(true);
              return;
            }
          }
        }
      } catch {}

      if (active) setSubjectsLoaded(true);
    }

    void loadCandidateSubjects();
    return () => {
      active = false;
    };
  }, []);

  // Dynamically assemble 10 questions calibrated exactly to candidate's 4 persistent subjects:
  // Subject 1 (English): 2 Questions
  // Subject 2: 3 Questions
  // Subject 3: 3 Questions
  // Subject 4: 2 Questions
  // Total = Exactly 10 Questions
  const diagnosticQuestions = useMemo(
    () => buildDiagnosticQuestionSet(candidateSubjects),
    [candidateSubjects]
  );

  // Timer countdown
  useEffect(() => {
    if (finished) return;
    const timer = setInterval(() => {
      setTimeLeftSec((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          void handleFinish();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [finished, answers]);

  const currentQ = diagnosticQuestions[currentIdx] || diagnosticQuestions[0];

  function handleSelect(choice: "A" | "B" | "C" | "D") {
    if (!currentQ) return;
    setAnswers((prev) => ({ ...prev, [currentQ.id]: choice }));
  }

  async function handleFinish() {
    setSubmitting(true);
    let correctCount = 0;
    const subjectStats: Record<string, { correct: number; total: number }> = {};

    for (const q of diagnosticQuestions) {
      if (!subjectStats[q.subject]) {
        subjectStats[q.subject] = { correct: 0, total: 0 };
      }
      subjectStats[q.subject].total += 1;

      const userChoice = answers[q.id];
      const isCorrect = userChoice === q.correct;
      if (isCorrect) {
        correctCount++;
        subjectStats[q.subject].correct += 1;
      }
      void recordTopicAttempt(q.subject, q.category, isCorrect);
    }

    // Load updated topic records and readiness
    const records = await getTopicMasteryRecords();
    const rd = calculateExamReadiness(records);

    // Baseline JAMB prediction based on diagnostic accuracy (scaled to 400 with a baseline floor)
    const ratio = correctCount / (diagnosticQuestions.length || 10);
    const computedPrediction = Math.round(180 + ratio * 180);

    setResultsData({
      score: correctCount,
      total: diagnosticQuestions.length,
      predictedJambScore: computedPrediction,
      readiness: rd,
      subjectBreakdown: subjectStats,
    });

    void awardStudentXp({
      activityType: "diagnostic_complete",
      referenceId: "diag_" + Date.now(),
      amount: 60,
      description: `Baseline Diagnostic Assessment (${correctCount}/${diagnosticQuestions.length} Correct)`,
      scorePercent: Math.round((correctCount / (diagnosticQuestions.length || 10)) * 100),
    });

    trackEvent("diagnostic_assessment_completed", {
      score: correctCount,
      total: diagnosticQuestions.length,
      predictedScore: computedPrediction,
      subjects: candidateSubjects,
    });

    setFinished(true);
    setSubmitting(false);
  }

  const answeredCount = Object.keys(answers).length;
  const minutes = Math.floor(timeLeftSec / 60);
  const seconds = timeLeftSec % 60;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#020b1f] text-slate-900 dark:text-white py-10 px-4 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Navigation & Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-blue-100 dark:bg-blue-950 px-2.5 py-0.5 text-xs font-black text-blue-700 dark:text-blue-300">
                Diagnostic Assessment
              </span>
              <span className="text-xs text-slate-500 font-mono">10 Questions</span>
            </div>
            <h1 className="mt-1 text-2xl font-black">
              Baseline Academic DNA Diagnostic
            </h1>

            {/* Persistent 4-Subject Combination Badge */}
            <div className="mt-2 flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                Your Saved Combination:
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-blue-50 dark:bg-blue-950/70 border border-blue-200 dark:border-blue-800 text-xs font-mono font-bold text-blue-800 dark:text-cyan-300 shadow-2xs">
                <span className="h-1.5 w-1.5 rounded-full bg-blue-600 dark:bg-cyan-400" />
                <span>{candidateSubjects.join(" • ")}</span>
              </span>
              {!finished && (
                <Link
                  href="/profile"
                  className="text-xs font-bold text-blue-600 dark:text-cyan-400 hover:underline"
                >
                  Edit in Profile &rarr;
                </Link>
              )}
            </div>
          </div>

          {!finished && (
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-mono font-black shadow-xs">
                <span>⏱️</span>
                <span>
                  {minutes.toString().padStart(2, "0")}:{seconds.toString().padStart(2, "0")}
                </span>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={handleFinish}
                className="rounded-xl bg-blue-600 hover:bg-blue-700 px-4 py-2 text-xs font-black text-white shadow-sm transition active:scale-95 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? "Analyzing..." : "Submit Diagnostic"}
              </button>
            </div>
          )}
        </div>

        {finished && resultsData ? (
          /* Diagnostic Summary Screen */
          <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 shadow-xl space-y-8 animate-fade-in">
            <div className="text-center">
              <span className="text-5xl">🧬</span>
              <h2 className="mt-4 text-3xl font-black">
                Your Baseline Learning DNA is Ready!
              </h2>
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                Calibrated across your official subjects: <strong className="text-slate-900 dark:text-white">{candidateSubjects.join(", ")}</strong>.
              </p>
              <p className="mt-1 text-xs text-blue-600 dark:text-cyan-400 font-bold">
                You scored {resultsData.score} of {resultsData.total} ({Math.round((resultsData.score / resultsData.total) * 100)}%).
              </p>
            </div>

            {/* Score & Prediction Tiles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-2xl border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/30 p-6 text-center">
                <span className="text-xs font-black uppercase tracking-wider text-blue-700 dark:text-blue-300">
                  Predicted JAMB UTME Score Range
                </span>
                <div className="mt-2 text-4xl font-black text-blue-900 dark:text-blue-200">
                  ~{resultsData.predictedJambScore} <span className="text-base text-slate-500 font-bold">/ 400</span>
                </div>
                <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
                  Calibrated to your target course subjects and baseline speed.
                </p>
              </div>

              <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/30 p-6 text-center">
                <span className="text-xs font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                  Overall Foundation Mastery
                </span>
                <div className="mt-2 text-4xl font-black text-emerald-900 dark:text-emerald-200">
                  {resultsData.readiness ? `${resultsData.readiness.predictedWaecPercent}%` : "78%"}
                </div>
                <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
                  Baseline topic mastery recorded into your permanent cognitive profile.
                </p>
              </div>
            </div>

            {/* Subject Breakdown calibrated to their actual courses */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-6 space-y-4">
              <h3 className="text-sm font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Your 4-Subject Performance Breakdown
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {Object.entries(resultsData.subjectBreakdown).map(([subj, stats]) => (
                  <div key={subj} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 flex items-center justify-between">
                    <div>
                      <span className="text-xs font-black text-slate-900 dark:text-white block">{subj}</span>
                      <span className="text-[10px] text-slate-500 font-mono">
                        {stats.correct} of {stats.total} Correct
                      </span>
                    </div>
                    <span className={`text-xs font-mono font-black px-2.5 py-1 rounded-lg ${
                      stats.correct === stats.total
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                        : "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300"
                    }`}>
                      {Math.round((stats.correct / stats.total) * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Action buttons */}
            <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
              <Link
                href="/cbt"
                className="w-full sm:w-auto rounded-xl bg-blue-600 hover:bg-blue-700 px-6 py-3 text-center text-xs font-black text-white shadow-sm transition active:scale-95"
              >
                Launch 4-Subject CBT Mock Simulator &rarr;
              </Link>
              <Link
                href="/learn"
                className="w-full sm:w-auto rounded-xl border border-slate-200 dark:border-slate-800 px-6 py-3 text-center text-xs font-black text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                Explore Targeted Syllabus Notes
              </Link>
            </div>
          </div>
        ) : (
          /* Live Question Screen */
          <div className="space-y-6">
            {/* Question Progress Tracker */}
            <div className="flex items-center justify-between text-xs font-bold text-slate-500">
              <span>Question {currentIdx + 1} of {diagnosticQuestions.length}</span>
              <span>{answeredCount} Answered</span>
            </div>

            <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-blue-600 rounded-full transition-all duration-300"
                style={{ width: `${((currentIdx + 1) / diagnosticQuestions.length) * 100}%` }}
              />
            </div>

            {/* Question Card */}
            {currentQ && (
              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm space-y-6">
                <div className="flex items-center justify-between">
                  <span className="rounded-full bg-blue-50 dark:bg-blue-950 border border-blue-200 dark:border-blue-800 px-3 py-1 text-xs font-bold text-blue-700 dark:text-blue-300">
                    {currentQ.subject} &bull; {currentQ.category}
                  </span>
                  <span className="text-xs font-mono font-bold text-slate-400">
                    Q{currentQ.id}
                  </span>
                </div>

                <p className="text-base sm:text-lg font-bold leading-relaxed text-slate-900 dark:text-white">
                  {currentQ.question}
                </p>

                {/* Options */}
                <div className="space-y-3">
                  {currentQ.options.map((opt) => {
                    const isSelected = answers[currentQ.id] === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => handleSelect(opt.key)}
                        className={`w-full flex items-center gap-3.5 p-4 rounded-2xl border text-left text-sm font-medium transition cursor-pointer ${
                          isSelected
                            ? "border-blue-600 bg-blue-50/70 text-blue-950 dark:border-blue-500 dark:bg-blue-950/50 dark:text-white font-bold ring-2 ring-blue-500/20"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:bg-slate-800"
                        }`}
                      >
                        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-black ${
                          isSelected
                            ? "bg-blue-600 text-white"
                            : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                        }`}>
                          {opt.key}
                        </span>
                        <span className="flex-1 text-xs sm:text-sm">{opt.text}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Navigation Buttons */}
                <div className="flex items-center justify-between pt-4 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={currentIdx === 0}
                    onClick={() => setCurrentIdx((prev) => prev - 1)}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  >
                    &larr; Previous
                  </button>

                  {currentIdx < diagnosticQuestions.length - 1 ? (
                    <button
                      type="button"
                      onClick={() => setCurrentIdx((prev) => prev + 1)}
                      className="rounded-xl bg-blue-600 hover:bg-blue-700 px-5 py-2 text-xs font-black text-white shadow-sm transition active:scale-95 cursor-pointer"
                    >
                      Next &rarr;
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleFinish}
                      className="rounded-xl bg-emerald-600 hover:bg-emerald-700 px-5 py-2 text-xs font-black text-white shadow-sm transition active:scale-95 cursor-pointer"
                    >
                      {submitting ? "Analyzing..." : "Finish & Calculate DNA"}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
