"use client";

import { useCallback,useEffect,useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../../lib/supabase";
import { getAdminSession,type AdminUser } from "../../lib/adminAuth";
import { adminHasPermission } from "../../lib/adminRoles";
import "../admin.css";

type Assessment={id:string;title:string;assessment_type:string;organisation_id:string|null;is_published:boolean};
type AttemptResult={attempt_id:string;user_id:string;attempt_number:number;status:string;score:number|null;total:number|null;percentage:number|null;started_at:string;submitted_at:string|null;deadline_at:string|null;auto_submitted:boolean;answer_count:number};

export default function AcademyResultsAdminPage(){
 const router=useRouter();
 const [admin,setAdmin]=useState<AdminUser|null>(null);
 const [assessments,setAssessments]=useState<Assessment[]>([]);
 const [assessmentId,setAssessmentId]=useState("");
 const [attempts,setAttempts]=useState<AttemptResult[]>([]);
 const [resultRelease,setResultRelease]=useState("");
 const [loading,setLoading]=useState(true);
 const [working,setWorking]=useState(false);
 const [error,setError]=useState("");
 const [message,setMessage]=useState("");
 const [deletingAttemptId,setDeletingAttemptId]=useState("");

 const loadAssessments=useCallback(async()=>{
   const {data,error:queryError}=await supabase.from("learning_assessments").select("id,title,assessment_type,organisation_id,is_published").order("created_at",{ascending:false});
   if(queryError){setError("Could not load assessment records for this administrator.");return;}
   const rows=(data??[]) as Assessment[];setAssessments(rows);setAssessmentId((old)=>old||rows[0]?.id||"");
   return rows[0]?.id||"";
 },[]);

 const loadResults=useCallback(async(id:string)=>{
   if(!id)return;
   const {data,error:rpcError}=await supabase.rpc("get_organisation_assessment_results",{p_assessment_id:id});
   if(rpcError){setError(rpcError.message);setAttempts([]);}
   else if(!data?.ok){setError(data?.message||"Could not load results.");setAttempts([]);}
   else{setAttempts((data.attempts??[]) as AttemptResult[]);setResultRelease(data.result_release||"");setMessage(`Loaded ${(data.attempts??[]).length} attempt record(s).`);}
   setWorking(false);
 },[]);

 async function deleteSingleResult(attempt:AttemptResult){
   const confirmed=window.confirm(`Delete this candidate's result (attempt #${attempt.attempt_number})? This permanently removes the attempt and its saved answers. The assessment itself will remain.`);
   if(!confirmed)return;
   setError("");setMessage("");setWorking(true);setDeletingAttemptId(attempt.attempt_id);
   try{
     const {data,error:rpcError}=await supabase.rpc("delete_organisation_assessment_result",{p_attempt_id:attempt.attempt_id});
     if(rpcError)throw rpcError;
     if(!data?.ok)throw new Error(data?.message||"Could not delete this result.");
     await loadResults(assessmentId);
     setMessage("Individual assessment result deleted successfully.");
   }catch(e){setError(e instanceof Error?e.message:"Could not delete this result.");}
   finally{setWorking(false);setDeletingAttemptId("");}
 }

 async function deleteAllResults(){
   if(!selected||attempts.length===0)return;
   const confirmed=window.confirm(`Delete ALL ${attempts.length} attempt record(s) for "${selected.title}"? This permanently removes every candidate result and saved answer for this assessment. The assessment, questions, access settings, and other assessments will remain. This cannot be undone.`);
   if(!confirmed)return;
   setError("");setMessage("");setWorking(true);
   try{
     const {data,error:rpcError}=await supabase.rpc("delete_organisation_assessment_results",{p_assessment_id:assessmentId});
     if(rpcError)throw rpcError;
     if(!data?.ok)throw new Error(data?.message||"Could not delete assessment results.");
     await loadResults(assessmentId);
     setMessage(`Deleted ${data.deleted_count??0} result record(s). The assessment remains available.`);
   }catch(e){setError(e instanceof Error?e.message:"Could not delete assessment results.");}
   finally{setWorking(false);}
 }

  function exportCsv() {
    if (!attempts.length) return;
    const headers = ["Learner User ID", "Attempt Number", "Status", "Score", "Total", "Percentage", "Answers Saved", "Started At", "Submitted At", "Auto Submitted"];
    const rows = attempts.map((a) => [
      a.user_id,
      a.attempt_number,
      a.status,
      a.score ?? "",
      a.total ?? "",
      a.percentage ?? "",
      a.answer_count,
      a.started_at,
      a.submitted_at ?? "",
      a.auto_submitted ? "Yes" : "No",
    ]);
    const csvContent = [headers.join(","), ...rows.map((r) => r.map((val) => '"' + String(val).replaceAll('"', '""') + '"').join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "academy_results_" + (assessmentId || "export") + "_" + Date.now() + ".csv";
    link.click();
    URL.revokeObjectURL(url);
  }


 useEffect(()=>{
   let active=true;
   async function init(){
     const session=await getAdminSession();if(!active)return;
     if(!session){router.replace("/account");return;}
     setAdmin(session);
     const checks=await Promise.all([adminHasPermission("analytics.read"),adminHasPermission("cbt.results.read"),adminHasPermission("institution.manage"),adminHasPermission("learning.content.manage")]);
     if(!active)return;
     if(!checks.some(Boolean)&&!["super_admin","platform_admin"].includes(session.role)){setError("This workspace requires assessment-results, institution, or Learning Hub administration permission.");setLoading(false);return;}
     const firstId=await loadAssessments();if(firstId)await loadResults(firstId);if(active)setLoading(false);
   }
   void init().catch(()=>{if(active){setError("Could not verify administrator access.");setLoading(false);}});
   return()=>{active=false;};
 },[router,loadAssessments,loadResults]);
 const selected=assessments.find((a)=>a.id===assessmentId);
 if(loading)return <main className="admin-page"><div className="admin-container"><section className="admin-card">Loading assessment results…</section></div></main>;
 return <main className="admin-page"><div className="admin-container">
  <section className="admin-hero"><div className="admin-hero-top"><div><div className="admin-badge">BrainLab Academy · Results administration</div><h1 className="admin-title">Assessment Results</h1><p className="admin-subtitle">Review attempts, scores, submission times, saved-answer counts, and auto-submissions. Learner result-release settings do not restrict authorised administrators.</p>{admin&&<div className="admin-user-chip">{admin.email} · {admin.role.replaceAll("_"," ")}</div>}</div><div className="admin-actions"><button className="admin-btn-light" onClick={()=>router.push("/admin/dashboard")}>Dashboard</button><button className="admin-btn-light" onClick={()=>router.push("/admin/organised-assessments")}>Assessment settings</button></div></div></section>
  {error&&<div className="admin-message" role="alert">{error}</div>}{message&&<div className="admin-message" role="status">{message}</div>}
  <section className="admin-section admin-card"><label className="admin-label">Assessment</label><select className="admin-input" value={assessmentId} onChange={(e)=>{const id=e.target.value;setAssessmentId(id);if(id){setWorking(true);void loadResults(id);}else{setAttempts([]);setResultRelease("");}}}><option value="">Choose assessment</option>{assessments.map((a)=><option key={a.id} value={a.id}>{a.title} · {a.assessment_type.replaceAll("_"," ")}</option>)}</select>
   {selected&&<p className="admin-help mt-2">Release policy: {resultRelease||"Loading…"} · {selected.is_published?"Published":"Draft"}</p>}
   <div className="mt-5 flex flex-wrap gap-3"><div className="admin-stat-card"><p className="admin-stat-label">Attempts</p><p className="admin-stat-value">{attempts.length}</p></div><div className="admin-stat-card"><p className="admin-stat-label">Submitted</p><p className="admin-stat-value">{attempts.filter((a)=>a.status==="submitted").length}</p></div><div className="admin-stat-card"><p className="admin-stat-label">Auto-submitted</p><p className="admin-stat-value">{attempts.filter((a)=>a.auto_submitted).length}</p></div></div>
   <div className="mt-6 flex flex-wrap items-center justify-end gap-3"><button type="button" className="admin-btn-light" disabled={!attempts.length} onClick={exportCsv}>📥 Export CSV</button><button className="admin-btn-light text-red-600" disabled={working||!assessmentId||attempts.length===0} onClick={()=>void deleteAllResults()}>{working?"Working…":"Delete all results"}</button><button className="admin-btn-primary" disabled={working||!assessmentId} onClick={()=>{setWorking(true);void loadResults(assessmentId);}}>{working?"Loading…":"Refresh results"}</button></div>
  </section>
  <section className="admin-section admin-card"><h2 className="admin-card-title">Attempt records</h2>{attempts.length===0?<p className="admin-help">No attempts recorded for this assessment yet.</p>:<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="py-2 pr-3">Learner account ID</th><th className="py-2 pr-3">Attempt</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Score</th><th className="py-2 pr-3">Answers saved</th><th className="py-2 pr-3">Started</th><th className="py-2 pr-3">Submitted</th><th className="py-2">Auto</th><th className="py-2">Action</th></tr></thead><tbody>{attempts.map((a)=><tr key={a.attempt_id} className="border-t"><td className="py-3 pr-3 font-mono text-xs">{a.user_id}</td><td className="py-3 pr-3">{a.attempt_number}</td><td className="py-3 pr-3">{a.status}</td><td className="py-3 pr-3">{a.score===null?"—":`${a.score} / ${a.total} (${a.percentage}%)`}</td><td className="py-3 pr-3">{a.answer_count}</td><td className="py-3 pr-3">{new Date(a.started_at).toLocaleString()}</td><td className="py-3 pr-3">{a.submitted_at?new Date(a.submitted_at).toLocaleString():"—"}</td><td className="py-3">{a.auto_submitted?"Yes":"No"}</td><td className="py-3"><button type="button" className="admin-btn-light text-red-600" disabled={working} onClick={()=>void deleteSingleResult(a)}>{deletingAttemptId===a.attempt_id?"Deleting…":"Delete"}</button></td></tr>)}</tbody></table></div>}</section>
 </div></main>;
}
