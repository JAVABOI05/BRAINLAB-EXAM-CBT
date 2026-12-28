"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { supabase } from "../../lib/supabase";
import { getAdminSession, type AdminUser } from "../../lib/adminAuth";
import { adminHasPermission } from "../../lib/adminRoles";
import "../admin.css";
import DifficultySlider from "../../components/DifficultySlider";
import type { DifficultyAllocationResult } from "../../lib/difficultyEngine";

type Organisation = { id: string; name: string; status: string };
type Subject = { name: string; question_count: number; categories: string[] };
type Assessment = {
  id: string;
  assessment_type: string;
  title: string;
  organisation_id: string | null;
  question_count: number;
  duration_seconds: number | null;
  max_attempts: number;
  starts_at: string | null;
  ends_at: string | null;
  access_code_required: boolean;
  result_release: string;
  theme: "blue" | "red" | "gold";
  anti_tab_enabled?: boolean;
  anti_tab_grace_seconds?: number;
  leaderboard_enabled?: boolean;
  is_published: boolean;
};

type AssessmentQuestion = {
  id: string;
  prompt: string;
  options: { A: string; B: string; C: string; D: string; E?: string };
  correct_answer: "A" | "B" | "C" | "D" | "E";
  explanation?: string;
  image_url?: string;
  image_alt?: string;
  marks: number;
};

type AssessmentCode = {
  id: string;
  assessment_id: string;
  code_hint: string;
  max_redemptions: number;
  redemption_count: number;
  permanent: boolean;
  expires_at: string | null;
  revoked_at: string | null;
};

