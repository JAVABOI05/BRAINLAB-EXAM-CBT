import { supabase } from "../supabase";
import type { SupabaseClient } from "@supabase/supabase-js";
import { calculateLevelFromXp } from "../gamification";
import type {
  LearningQuest,
  StudentDailyFeed,
  GroupAssessmentSchedule,
  CommunityAnnouncement,
} from "./types";

/**
 * List active quests for today with student progress if authenticated.
 */
export async function listDailyQuests(
  userId?: string | null,
  client: SupabaseClient = supabase
): Promise<LearningQuest[]> {
  try {
    const { data: quests, error } = await client
      .from("learning_quests")
      .select("*")
      .eq("is_active", true)
      .order("created_at", { ascending: false });

    if (error || !quests || quests.length === 0) {
      return getFallbackQuests(userId);
    }

    if (!userId) {
      return quests.map((q) => ({
        ...q,
        current_count: 0,
        is_completed: false,
        is_claimed: false,
      })) as LearningQuest[];
    }

    const questIds = quests.map((q) => q.id);
    const { data: progressList } = await client
      .from("user_quest_progress")
      .select("*")
      .in("quest_id", questIds)
      .eq("user_id", userId);

    const progMap = new Map((progressList || []).map((p) => [p.quest_id, p]));

    return quests.map((q) => {
      const prog = progMap.get(q.id);
      return {
        ...q,
        current_count: prog?.current_count || 0,
        is_completed: Boolean(prog?.is_completed),
        is_claimed: Boolean(prog?.is_claimed),
      } as LearningQuest;
    });
  } catch {
    return getFallbackQuests(userId);
  }
}

export interface ClaimQuestRewardResult {
  ok: boolean;
  xp_earned?: number;
  lifetime_xp?: number;
  current_level?: number;
  level_name?: string;
  leveled_up?: boolean;
  error?: string;
  message?: string;
}

/**
 * Claim completed quest reward XP and advance student streak.
 * Enforces genuine completion, concurrency safety, and database-level idempotency.
 */
export async function claimQuestReward(
  questId: string,
  userId: string,
  client: SupabaseClient = supabase
): Promise<ClaimQuestRewardResult> {
  if (!questId || !userId) {
    return { ok: false, error: "invalid_parameters", message: "Quest ID and User ID are required." };
  }

  try {
    // The database RPC is the only permitted award path. Never fall back to
    // independent client-side ledger/profile writes if it is unavailable.
    const { data, error } = await client.rpc(
      "claim_quest_reward",
      { p_quest_id: questId, p_user_id: userId }
    );

    if (error) {
      return {
        ok: false,
        error: "award_service_unavailable",
        message: "The quest reward service is temporarily unavailable. Your XP has not been confirmed; please try again.",
      };
    }

    if (!data || typeof data !== "object") {
      return {
        ok: false,
        error: "invalid_award_response",
        message: "The quest reward could not be confirmed. Please try again.",
      };
    }

    const typed = data as ClaimQuestRewardResult;
    if (!typed.ok) {
      return {
        ok: false,
        error: typed.error || "claim_rejected",
        message: typed.message || "Quest reward could not be claimed.",
      };
    }

    return {
      ok: true,
      xp_earned: typed.xp_earned,
      lifetime_xp: typed.lifetime_xp,
      current_level: typed.current_level,
      level_name: typed.level_name,
      leveled_up: typed.leveled_up,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: "server_error",
      message: err instanceof Error ? err.message : "Unknown error processing claim.",
    };
  }
}

/**
 * Aggregate unified student daily learning feed for the main dashboard.
 */
export async function getStudentDailyFeed(
  userId?: string | null,
  client: SupabaseClient = supabase
): Promise<StudentDailyFeed> {
  let streak_days = 0;
  let total_xp = 0;

  try {
    const quests = await listDailyQuests(userId, client);

    // Fetch user's enrolled group assessments and gamification metrics
    let assessments: GroupAssessmentSchedule[] = [];
    let announcements: CommunityAnnouncement[] = [];

    if (userId) {
      const { data: gProfile } = await client
        .from("user_gamification_profiles")
        .select("current_streak_days, lifetime_xp")
        .eq("user_id", userId)
        .maybeSingle();

      if (gProfile) {
        streak_days = gProfile.current_streak_days ?? 0;
        total_xp = gProfile.lifetime_xp ?? 0;
      }

      const { data: memberships } = await client
        .from("community_group_memberships")
        .select("group_id")
        .eq("user_id", userId)
        .eq("status", "active");

      const groupIds = (memberships || []).map((m) => m.group_id);

      if (groupIds.length > 0) {
        const { data: assessList } = await client
          .from("group_assessment_schedules")
          .select("*")
          .in("group_id", groupIds)
          .eq("is_published", true)
          .order("starts_at", { ascending: false })
          .limit(3);

        if (assessList) assessments = assessList as GroupAssessmentSchedule[];

        const { data: annList } = await client
          .from("community_announcements")
          .select("*")
          .in("group_id", groupIds)
          .order("created_at", { ascending: false })
          .limit(5);

        if (annList) announcements = annList as CommunityAnnouncement[];
      }
    }

    return {
      streak_days,
      total_xp,
      today_assessments: assessments,
      active_quests: quests,
      recent_announcements: announcements,
    };
  } catch {
    return {
      streak_days: 0,
      total_xp: 0,
      today_assessments: [],
      active_quests: getFallbackQuests(userId),
      recent_announcements: [],
    };
  }
}

function getFallbackQuests(userId?: string | null): LearningQuest[] {
  return [
    {
      id: "quest-daily-cbt-01",
      title: "Daily JAMB Speed Sprint",
      description: "Answer 20 questions in any subject on the CBT practice engine.",
      quest_type: "cbt_drill",
      subject: "All Subjects",
      target_count: 20,
      xp_reward: 50,
      is_daily: true,
      is_active: true,
      starts_at: new Date().toISOString(),
      current_count: 0,
      is_completed: false,
      is_claimed: false,
    },
    {
      id: "quest-daily-cohort-02",
      title: "Cohort Test Completion",
      description: "Complete today's timed speed drill assigned by your cohort tutor.",
      quest_type: "group_assessment",
      subject: "Biology & General Science",
      target_count: 1,
      xp_reward: 100,
      is_daily: true,
      is_active: true,
      starts_at: new Date().toISOString(),
      current_count: 0,
      is_completed: false,
      is_claimed: false,
    },
    {
      id: "quest-daily-streak-03",
      title: "Maintain Study Streak",
      description: "Log in and perform at least one learning activity today.",
      quest_type: "streak_maintain",
      subject: null,
      target_count: 1,
      xp_reward: 25,
      is_daily: true,
      is_active: true,
      starts_at: new Date().toISOString(),
      current_count: 0,
      is_completed: false,
      is_claimed: false,
    },
  ];
}
