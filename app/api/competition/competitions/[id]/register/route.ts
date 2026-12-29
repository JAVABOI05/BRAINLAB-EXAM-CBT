import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { getSupabaseServerClient, getUserFromRequest } from "@/app/lib/supabaseServer";
import { BachsPaymentProvider } from "@/app/lib/payments/bachsProvider";
import { isCurrentUserAdmin } from "@/app/lib/subscriptionEntitlements";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const { id: competitionId } = await params;
    const body = await req.json().catch(() => ({}));
    const user = await getUserFromRequest(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized. Please sign in to register." }, { status: 401 });
    }

    const supabase = getSupabaseServerClient();

    // 1. Fetch competition details
    const { data: comp, error: compErr } = await supabase
      .from("competitions")
      .select("*")
      .eq("id", competitionId)
      .single();

    if (compErr || !comp) {
      return NextResponse.json({ error: "Competition not found" }, { status: 404 });
    }

    if (comp.status !== "published" && comp.status !== "scheduled" && comp.status !== "active") {
      return NextResponse.json({ error: `Registration is not open for this event (status: ${comp.status}).` }, { status: 400 });
    }

    const now = new Date();
    const { data: registrationControls, error: registrationControlsError } = await supabase
      .from("competition_emergency_controls")
      .select("target_id, is_paused, maintenance_mode")
      .eq("scope", "registration")
      .in("target_id", ["all", competitionId]);
    if (registrationControlsError) throw registrationControlsError;
    if (registrationControls?.some((control) => control.is_paused || control.maintenance_mode)) {
      return NextResponse.json({ error: "Arena registration is temporarily paused by Super Admin." }, { status: 423 });
    }
    if (comp.registration_opens_at && now < new Date(comp.registration_opens_at)) {
      return NextResponse.json({ error: "Registration has not opened yet." }, { status: 400 });
    }
    if (comp.registration_closes_at && now > new Date(comp.registration_closes_at)) {
      return NextResponse.json({ error: "Registration is closed." }, { status: 400 });
    }

    // 3. Resolve configured access mode and the canonical fee in kobo.
    const isAdmin = await isCurrentUserAdmin(user.id);
    const accessMode = comp.access_mode || "free";
    const entryFeeKobo = accessMode === "paid"
      ? Math.max(0, Math.round(Number(comp.entry_fee_kobo) || 0))
      : 0;

    let validatedAccessCode: { id: string; used_count: number; max_uses: number | null } | null = null;
    if (accessMode === "code" && !isAdmin) {
      const accessCodeText = typeof body.accessCode === "string" ? body.accessCode.trim().toUpperCase() : "";
      if (!accessCodeText) {
        return NextResponse.json({ error: "An event access code is required." }, { status: 403 });
      }
      const codeHash = createHash("sha256").update(accessCodeText).digest("hex");
      const { data: accessCode, error: codeError } = await supabase
        .from("competition_access_codes")
        .select("id, used_count, max_uses, expires_at")
        .eq("competition_id", competitionId)
        .is("round_id", null)
        .eq("code_hash", codeHash)
        .eq("is_active", true)
        .maybeSingle();
      if (codeError) throw codeError;
      if (!accessCode || (accessCode.expires_at && new Date(accessCode.expires_at) <= now) ||
          (accessCode.max_uses !== null && accessCode.used_count >= accessCode.max_uses)) {
        return NextResponse.json({ error: "The access code is invalid, expired or exhausted." }, { status: 403 });
      }
      validatedAccessCode = accessCode;
    }

    if (!["free", "code", "request", "paid"].includes(accessMode)) {
      return NextResponse.json({ error: "This competition has an unsupported access configuration." }, { status: 409 });
    }
    if (accessMode === "paid" && entryFeeKobo < 1 && !isAdmin) {
      return NextResponse.json({ error: "This paid competition has no valid BACHS entry fee configured. Contact the organiser." }, { status: 409 });
    }

    // Get user profile for display name
    const { data: profile } = await supabase
      .from("competition_public_profiles")
      .select("display_name")
      .eq("user_id", user.id)
      .maybeSingle();

    const displayName = profile?.display_name || `BrainLab Player ${user.id.slice(0, 4).toUpperCase()}`;

    // If paid and not admin -> Initialize BACHS payment
    if (entryFeeKobo > 0 && !isAdmin) {
      const payerEmail = user.email?.trim();
      if (!payerEmail) {
        return NextResponse.json({ error: "A verified email address is required for BACHS entry payment." }, { status: 400 });
      }
      const bachs = new BachsPaymentProvider();
      const reference = `COMP_${competitionId.slice(0, 8)}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const callbackUrl = `${process.env.NEXT_PUBLIC_SITE_URL || "https://www.brainlabacademy.com.ng"}/challenge-arena?registered=${competitionId}`;

      // Persist the pending transaction before creating the external checkout.
      // The payment table requires customer_email; the previous flow omitted it
      // and ignored the failed insert, leaving successful checkouts untrackable.
      const { error: transactionError } = await supabase.from("payment_transactions").insert({
        user_id: user.id,
        customer_email: payerEmail,
        reference,
        provider: "bachs",
        amount_kobo: entryFeeKobo,
        currency: "NGN",
        status: "pending",
        metadata: {
          competition_id: competitionId,
          payment_type: "tournament_entry_fee",
          display_name: displayName,
        },
      });
      if (transactionError) throw transactionError;

      const paymentResult = await bachs.initializePayment({
        reference,
        amountKobo: entryFeeKobo,
        email: payerEmail,
        callbackUrl,
        planId: `competition_${competitionId}`,
        userId: user.id,
        metadata: {
          competition_id: competitionId,
          user_id: user.id,
          display_name: displayName,
          payment_type: "tournament_entry_fee",
        },
      });

      if (!paymentResult.ok) {
        const { error: failedUpdateError } = await supabase
          .from("payment_transactions")
          .update({
            status: "failed",
            metadata: { competition_id: competitionId, payment_type: "tournament_entry_fee", checkout_error: paymentResult.error },
            updated_at: new Date().toISOString(),
          })
          .eq("reference", reference)
          .eq("status", "pending");
        if (failedUpdateError) throw failedUpdateError;
        return NextResponse.json({ error: paymentResult.error || "Failed to initialize tournament payment via BACHS." }, { status: 502 });
      }

      if (paymentResult.sessionId) {
        const { error: providerReferenceError } = await supabase
          .from("payment_transactions")
          .update({ provider_reference: paymentResult.sessionId, updated_at: new Date().toISOString() })
          .eq("reference", reference)
          .eq("status", "pending");
        if (providerReferenceError) {
          // The transaction is still recoverable by the unique merchant reference
          // sent in the checkout metadata and webhook payload.
          console.error("[Competition Arena] Could not persist Bachs checkout ID:", providerReferenceError);
        }
      }

      return NextResponse.json({
        ok: true,
        requiresPayment: true,
        checkoutUrl: paymentResult.authorizationUrl,
        reference,
      });
    }

    // Free, code and request-based registration is one database transaction.
    // Competition capacity and code usage are locked and checked inside the RPC.
    const { data: registrationResult, error: registrationError } = await supabase.rpc(
      "register_competition_participant_atomic",
      {
        p_competition_id: competitionId,
        p_user_id: user.id,
        p_display_name: displayName,
        p_access_code_id: validatedAccessCode?.id || null,
        p_is_admin: isAdmin,
      }
    );

    if (registrationError) {
      const message = registrationError.message || "Unable to register for competition.";
      if (/already registered|participant limit|capacity/i.test(message)) {
        return NextResponse.json({ error: message }, { status: 409 });
      }
      if (/access code/i.test(message)) {
        return NextResponse.json({ error: message }, { status: 403 });
      }
      if (/temporarily paused/i.test(message)) {
        return NextResponse.json({ error: message }, { status: 423 });
      }
      if (/not accepting registrations|not opened|registration is closed|unsupported competition access/i.test(message)) {
        return NextResponse.json({ error: message }, { status: 400 });
      }
      throw registrationError;
    }

    const participant = registrationResult?.participant;
    if (!participant) throw new Error("Registration did not return a participant record.");
    const requiresApproval = registrationResult.requires_approval === true;

    return NextResponse.json({
      ok: true,
      requiresPayment: false,
      participant,
      message: requiresApproval
        ? "Your registration request has been submitted for organiser approval."
        : "Successfully registered for competition!",
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error registering for competition";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