export default function OrganisedAssessmentsAdminPage() {
  const router = useRouter();
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [organisations, setOrganisations] = useState<Organisation[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [assessmentCodes, setAssessmentCodes] = useState<Record<string, AssessmentCode>>({});
  const [kind, setKind] = useState<"organisation_quiz" | "competition">("organisation_quiz");
  const [organisationId, setOrganisationId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assessmentTheme, setAssessmentTheme] = useState<"blue" | "red" | "gold">("blue");
  const [antiTabEnabled, setAntiTabEnabled] = useState(false);
  const [antiTabGraceSeconds, setAntiTabGraceSeconds] = useState(15);
  const [leaderboardEnabled, setLeaderboardEnabled] = useState(false);
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>([]);
  const [categories, setCategories] = useState("");
  const [questionSource, setQuestionSource] = useState<"bank" | "custom_builder" | "csv_import">("bank");
  const [customQuestions, setCustomQuestions] = useState<AssessmentQuestion[]>([]);
  const [builderPrompt, setBuilderPrompt] = useState("");
  const [builderOptions, setBuilderOptions] = useState({ A: "", B: "", C: "", D: "", E: "" });
  const [builderAnswer, setBuilderAnswer] = useState<"A" | "B" | "C" | "D" | "E">("A");
  const [builderExplanation, setBuilderExplanation] = useState("");
  const [builderImageUrl, setBuilderImageUrl] = useState("");
  const [builderImageAlt, setBuilderImageAlt] = useState("");
  const [uploadingBuilderImage, setUploadingBuilderImage] = useState(false);
  const [csvImageZip, setCsvImageZip] = useState<File | null>(null);
  const [uploadingCsvImages, setUploadingCsvImages] = useState(false);
  const [sourceMessage, setSourceMessage] = useState("");
  const [questionCount, setQuestionCount] = useState(20);
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [passPercentage, setPassPercentage] = useState(70);
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [accessRequired, setAccessRequired] = useState(false);
  const [customCodeInput, setCustomCodeInput] = useState("");
  const [maxRedemptionsInput, setMaxRedemptionsInput] = useState(500);
  const [resultRelease, setResultRelease] = useState<"after_submit" | "after_close" | "admin_only">("after_submit");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [newlyCreatedCode, setNewlyCreatedCode] = useState<{ title: string; code: string; id: string } | null>(null);

  // Modal for managing code on an existing assessment
  const [modalAssessment, setModalAssessment] = useState<Assessment | null>(null);
  const [modalActionLoading, setModalActionLoading] = useState(false);
  const [modalCustomCode, setModalCustomCode] = useState("");
  const [modalMaxRedemptions, setModalMaxRedemptions] = useState(500);
  const [difficultyAllocation, setDifficultyAllocation] = useState<DifficultyAllocationResult | null>(null);

  const load = useCallback(async () => {
    setError("");
    const [o, a, catalog, c] = await Promise.all([
      supabase.from("learning_organisations").select("id,name,status").order("name"),
      supabase
        .from("learning_assessments")
        .select("id,assessment_type,title,organisation_id,question_count,duration_seconds,max_attempts,starts_at,ends_at,access_code_required,result_release,theme,anti_tab_enabled,anti_tab_grace_seconds,leaderboard_enabled,is_published")
        .order("created_at", { ascending: false }),
      supabase.rpc("get_self_practice_catalog"),
      supabase
        .from("learning_access_codes")
        .select("id,assessment_id,code_hint,max_redemptions,redemption_count,permanent,expires_at,revoked_at")
        .eq("scope_type", "assessment")
        .order("created_at", { ascending: false }),
    ]);

    if (o.error || a.error || catalog.error) {
      setError("Could not load organisation assessment settings.");
    }
    setOrganisations((o.data ?? []) as Organisation[]);
    setAssessments((a.data ?? []) as Assessment[]);
    setSubjects((catalog.data?.subjects ?? []) as Subject[]);

    const codesMap: Record<string, AssessmentCode> = {};
    if (c.data) {
      for (const row of c.data as AssessmentCode[]) {
        if (row.assessment_id && !codesMap[row.assessment_id] && !row.revoked_at) {
          codesMap[row.assessment_id] = row;
        }
      }
    }
    setAssessmentCodes(codesMap);

    setOrganisationId((v) => v || o.data?.find((x) => x.status === "active")?.id || "");
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      const session = await getAdminSession();
      if (!active) return;
      if (!session) {
        router.replace("/account");
        return;
      }
      setAdmin(session);
      const allowed = await adminHasPermission("institution.manage");
      const global = await adminHasPermission("learning.content.manage");
      if (!active) return;
      if (!allowed && !global) {
        setError("This workspace requires institution management or Learning Hub administration permission.");
        setLoading(false);
        return;
      }
      await load();
      if (active) setLoading(false);
    }
    void init().catch(() => {
      if (active) {
        setError("Could not verify administrator access.");
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [router, load]);

  async function uploadBuilderImage(file?: File) {
    if (!file) return;
    if (!admin) {
      setError("Administrator session is not ready. Refresh and sign in again.");
      return;
    }
    const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (!allowedTypes.includes(file.type)) {
      setError("Use a JPG, PNG, WEBP or GIF image.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Question images must be 10 MB or smaller.");
      return;
    }
    setUploadingBuilderImage(true);
    setError("");
    try {
      const safeName = file.name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-80) || "question-image";
      const path = `${admin.id}/assessment-builder/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`;
      const { error: uploadError } = await supabase.storage.from("question-media").upload(path, file, {
        cacheControl: "31536000",
        contentType: file.type,
        upsert: false,
      });
      if (uploadError) throw new Error(uploadError.message);
      const { data } = supabase.storage.from("question-media").getPublicUrl(path);
      if (!data.publicUrl) throw new Error("Image uploaded, but its public URL could not be created.");
      setBuilderImageUrl(data.publicUrl);
      setBuilderImageAlt(file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").slice(0, 120));
      setSourceMessage("Question image uploaded successfully.");
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Could not upload the question image.");
    } finally {
      setUploadingBuilderImage(false);
    }
  }

  function addBuilderQuestion() {
    if (![builderPrompt, builderOptions.A, builderOptions.B, builderOptions.C, builderOptions.D].every((value) => value.trim())) {
      setError("Complete the question prompt and options A–D before adding it.");
      return;
    }
    if (builderAnswer === "E" && !builderOptions.E.trim()) {
      setError("Add option E before selecting it as the correct answer.");
      return;
    }
    setCustomQuestions((items) => [...items, {
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      prompt: builderPrompt.trim(),
      options: { A: builderOptions.A.trim(), B: builderOptions.B.trim(), C: builderOptions.C.trim(), D: builderOptions.D.trim(), ...(builderOptions.E.trim() ? { E: builderOptions.E.trim() } : {}) },
      correct_answer: builderAnswer,
      explanation: builderExplanation.trim() || undefined,
      image_url: builderImageUrl.trim() || undefined,
      image_alt: builderImageAlt.trim() || undefined,
      marks: 1,
    }]);
    setBuilderPrompt("");
    setBuilderOptions({ A: "", B: "", C: "", D: "", E: "" });
    setBuilderAnswer("A");
    setBuilderExplanation("");
    setBuilderImageUrl("");
    setBuilderImageAlt("");
    setError("");
    setSourceMessage("Question added to this assessment.");
  }

  async function extractQuestionImagesFromZip(file: File, requiredNames: string[]): Promise<Map<string, Blob>> {
    if (file.size > 100 * 1024 * 1024) throw new Error("The question images ZIP must be 100 MB or smaller.");
    const bytes = await file.arrayBuffer();
    const view = new DataView(bytes);
    let endRecord = -1;
    for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 65557); i--) {
      if (i + 22 <= bytes.byteLength && view.getUint32(i, true) === 0x06054b50) { endRecord = i; break; }
    }
    if (endRecord < 0 || endRecord + 22 > bytes.byteLength) throw new Error("The selected file is not a valid ZIP archive.");
    const entryCount = view.getUint16(endRecord + 10, true);
    let cursor = view.getUint32(endRecord + 16, true);
    const decoder = new TextDecoder();
    const images = new Map<string, Blob>();
    const required = new Set(requiredNames);
    const supported = new Set(["jpg", "jpeg", "png", "webp", "gif"]);
    for (let entry = 0; entry < entryCount; entry++) {
      if (cursor + 46 > bytes.byteLength || view.getUint32(cursor, true) !== 0x02014b50) throw new Error("The ZIP archive contains an invalid directory.");
      const method = view.getUint16(cursor + 10, true);
      const compressedSize = view.getUint32(cursor + 20, true);
      const uncompressedSize = view.getUint32(cursor + 24, true);
      const nameLength = view.getUint16(cursor + 28, true);
      const extraLength = view.getUint16(cursor + 30, true);
      const commentLength = view.getUint16(cursor + 32, true);
      const localOffset = view.getUint32(cursor + 42, true);
      const nextCursor = cursor + 46 + nameLength + extraLength + commentLength;
      if (nextCursor > bytes.byteLength) throw new Error("The ZIP archive contains a truncated directory entry.");
      const name = decoder.decode(new Uint8Array(bytes, cursor + 46, nameLength)).replace(/\\/g, "/");
      cursor = nextCursor;
      if (name.endsWith("/")) continue;
      const key = name.split("/").pop()!.toLowerCase();
      const extension = key.split(".").pop() || "";
      if (!supported.has(extension) || !required.has(key)) continue;
      if (uncompressedSize > 10 * 1024 * 1024) throw new Error('Image "' + name + '" exceeds the 10 MB per-image limit.');
      if (localOffset + 30 > bytes.byteLength || view.getUint32(localOffset, true) !== 0x04034b50) throw new Error("A ZIP image entry is malformed.");
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > bytes.byteLength) throw new Error('Image "' + name + '" has truncated ZIP data.');
      const compressed = new Blob([bytes.slice(dataStart, dataEnd)]);
      let content: Blob;
      if (method === 0) content = compressed;
      else if (method === 8) {
        if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot extract compressed ZIP files. Update your browser and try again.");
        const reader = compressed.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
        const chunks: Uint8Array[] = [];
        let totalSize = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            totalSize += value.byteLength;
            if (totalSize > 10 * 1024 * 1024) {
              await reader.cancel();
              throw new Error('Image "' + name + '" exceeds the 10 MB per-image limit.');
            }
            chunks.push(value);
          }
        } finally {
          reader.releaseLock();
        }
        content = new Blob(chunks.map((chunk) => chunk.slice().buffer as ArrayBuffer));
      } else throw new Error("The ZIP uses an unsupported compression method.");
      if (content.size > 10 * 1024 * 1024 || content.size !== uncompressedSize) throw new Error('Image "' + name + '" has an invalid size or exceeds the 10 MB per-image limit.');
      if (images.has(key)) throw new Error('The ZIP contains duplicate image filename "' + key + '". Use unique filenames.');
      images.set(key, content);
    }
    return images;
  }

  async function importAssessmentCsv(file?: File) {
    if (!file) return;
    setError("");
    setSourceMessage("");
    setUploadingCsvImages(Boolean(csvImageZip));
    try {
      const csvText = await file.text();
      const rows: string[][] = [];
      let row: string[] = [];
      let cell = "";
      let quoted = false;
      for (let i = 0; i < csvText.length; i++) {
        const ch = csvText[i];
        if (ch === '"' && quoted && csvText[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') quoted = !quoted;
        else if (ch === "," && !quoted) { row.push(cell.trim()); cell = ""; }
        else if ((ch === "\n" || ch === "\r") && !quoted) {
          if (ch === "\r" && csvText[i + 1] === "\n") i++;
          row.push(cell.trim()); cell = "";
          if (row.some((value) => value)) rows.push(row);
          row = [];
        } else cell += ch;
      }
      row.push(cell.trim());
      if (row.some((value) => value)) rows.push(row);
      if (rows.length < 2) throw new Error("CSV needs a header and at least one question.");
      const header = rows[0].map((value) => value.toLowerCase().replace(/["']/g, "").trim());
      const find = (...names: string[]) => header.findIndex((value) => names.includes(value));
      const qi = find("question", "prompt");
      const ai = find("option a", "option_a", "a");
      const bi = find("option b", "option_b", "b");
      const ci = find("option c", "option_c", "c");
      const di = find("option d", "option_d", "d");
      const ei = find("option e", "option_e", "e");
      const ki = find("correct answer", "correct_answer", "answer", "key");
      const xi = find("explanation", "solution");
      const imageIndex = find("question image url", "question_image_url", "image url", "image_url", "image");
      const imageAltIndex = find("question image alt", "question_image_alt", "image alt", "image_alt");
      const filenameIndex = find("question image filename", "question_image_filename", "image filename", "image_filename");
      if ([qi, ai, bi, ci, di, ki].some((index) => index < 0)) throw new Error("Required columns: Question, Option A, Option B, Option C, Option D, Correct Answer.");
      const validRows = rows.slice(1).map((values, index) => {
        const answer = (values[ki] || "").trim().toUpperCase();
        const valid = Boolean(values[qi] && values[ai] && values[bi] && values[ci] && values[di] && ["A", "B", "C", "D", "E"].includes(answer) && (answer !== "E" || (ei >= 0 && values[ei])));
        const filename = filenameIndex >= 0 ? (values[filenameIndex] || "").trim().split(/[\\/]/).pop()?.toLowerCase() || "" : "";
        return valid ? { values, answer, filename, index } : null;
      }).filter((item): item is { values: string[]; answer: string; filename: string; index: number } => item !== null);
      if (!validRows.length) throw new Error("No valid question rows found. Check the answer key and required fields.");
      const requiredNames = [...new Set(validRows.map((item) => item.filename).filter(Boolean))];
      if (requiredNames.length && !csvImageZip) throw new Error("This CSV references image filenames. Select the matching ZIP file before importing.");
      const zipImages = csvImageZip && requiredNames.length ? await extractQuestionImagesFromZip(csvImageZip, requiredNames) : new Map<string, Blob>();
      const missing = requiredNames.filter((name) => !zipImages.has(name));
      if (missing.length) throw new Error("Images missing from ZIP: " + missing.slice(0, 8).join(", ") + (missing.length > 8 ? " and more" : ""));
      if (requiredNames.length && !admin) throw new Error("Administrator session is not ready. Refresh and sign in again.");
      const urls = new Map<string, string>();
      const uploadedPaths: string[] = [];
      try {
        for (const name of requiredNames) {
          const blob = zipImages.get(name)!;
          const mime = name.endsWith(".jpg") || name.endsWith(".jpeg") ? "image/jpeg" : name.endsWith(".png") ? "image/png" : name.endsWith(".webp") ? "image/webp" : "image/gif";
          // ZIP extraction produces a Blob without a MIME type. Set it on the Blob itself
          // as well as in the Storage options so the SDK never falls back to octet-stream.
          const typedBlob = new Blob([blob], { type: mime });
          const safeName = name.replace(/[^a-zA-Z0-9._-]/g, "-");
          const storagePath = admin!.id + "/assessment-csv/" + Date.now() + "-" + Math.random().toString(36).slice(2, 8) + "-" + safeName;
          const { error: uploadError } = await supabase.storage.from("question-media").upload(storagePath, typedBlob, { cacheControl: "31536000", contentType: mime, upsert: false });
          if (uploadError) throw new Error('Could not upload "' + name + '": ' + uploadError.message);
          uploadedPaths.push(storagePath);
          const { data } = supabase.storage.from("question-media").getPublicUrl(storagePath);
          if (!data.publicUrl) throw new Error('Could not create a public URL for "' + name + '".');
          urls.set(name, data.publicUrl);
        }
      } catch (uploadFailure) {
        if (uploadedPaths.length) {
          const { error: cleanupError } = await supabase.storage.from("question-media").remove(uploadedPaths);
          if (cleanupError) throw new Error((uploadFailure instanceof Error ? uploadFailure.message : "Image upload failed.") + " Some temporary files could not be cleaned up; contact an administrator.");
        }
        throw uploadFailure;
      }
      const imported = validRows.map(({ values, answer, filename, index }) => ({
        id: "csv_" + Date.now() + "_" + index,
        prompt: values[qi],
        options: { A: values[ai], B: values[bi], C: values[ci], D: values[di], ...(ei >= 0 && values[ei] ? { E: values[ei] } : {}) },
        correct_answer: answer as "A" | "B" | "C" | "D" | "E",
        explanation: xi >= 0 ? values[xi] : undefined,
        image_url: (imageIndex >= 0 ? values[imageIndex] || undefined : undefined) || (filename ? urls.get(filename) : undefined),
        image_alt: (imageAltIndex >= 0 ? values[imageAltIndex] || undefined : undefined) || (filename ? filename.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ") : undefined),
        marks: 1,
      } satisfies AssessmentQuestion));
      setCustomQuestions((items) => [...items, ...imported]);
      setQuestionSource("csv_import");
      setSourceMessage("Imported " + imported.length + " questions" + (urls.size ? " and attached " + urls.size + " images" : "") + " successfully.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not import the CSV and image ZIP.");
    } finally {
      setUploadingCsvImages(false);
    }
  }

  async function createAssessment(event: { preventDefault: () => void }) {
    event.preventDefault();
    setError("");
    setMessage("");
    setNewlyCreatedCode(null);

    if (!title.trim()) {
      setError("Enter an assessment title.");
      return;
    }
    if (kind === "organisation_quiz" && !organisationId) {
      setError("Choose an organisation for an organisation quiz.");
      return;
    }
    if (questionSource === "bank" && !selectedSubjects.length) {
      setError("Choose at least one question-bank subject.");
      return;
    }
    if (questionSource !== "bank" && customQuestions.length === 0) {
      setError("Add or import at least one question before saving this assessment.");
      return;
    }
    if (endsAt && startsAt && new Date(endsAt) <= new Date(startsAt)) {
      setError("End time must be later than start time.");
      return;
    }
    if (questionSource === "bank" && difficultyAllocation && difficultyAllocation.policyApplied === "strict" && !difficultyAllocation.ok) {
      setError(difficultyAllocation.errorMessage || "Strict difficulty distribution requirements cannot be satisfied.");
      return;
    }

    setSaving(true);
    try {
      const { data: sessionData, error: authError } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (authError || !accessToken) throw new Error("Your administrator session has expired. Sign in again to continue.");

      const res = await fetch("/api/admin/assessments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim() || null,
          assessment_type: kind,
          organisation_id: organisationId || null,
          question_source: questionSource,
          custom_questions: customQuestions,
          subjects: selectedSubjects,
          categories: categories.split(",").map((x) => x.trim()).filter(Boolean),
          question_count: questionSource === "bank" ? Math.min(500, Math.max(1, questionCount)) : customQuestions.length,
          duration_minutes: durationMinutes,
          max_attempts: Math.min(100, Math.max(1, maxAttempts)),
          pass_percentage: Math.min(100, Math.max(0, passPercentage)),
          shuffle_questions: shuffleQuestions,
          starts_at: startsAt || null,
          ends_at: endsAt || null,
          access_code_required: accessRequired,
          custom_code: accessRequired && customCodeInput.trim() ? customCodeInput.trim() : undefined,
          max_redemptions: accessRequired ? maxRedemptionsInput : undefined,
          result_release: resultRelease,
          theme: assessmentTheme,
          anti_tab_enabled: antiTabEnabled,
          anti_tab_grace_seconds: antiTabGraceSeconds,
          leaderboard_enabled: leaderboardEnabled,
          status: "draft",
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Could not create assessment.");
      }

      const created = data.assessment;
      if (data.access_code) {
        setNewlyCreatedCode({
          title: created.title,
          code: data.access_code,
          id: created.id,
        });
      }

      setTitle("");
      setDescription("");
      setCategories("");
      setCustomQuestions([]);
      setQuestionSource("bank");
      setCustomCodeInput("");
      setMessage(
        data.access_code
          ? `Assessment draft saved with Examination Code: ${data.access_code}. Publish when ready to accept candidates.`
          : "Assessment saved as a draft. Publish after confirming the question pool and access settings."
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create assessment.");
    } finally {
      setSaving(false);
    }
  }

  async function updateLeaderboardPolicy(a: Assessment, enabled: boolean) {
    setSaving(true);
    setError("");
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Your administrator session has expired. Sign in again.");
      const response = await fetch(`/api/admin/assessments/${a.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ leaderboard_enabled: enabled }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "Could not update leaderboard settings.");
      setAssessments((items) => items.map((item) => item.id === a.id ? { ...item, leaderboard_enabled: enabled } : item));
      setMessage(enabled ? "Student leaderboard enabled." : "Student leaderboard disabled.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update leaderboard settings.");
    } finally {
      setSaving(false);
    }
  }

  async function updateAntiTabPolicy(a: Assessment, enabled: boolean, seconds = a.anti_tab_grace_seconds || 15) {
    setSaving(true);
    setError("");
    const { error: updateError } = await supabase.from("learning_assessments")
      .update({ anti_tab_enabled: enabled, anti_tab_grace_seconds: Math.min(120, Math.max(5, seconds)) })
      .eq("id", a.id);
    if (updateError) setError(updateError.message);
    else {
      setMessage(`Anti-switch-tab protection ${enabled ? "enabled" : "disabled"} for "${a.title}".`);
      await load();
    }
    setSaving(false);
  }

  async function setAssessmentResultRelease(a: Assessment, release: "admin_only" | "after_submit") {
    const releasing = release === "after_submit";
    const confirmed = window.confirm(
      releasing
        ? `Release results and corrections for "${a.title}" now? All completed candidates will be able to view their results and corrections.`
        : `Withhold results and corrections for "${a.title}"? Candidates will no longer be able to view them until you release them again. Existing attempts will be preserved.`
    );
    if (!confirmed) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (sessionError || !accessToken) throw new Error("Your administrator session has expired. Sign in again.");
      const response = await fetch(`/api/admin/assessments/${encodeURIComponent(a.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ result_release: release }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok || !data.assessment || data.assessment.result_release !== release) {
        throw new Error(data.error || "The server did not confirm the result-release setting.");
      }
      setAssessments((items) => items.map((item) => item.id === a.id ? { ...item, result_release: release } : item));
      setMessage(releasing
        ? `Results and corrections released for "${a.title}". Candidates can return to the assessment page to view them.`
        : `Results and corrections withheld for "${a.title}". Completed attempts remain saved.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update result-release settings.");
    } finally {
      setSaving(false);
    }
  }

  async function togglePublished(a: Assessment) {
    if (!a.is_published && !window.confirm("Publish this assessment configuration? Learners will be able to start it as soon as its schedule and access rules permit.")) return;
    setSaving(true);
    setError("");
    setMessage("");
    const nextPublished = !a.is_published;
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (sessionError || !accessToken) throw new Error("Your administrator session has expired. Sign in again.");
      const response = await fetch(`/api/admin/assessments/${encodeURIComponent(a.id)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ is_published: nextPublished }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok || !data.assessment) {
        throw new Error(data.error || "Could not update the assessment publication state.");
      }
      const expectedStatus = nextPublished ? "open" : "draft";
      if (data.assessment.is_published !== nextPublished || data.assessment.status !== expectedStatus) {
        throw new Error("The server did not confirm the expected publication state. Please refresh and try again.");
      }
      setMessage(a.is_published ? "Assessment unpublished." : "Assessment published and live!");
      await load();
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : "Could not update assessment publication state.");
    }
    setSaving(false);
  }

  async function handleGenerateOrSetCode(a: Assessment, customCode?: string) {
    setModalActionLoading(true);
    setError("");
    setMessage("");

    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (sessionError || !accessToken) throw new Error("Your administrator session has expired. Sign in again.");
      const res = await fetch(`/api/admin/assessments/${a.id}/code`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          action: customCode ? "set" : "generate",
          custom_code: customCode || undefined,
          max_redemptions: modalMaxRedemptions || 500,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to configure examination code.");
      }

      setNewlyCreatedCode({
        title: a.title,
        code: data.code,
        id: a.id,
      });
      setMessage(`New examination code generated: ${data.code}`);
      setModalAssessment(null);
      setModalCustomCode("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error managing code.");
    } finally {
      setModalActionLoading(false);
    }
  }

  async function handleRevokeCode(a: Assessment) {
    if (!window.confirm(`Revoke the access code for "${a.title}"? Students with this code will no longer be permitted entry.`)) return;
    setModalActionLoading(true);
    setError("");
    setMessage("");

    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (sessionError || !accessToken) throw new Error("Your administrator session has expired. Sign in again.");
      const res = await fetch(`/api/admin/assessments/${a.id}/code`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to revoke code.");
      }
      setMessage(`Examination access code for "${a.title}" has been revoked.`);
      setModalAssessment(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error revoking code.");
    } finally {
      setModalActionLoading(false);
    }
  }

  const copyToClipboard = (text: string, label: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setMessage(`Copied ${label} to clipboard!`);
    }
  };

  const orgName = (id: string | null) => (id ? organisations.find((o) => o.id === id)?.name ?? "Organisation" : "Open competition");

  if (loading) {
    return (
      <main className="admin-page">
        <div className="admin-container">
          <section className="admin-card">Loading organised assessments…</section>
        </div>
      </main>
    );
  }

  return (
    <main className="admin-page">
      <div className="admin-container">
        <section className="admin-hero">
          <div className="admin-hero-top">
            <div>
              <div className="admin-badge">BrainLab Academy · Assessment administration</div>
              <h1 className="admin-title">Organisation Quizzes, Tests & Competitions</h1>
              <p className="admin-subtitle">
                Configure assessment rules, subjects, questions, duration, schedules, access codes, attempt limits, and result policies.
              </p>
              {admin && <div className="admin-user-chip">{admin.email} · {admin.role.replaceAll("_", " ")}</div>}
            </div>
            <div className="admin-actions">
              <button className="admin-btn-light" onClick={() => router.push("/admin/dashboard")}>Dashboard</button>
              <button className="admin-btn-light" onClick={() => router.push("/admin/academy-assessments")}>Question Builder &amp; CSV Import</button>
              <button className="admin-btn-light" onClick={() => router.push("/admin/academy-access")}>Organisations &amp; Access Codes</button>
            </div>
          </div>
        </section>

        {error && <div className="admin-message text-rose-600 bg-rose-50 border border-rose-200" role="alert">{error}</div>}
        {message && <div className="admin-message text-emerald-700 bg-emerald-50 border border-emerald-200" role="status">{message}</div>}

        {/* Newly Created Code Share Banner */}
        {newlyCreatedCode && (
          <div className="admin-card bg-blue-50/80 dark:bg-blue-950/40 border-2 border-blue-400 p-6 rounded-2xl mb-6 shadow-md animate-fade-in">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <span className="text-xs font-black uppercase tracking-wider text-blue-700 dark:text-cyan-300">
                  🎉 Examination Code Ready to Share
                </span>
                <h3 className="text-lg font-black text-slate-900 dark:text-white mt-0.5">
                  {newlyCreatedCode.title}
                </h3>
                <div className="flex items-center gap-3 mt-2">
                  <span className="font-mono text-2xl font-black px-4 py-1.5 bg-white dark:bg-slate-900 border border-blue-300 rounded-xl text-blue-800 dark:text-cyan-400 select-all">
                    {newlyCreatedCode.code}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(newlyCreatedCode.code, "Examination Code")}
                    className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition active:scale-95 cursor-pointer"
                  >
                    Copy Code
                  </button>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => {
                    const host = typeof window !== "undefined" ? window.location.origin : "https://www.brainlabacademy.com.ng";
                    copyToClipboard(`${host}/assessments/${newlyCreatedCode.id}?code=${encodeURIComponent(newlyCreatedCode.code)}`, "Direct Examination Link");
                  }}
                  className="px-4 py-2 rounded-xl border border-blue-300 bg-white dark:bg-slate-900 hover:bg-blue-100 dark:hover:bg-slate-800 text-xs font-bold text-blue-900 dark:text-cyan-300 transition text-center cursor-pointer"
                >
                  🔗 Copy Direct Exam Link
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(`Hello, here is your examination link and code for ${newlyCreatedCode.title}:\n\nCode: ${newlyCreatedCode.code}\nLink: https://www.brainlabacademy.com.ng/assessments/${newlyCreatedCode.id}?code=${encodeURIComponent(newlyCreatedCode.code)}`)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition text-center cursor-pointer"
                >
                  💬 Share to WhatsApp
                </a>
              </div>
            </div>
          </div>
        )}

        <section className="admin-section flex flex-col gap-6">
          {/* Create Assessment Form */}
          <form className="admin-card" onSubmit={createAssessment}>
            <h2 className="admin-card-title">Create assessment draft</h2>
            <label className="admin-label">Assessment type</label>
            <select className="admin-input" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="organisation_quiz">Organisation quiz</option>
              <option value="competition">Competition</option>
            </select>

            {kind === "organisation_quiz" && (
              <>
                <label className="admin-label">Organisation</label>
                {organisations.some((o) => o.status === "active") ? (
                  <select className="admin-input" value={organisationId} onChange={(e) => setOrganisationId(e.target.value)} required>
                    <option value="">Choose organisation</option>
                    {organisations.filter((o) => o.status === "active").map((o) => (
                      <option key={o.id} value={o.id}>{o.name}</option>
                    ))}
                  </select>
                ) : (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                    <p className="font-bold">No active organisations have been created yet.</p>
                    <p className="mt-1">Create an organisation first, then return here to assign its quizzes and tests.</p>
                    <a href="/admin/academy-access" className="mt-3 inline-flex rounded-lg bg-slate-900 px-4 py-2 font-bold text-white hover:bg-slate-700">
                      Create / Manage Organisations
                    </a>
                  </div>
                )}
              </>
            )}

            {kind === "competition" && (
              <>
                <label className="admin-label">Organisation (optional)</label>
                <select className="admin-input" value={organisationId} onChange={(e) => setOrganisationId(e.target.value)}>
                  <option value="">Open competition</option>
                  {organisations.filter((o) => o.status === "active").map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              </>
            )}

            <label className="admin-label">Title</label>
            <input className="admin-input" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={255} />

            <label className="admin-label">Description and instructions</label>
            <textarea className="admin-input" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />

            <label className="admin-label mt-3">Question source</label>
            <select className="admin-input" value={questionSource} onChange={(e) => { setQuestionSource(e.target.value as typeof questionSource); setSourceMessage(""); }}>
              <option value="bank">Main Question Bank</option>
              <option value="custom_builder">Question Builder</option>
              <option value="csv_import">Upload CSV spreadsheet</option>
            </select>
            <p className="admin-help">Choose where this assessment gets its questions. You can use the main bank or attach your own questions.</p>

            {questionSource === "bank" ? (
              <>
                <fieldset className="mt-4">
                  <legend className="admin-label">Question subjects</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {subjects.map((s) => (
                      <label key={s.name} className="flex gap-2 rounded border p-2 text-sm">
                        <input type="checkbox" checked={selectedSubjects.includes(s.name)}
                          onChange={(e) => setSelectedSubjects((old) => (e.target.checked ? [...old, s.name] : old.filter((x) => x !== s.name)))} />
                        <span>{s.name} ({s.question_count})</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label className="admin-label">Categories (optional, comma separated)</label>
                <input className="admin-input" value={categories} onChange={(e) => setCategories(e.target.value)} placeholder="e.g. algebra, geometry" />
                <label className="admin-label">Question count</label>
                <input className="admin-input" type="number" min={1} max={500} value={questionCount} onChange={(e) => setQuestionCount(Number(e.target.value) || 1)} />
                <div className="mt-4 mb-2">
                  <DifficultySlider totalQuestions={Math.min(500, Math.max(1, questionCount))} onChange={setDifficultyAllocation} />
                </div>
              </>
            ) : (
              <div className="mt-4 space-y-4 rounded-xl border border-blue-200 bg-blue-50/60 p-4 dark:border-slate-700 dark:bg-slate-900/80">
                {questionSource === "csv_import" ? (
                  <>
                    <div>
                      <p className="text-sm font-bold text-blue-950 dark:text-blue-100">Import questions from CSV</p>
                      <p className="mt-1 text-xs text-blue-900 dark:text-slate-300">Required columns: Question, Option A, Option B, Option C, Option D, Correct Answer. Optional: Option E, Explanation, Question Image URL, Question Image Alt and Question Image Filename.</p>
                      <p className="mt-2 text-xs text-blue-900 dark:text-slate-300">For bulk images, list each image filename in the CSV and upload one ZIP containing those files. JPG, JPEG, PNG, WEBP and GIF are supported (10 MB per image).</p>
                    </div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">1. Question images ZIP (optional — select this first)
                      <input type="file" accept=".zip,application/zip" disabled={uploadingCsvImages} className="mt-1 block w-full text-sm text-slate-800 dark:text-slate-200 file:mr-3 file:rounded-lg file:border-0 file:bg-blue-100 file:px-3 file:py-2 file:font-semibold file:text-blue-900 dark:file:bg-slate-700 dark:file:text-slate-100" onChange={(e) => setCsvImageZip(e.target.files?.[0] || null)} />
                      <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{csvImageZip ? csvImageZip.name : "Choose a ZIP file with the matching image files."}</span>
                    </label>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">2. Questions CSV (select after the ZIP)
                      <input type="file" accept=".csv,text/csv" disabled={uploadingCsvImages} className="mt-1 block w-full text-sm text-slate-800 dark:text-slate-200 file:mr-3 file:rounded-lg file:border-0 file:bg-blue-100 file:px-3 file:py-2 file:font-semibold file:text-blue-900 dark:file:bg-slate-700 dark:file:text-slate-100" onChange={(e) => { void importAssessmentCsv(e.target.files?.[0]); e.currentTarget.value = ""; }} />
                    </label>
                    {uploadingCsvImages && <p className="text-xs font-semibold text-blue-700 dark:text-blue-300">Uploading and matching question images…</p>}
                    <a className="text-xs font-bold text-blue-800 underline dark:text-blue-300" href="data:text/csv;charset=utf-8,Question%2COption%20A%2COption%20B%2COption%20C%2COption%20D%2CCorrect%20Answer%2CExplanation%2CQuestion%20Image%20URL%2CQuestion%20Image%20Alt%2CQuestion%20Image%20Filename%0A%22What%20is%202%2B2%3F%22%2C3%2C4%2C5%2C6%2CB%2C%22Basic%20addition%22%2C%2C" download="brainlab-assessment-template.csv">Download CSV template</a>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-bold text-blue-950 dark:text-blue-100">Build questions</p>
                    <textarea className="admin-input" rows={3} value={builderPrompt} onChange={(e) => setBuilderPrompt(e.target.value)} placeholder="Enter the question prompt" />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(["A", "B", "C", "D", "E"] as const).map((option) => (
                        <label key={option} className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          Option {option}
                          <input className="admin-input mt-1" value={builderOptions[option]} onChange={(e) => setBuilderOptions((old) => ({ ...old, [option]: e.target.value }))} />
                        </label>
                      ))}
                    </div>
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">Correct answer</label>
                    <select className="admin-input" value={builderAnswer} onChange={(e) => setBuilderAnswer(e.target.value as typeof builderAnswer)}>
                      {(["A", "B", "C", "D", "E"] as const).map((option) => <option key={option} value={option} disabled={option === "E" && !builderOptions.E.trim()}>Option {option}</option>)}
                    </select>
                    <div className="space-y-2 rounded-xl border border-dashed border-blue-300 bg-white/70 p-3 dark:border-slate-600 dark:bg-slate-800/70">
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">Question image (optional)
                        <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" disabled={uploadingBuilderImage} onChange={(e) => { void uploadBuilderImage(e.target.files?.[0]); e.currentTarget.value = ""; }} className="mt-2 block w-full text-xs text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-blue-100 file:px-3 file:py-2 file:font-semibold file:text-blue-900 dark:text-slate-200 dark:file:bg-slate-700 dark:file:text-slate-100" />
                      </label>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">JPG, PNG, WEBP or GIF · Maximum 10 MB. Images are stored in BrainLab question media.</p>
                      {uploadingBuilderImage && <p className="text-xs font-semibold text-blue-700 dark:text-blue-300">Uploading image…</p>}
                      {builderImageUrl && <div className="flex items-start gap-3"><Image src={builderImageUrl} alt={builderImageAlt || "Question image preview"} width={320} height={220} unoptimized className="max-h-36 w-auto rounded-lg border border-slate-200 object-contain" /><button type="button" className="text-xs font-bold text-rose-700 underline" onClick={() => { setBuilderImageUrl(""); setBuilderImageAlt(""); }}>Remove image</button></div>}
                      {builderImageUrl && <input className="admin-input" value={builderImageAlt} onChange={(e) => setBuilderImageAlt(e.target.value)} placeholder="Image description for accessibility (optional)" maxLength={120} />}
                    </div>
                    <textarea className="admin-input" rows={2} value={builderExplanation} onChange={(e) => setBuilderExplanation(e.target.value)} placeholder="Explanation (optional)" />
                    <button type="button" className="admin-btn-primary" onClick={addBuilderQuestion}>Add question</button>
                  </>
                )}
                {sourceMessage && <p className="text-xs font-bold text-emerald-800 dark:text-emerald-300">{sourceMessage}</p>}
                <div className="rounded-lg border border-blue-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-800">
                  <p className="text-xs font-bold text-slate-900 dark:text-slate-100">Questions attached: {customQuestions.length}</p>
                  {customQuestions.length > 0 && (
                    <ol className="mt-2 space-y-2 text-xs text-slate-700 dark:text-slate-200">
                      {customQuestions.map((question, index) => (
                        <li key={question.id} className="flex items-start justify-between gap-3">
                          <span className="min-w-0">{index + 1}. {question.prompt}{question.image_url && <Image src={question.image_url} alt={question.image_alt || "Question image"} width={320} height={220} unoptimized className="mt-2 max-h-24 w-auto rounded-lg object-contain" />}</span>
                          <button type="button" className="font-bold text-rose-700 underline" onClick={() => setCustomQuestions((items) => items.filter((item) => item.id !== question.id))}>Remove</button>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </div>
            )}

            <label className="admin-label mt-3">Candidate experience theme</label>
            <select className="admin-input" value={assessmentTheme} onChange={(e) => setAssessmentTheme(e.target.value as typeof assessmentTheme)}>
              <option value="blue">BrainLab Blue — blue and ash</option>
              <option value="red">Crimson — red and white</option>
              <option value="gold">Prestige Gold — gold and white</option>
            </select>
            <p className="admin-help">This choice applies to this assessment only. Candidates cannot change it.</p>



            <label className="admin-label">Duration (minutes; 0 = untimed)</label>
            <input className="admin-input" type="number" min={0} max={480} value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value) || 0)} />

            <label className="admin-label">Maximum attempts</label>
            <input className="admin-input" type="number" min={1} max={100} value={maxAttempts} onChange={(e) => setMaxAttempts(Number(e.target.value) || 1)} />

            <label className="admin-label">Pass mark (%)</label>
            <input className="admin-input" type="number" min={0} max={100} value={passPercentage} onChange={(e) => setPassPercentage(Math.min(100, Math.max(0, Number(e.target.value) || 0)))} />

            <label className="flex items-center gap-3 rounded-lg border border-slate-200 p-3 text-sm font-semibold">
              <input type="checkbox" checked={shuffleQuestions} onChange={(e) => setShuffleQuestions(e.target.checked)} />
              Shuffle questions for each candidate
            </label>

            <label className="admin-label">Start time (optional)</label>
            <input className="admin-input" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />

            <label className="admin-label">End time (optional)</label>
            <input className="admin-input" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />

            {/* Access Code Options */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 mt-3 bg-slate-50/50 dark:bg-slate-900/40 space-y-3">
              <label className="admin-toggle">
                <input type="checkbox" checked={accessRequired} onChange={(e) => setAccessRequired(e.target.checked)} />
                <span className="font-bold">Require an assessment-specific examination code</span>
              </label>

              {accessRequired && (
                <div className="pl-6 space-y-3 pt-2">
                  <div>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                      Custom Examination Code (optional)
                    </label>
                    <input
                      className="admin-input font-mono uppercase mt-1"
                      value={customCodeInput}
                      onChange={(e) => setCustomCodeInput(e.target.value.toUpperCase())}
                      placeholder="e.g. MTH101-MIDTERM or leave blank to auto-generate"
                    />
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Leave blank to generate a secure, unique examination code automatically.
                    </p>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                      Redemption Capacity (Max candidates)
                    </label>
                    <input
                      className="admin-input mt-1"
                      type="number"
                      min={1}
                      max={100000}
                      value={maxRedemptionsInput}
                      onChange={(e) => setMaxRedemptionsInput(Number(e.target.value) || 500)}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <label className="flex items-center gap-3 text-sm font-bold text-slate-800">
                <input type="checkbox" checked={antiTabEnabled} onChange={(e) => setAntiTabEnabled(e.target.checked)} />
                Enable anti-switch-tab protection
              </label>
              <p className="admin-help mt-2">If a candidate leaves the assessment tab or the browser window loses focus, the page is obscured and a return countdown begins. At zero, the attempt is submitted automatically.</p>
              {antiTabEnabled && (
                <div className="mt-3 max-w-xs">
                  <label className="admin-label">Grace period before auto-submit (seconds)</label>
                  <input className="admin-input mt-1" type="number" min={5} max={120} step={1} value={antiTabGraceSeconds} onChange={(e) => setAntiTabGraceSeconds(Math.min(120, Math.max(5, Number(e.target.value) || 15)))} />
                  <p className="admin-help">Choose between 5 and 120 seconds. Default: 15 seconds.</p>
                </div>
              )}
            </div>

            <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50 p-4">
              <label className="flex items-center gap-3 text-sm font-bold text-indigo-950">
                <input type="checkbox" checked={leaderboardEnabled} onChange={(e) => setLeaderboardEnabled(e.target.checked)} />
                Enable student leaderboard for this assessment
              </label>
              <p className="mt-2 text-xs text-indigo-800">Students can view anonymised rankings after submission, subject to the result-release setting. Disabled by default.</p>
            </div>

            <label className="admin-label mt-3">Result release</label>
            <select className="admin-input" value={resultRelease} onChange={(e) => setResultRelease(e.target.value as typeof resultRelease)}>
              <option value="after_submit">After submission</option>
              <option value="after_close">After assessment closes</option>
              <option value="admin_only">Administrator only</option>
            </select>

            <button className="admin-btn-primary mt-4" disabled={saving || !title.trim() || (kind === "organisation_quiz" && !organisations.some((o) => o.status === "active")) || (questionSource === "bank" ? !selectedSubjects.length : !customQuestions.length)}>
              {saving ? "Saving…" : "Save draft"}
            </button>
          </form>

          {/* Configured Assessments List */}
          <div className="admin-card">
            <h2 className="admin-card-title">Configured assessments</h2>
            {assessments.length === 0 ? (
              <p className="admin-help">No organisation quizzes or competitions yet.</p>
            ) : (
              assessments.map((a) => {
                const codeObj = assessmentCodes[a.id];
                return (
                  <article key={a.id} className="border-b py-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong>{a.title}</strong>
                        <p className="admin-help">{a.assessment_type.replaceAll("_", " ")} · {orgName(a.organisation_id)}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {!a.is_published && (
                          <>
                            <button
                              type="button"
                              className="admin-btn-light"
                              onClick={() => router.push(`/admin/organised-assessments/${encodeURIComponent(a.id)}/preview`)}
                            >
                              Test Preview
                            </button>
                            <button
                              type="button"
                              className="admin-btn-light"
                              onClick={() => router.push(`/assessments/${encodeURIComponent(a.id)}?preview=1`)}
                            >
                              Candidate Preview
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className={a.is_published ? "admin-btn-light" : "admin-btn-primary"}
                          disabled={saving}
                          onClick={() => void togglePublished(a)}
                        >
                          {a.is_published ? "Unpublish" : "Publish"}
                        </button>
                      </div>
                    </div>

                    <p className="admin-help">
                      {a.question_count} questions · {a.duration_seconds ? Math.round(a.duration_seconds / 60) + " min" : "untimed"} · {a.max_attempts} attempt(s) · {a.theme || "blue"} theme · results: {a.result_release.replaceAll("_", " ")}
                    </p>

                    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 ${a.result_release === "after_submit" ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
                      <div>
                        <p className={`text-xs font-black ${a.result_release === "after_submit" ? "text-emerald-950" : "text-amber-950"}`}>
                          {a.result_release === "after_submit" ? "Results & corrections are released" : "Results & corrections are withheld"}
                        </p>
                        <p className={`mt-1 text-xs ${a.result_release === "after_submit" ? "text-emerald-800" : "text-amber-800"}`}>
                          {a.result_release === "after_submit" ? "Candidates can return to view their results and latest-attempt corrections." : "Completed attempts are saved. Candidates can view them after you release them."}
                        </p>
                      </div>
                      <button type="button" className={a.result_release === "after_submit" ? "admin-btn-light" : "admin-btn-primary"} disabled={saving} onClick={() => void setAssessmentResultRelease(a, a.result_release === "after_submit" ? "admin_only" : "after_submit")}>
                        {a.result_release === "after_submit" ? "Withhold Results & Corrections" : "Release Results & Corrections"}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-xs">
                      <label className="flex items-center gap-2 font-bold text-indigo-950">
                        <input type="checkbox" checked={a.leaderboard_enabled === true} disabled={saving} onChange={(e) => void updateLeaderboardPolicy(a, e.target.checked)} />
                        Student leaderboard {a.leaderboard_enabled ? "ON" : "OFF"}
                      </label>
                      <span className="text-indigo-800">Anonymised ranking · score, then completion time</span>
                      {a.leaderboard_enabled && <a className="font-bold underline" href={`/assessments/${a.id}/leaderboard`} target="_blank" rel="noreferrer">Preview leaderboard</a>}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                      <label className="flex items-center gap-2 font-bold">
                        <input type="checkbox" checked={a.anti_tab_enabled === true} disabled={saving} onChange={(e) => void updateAntiTabPolicy(a, e.target.checked)} />
                        Anti-switch-tab {a.anti_tab_enabled ? "ON" : "OFF"}
                      </label>
                      {a.anti_tab_enabled && (
                        <label className="flex items-center gap-2">
                          Grace period
                          <select className="admin-input !w-auto !py-1" value={a.anti_tab_grace_seconds || 15} disabled={saving} onChange={(e) => void updateAntiTabPolicy(a, true, Number(e.target.value))}>
                            {[5, 10, 15, 20, 30, 45, 60, 90, 120].map((n) => <option key={n} value={n}>{n}s</option>)}
                          </select>
                        </label>
                      )}
                    </div>

                    {(a.starts_at || a.ends_at) && (
                      <p className="admin-help text-xs">
                        {a.starts_at ? new Date(a.starts_at).toLocaleString() : "No start"} → {a.ends_at ? new Date(a.ends_at).toLocaleString() : "No end"}
                      </p>
                    )}

                    {/* Examination Code Status & Actions */}
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <div>
                        {a.access_code_required ? (
                          codeObj ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 text-emerald-800 dark:text-emerald-300 font-mono font-bold">
                              <span>🔑 Code ending in</span>
                              <span className="font-black underline">{codeObj.code_hint}</span>
                              <span className="text-[10px] font-sans font-normal opacity-80">({codeObj.redemption_count}/{codeObj.max_redemptions} used)</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 text-amber-800 dark:text-amber-300 font-bold">
                              ⚠️ Code required but unassigned
                            </span>
                          )
                        ) : (
                          <span className="text-slate-500 font-semibold">Open access (No code required)</span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setModalAssessment(a)}
                          className="px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          🔑 {codeObj ? "Manage Code" : "Set Code"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const host = typeof window !== "undefined" ? window.location.origin : "https://www.brainlabacademy.com.ng";
                            copyToClipboard(`${host}/assessments/${a.id}`, "Assessment Link");
                          }}
                          className="px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          🔗 Copy Link
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>

        {/* Modal for Managing Assessment Code */}
        {modalAssessment && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl space-y-5 animate-fade-in">
              <div className="flex items-center justify-between border-b pb-3 border-slate-100 dark:border-slate-800">
                <h3 className="text-lg font-black text-slate-900 dark:text-white">
                  Manage Examination Code
                </h3>
                <button
                  type="button"
                  onClick={() => setModalAssessment(null)}
                  className="text-slate-400 hover:text-slate-600 text-lg cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div>
                <p className="text-sm font-bold text-slate-800 dark:text-slate-200">{modalAssessment.title}</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Set a custom code or generate a clean PIN for your students to enter.
                </p>
              </div>

              {assessmentCodes[modalAssessment.id] && (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1 font-mono">
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-sans">Active Code:</span>
                    <span className="font-black">Ending in ****{assessmentCodes[modalAssessment.id].code_hint}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-sans">Redemptions:</span>
                    <span>{assessmentCodes[modalAssessment.id].redemption_count} of {assessmentCodes[modalAssessment.id].max_redemptions}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-sans">Expires:</span>
                    <span>{assessmentCodes[modalAssessment.id].expires_at ? new Date(assessmentCodes[modalAssessment.id].expires_at!).toLocaleDateString() : "Never"}</span>
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Set Custom Code (or leave blank to auto-generate)
                  </label>
                  <input
                    className="admin-input uppercase font-mono mt-1"
                    placeholder="e.g. MTH101-MIDTERM"
                    value={modalCustomCode}
                    onChange={(e) => setModalCustomCode(e.target.value.toUpperCase())}
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Max Redemptions
                  </label>
                  <input
                    className="admin-input mt-1"
                    type="number"
                    min={1}
                    max={100000}
                    value={modalMaxRedemptions}
                    onChange={(e) => setModalMaxRedemptions(Number(e.target.value) || 500)}
                  />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2 pt-2">
                <button
                  type="button"
                  disabled={modalActionLoading}
                  onClick={() => void handleGenerateOrSetCode(modalAssessment, modalCustomCode.trim() || undefined)}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  {modalActionLoading ? "Processing…" : modalCustomCode.trim() ? "Set Custom Code" : "Generate Clean Code"}
                </button>

                {assessmentCodes[modalAssessment.id] && (
                  <button
                    type="button"
                    disabled={modalActionLoading}
                    onClick={() => void handleRevokeCode(modalAssessment)}
                    className="py-2.5 px-3 rounded-xl border border-rose-300 text-rose-600 hover:bg-rose-50 text-xs font-bold transition cursor-pointer disabled:opacity-50"
                  >
                    Revoke Code
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
