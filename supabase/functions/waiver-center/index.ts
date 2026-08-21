import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

// The app is served from Vercel, so every call to this function is
// cross-origin. Browsers send Origin on POST, and this function checks it
// server-side below; that check is the real control, so the CORS header can
// match the other functions in this project and stay "*".
const allowedOrigins = new Set([
  "https://bashers-tournament.vercel.app",
  "https://bellingham-bashers-s2.vercel.app",
]);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-admin-pin",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

const normalize = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ");

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const contentLength = Number(req.headers.get("content-length") || 0);
  if (contentLength > 16_384) return json({ error: "Request is too large" }, 413);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) throw new Error("Missing Supabase runtime configuration");
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const body = await req.json().catch(() => ({}));
    const action = normalize(body.action);
    const origin = normalize(req.headers.get("origin"));
    if (origin && !allowedOrigins.has(origin)) return json({ error: "Origin not allowed" }, 403);

    const { data: season, error: seasonError } = await db
      .from("seasons")
      .select("id,name,season_no,event_date")
      .eq("active", true)
      .order("season_no", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (seasonError) throw seasonError;
    if (!season) return json({ error: "No active season is configured" }, 409);

    const { data: waiver, error: waiverError } = await db
      .from("waiver_versions")
      .select("id,season_id,version_key,title,body,published_at")
      .eq("season_id", season.id)
      .eq("published", true)
      .order("published_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (waiverError) throw waiverError;
    if (!waiver) return json({ error: "The Season 3 waiver is not published yet" }, 409);

    const normalizedPin = normalize(req.headers.get("x-admin-pin") || body.pin).toUpperCase();
    const pinHash = normalizedPin.length >= 4 ? await sha256(normalizedPin) : "";
    const { data: operator, error: operatorError } = pinHash
      ? await db.from("admin_codes").select("id,display_name,role,captain_team_id,active").eq("pin_hash", pinHash).eq("active", true).maybeSingle()
      : { data: null, error: null };
    if (operatorError) throw operatorError;

    if (action === "summary") {
      const { data: signatures, error } = await db
        .from("player_waiver_signatures")
        .select("player_id,team_id,signed_at")
        .eq("season_id", season.id)
        .eq("waiver_version_id", waiver.id);
      if (error) throw error;
      const { data: profileRows, error: profileError } = await db
        .from("player_profiles")
        .select("player_id,team_id,updated_at")
        .eq("season_id", season.id);
      if (profileError) throw profileError;
      let contacts: unknown[] = [];
      let managedProfiles: unknown[] = [];
      if (operator?.role === "admin" || operator?.role === "captain") {
        let contactQuery = db
          .from("player_contacts")
          .select("player_id,team_id,phone,email,communication_consent,updated_at")
          .eq("season_id", season.id);
        if (operator.role === "captain") contactQuery = contactQuery.eq("team_id", operator.captain_team_id);
        const { data: contactRows, error: contactError } = await contactQuery;
        if (contactError) throw contactError;
        contacts = contactRows || [];
        let profileQuery = db
          .from("player_profiles")
          .select("player_id,team_id,profile_data,pin_reset_at,updated_at,updated_by_role")
          .eq("season_id", season.id);
        if (operator.role === "captain") profileQuery = profileQuery.eq("team_id", operator.captain_team_id);
        const { data: managedRows, error: managedError } = await profileQuery;
        if (managedError) throw managedError;
        managedProfiles = managedRows || [];
      }
      return json({
        season,
        waiver,
        signatures: signatures || [],
        profiles: profileRows || [],
        managedProfiles,
        contacts,
        contactAccess: operator ? { role: operator.role, teamId: operator.captain_team_id || null } : null,
      });
    }

    if (["get_profile", "save_profile", "reset_profile_pin"].includes(action)) {
      const playerId = normalize(body.playerId);
      if (!playerId) return json({ error: "Choose a rostered player" }, 400);
      const { data: player, error: playerError } = await db
        .from("players")
        .select("id,name,team_id,season_id,active")
        .eq("id", playerId)
        .eq("season_id", season.id)
        .maybeSingle();
      if (playerError) throw playerError;
      if (!player || player.active === false) return json({ error: "This player is not active on the Season 3 roster" }, 404);

      const canManage = operator?.role === "admin" || (operator?.role === "captain" && operator.captain_team_id === player.team_id);
      const { data: profile, error: existingProfileError } = await db
        .from("player_profiles")
        .select("id,profile_data,profile_pin_hash,pin_reset_at,updated_at")
        .eq("season_id", season.id)
        .eq("player_id", player.id)
        .maybeSingle();
      if (existingProfileError) throw existingProfileError;

      if (action === "reset_profile_pin") {
        if (!canManage) return json({ error: "Assigned captain or admin login required" }, 403);
        if (!profile) return json({ error: "This player has not created a Player Card yet" }, 404);
        const { error: resetError } = await db.from("player_profiles").update({
          profile_pin_hash: null,
          pin_reset_at: new Date().toISOString(),
          updated_by: operator.id,
          updated_by_role: operator.role,
        }).eq("id", profile.id);
        if (resetError) throw resetError;
        return json({ ok: true, playerId: player.id, reset: true });
      }

      const profilePin = normalize(body.profilePin);
      const profilePinValid = /^\d{6}$/.test(profilePin);
      const suppliedProfileHash = profilePinValid ? await sha256(`${player.id}|${profilePin}|${key.slice(-24)}`) : "";
      const pinMatches = Boolean(profile?.profile_pin_hash && suppliedProfileHash === profile.profile_pin_hash);
      const forwardedFor = normalize(req.headers.get("x-forwarded-for")).split(",")[0];
      const userAgent = normalize(req.headers.get("user-agent"));
      const profileFingerprint = await sha256(`${forwardedFor}|${userAgent}|profile|${key.slice(-16)}`);
      const profileWindow = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const { count: failedProfileAttempts, error: profileRateError } = await db
        .from("waiver_sign_attempts")
        .select("id", { count: "exact", head: true })
        .eq("fingerprint_sha256", profileFingerprint)
        .eq("success", false)
        .gte("attempted_at", profileWindow);
      if (profileRateError) throw profileRateError;
      if ((failedProfileAttempts || 0) >= 10) return json({ error: "Too many profile PIN attempts. Try again in 15 minutes." }, 429);

      if (action === "get_profile") {
        if (!profile) return json({ error: "This player has not created a Player Card yet" }, 404);
        if (!canManage && !pinMatches) {
          await db.from("waiver_sign_attempts").insert({ fingerprint_sha256: profileFingerprint, success: false });
          return json({ error: profile.profile_pin_hash ? "Incorrect six-digit Player PIN" : "The captain reset this PIN. Confirm your phone and email to create a new PIN." }, 403);
        }
        await db.from("waiver_sign_attempts").insert({ fingerprint_sha256: profileFingerprint, success: true });
        return json({ ok: true, player: { id: player.id, name: player.name, teamId: player.team_id }, profile: profile.profile_data, updatedAt: profile.updated_at, pinReset: !profile.profile_pin_hash });
      }

      const submitted = body.profile && typeof body.profile === "object" ? body.profile : {};
      const allowedPositions = ["setter", "outside", "middle", "opposite", "libero", "flexible"];
      const allowedExperience = ["new", "recreational", "league", "competitive"];
      const allowedStyles = ["defensive", "balanced", "aggressive", "organizer"];
      const allowedStrengths = ["serve", "receive", "set", "attack", "block", "communication"];
      const positions = [...new Set((Array.isArray(submitted.positions) ? submitted.positions : []).map(normalize).filter((value) => allowedPositions.includes(value)))].slice(0, 3);
      const strengths = [...new Set((Array.isArray(submitted.strengths) ? submitted.strengths : []).map(normalize).filter((value) => allowedStrengths.includes(value)))].slice(0, 3);
      const experience = normalize(submitted.experience);
      const playStyle = normalize(submitted.playStyle);
      const selfRating = Number(submitted.selfRating);
      const captainNote = normalize(submitted.captainNote).slice(0, 280);
      const preferredName = normalize(submitted.preferredName || player.name).slice(0, 40);
      const jerseyName = normalize(submitted.jerseyName).toLocaleUpperCase().slice(0, 18);
      if (preferredName.length < 2) return json({ error: "Enter the name you want shown on your Player Card" }, 400);
      if (jerseyName && !/^[\p{L}\p{N} .'-]+$/u.test(jerseyName)) return json({ error: "Jersey name may use letters, numbers, spaces, periods, apostrophes and hyphens" }, 400);
      if (!positions.length) return json({ error: "Choose at least one preferred position" }, 400);
      if (!allowedExperience.includes(experience)) return json({ error: "Choose your volleyball experience" }, 400);
      if (!allowedStyles.includes(playStyle)) return json({ error: "Choose your playing style" }, 400);
      if (!Number.isInteger(selfRating) || selfRating < 1 || selfRating > 5) return json({ error: "Choose a self-rating from 1 to 5" }, 400);
      if (!strengths.length) return json({ error: "Choose at least one strength" }, 400);

      let nextPinHash = profile?.profile_pin_hash || null;
      if (!canManage && profile?.profile_pin_hash && !pinMatches) {
        await db.from("waiver_sign_attempts").insert({ fingerprint_sha256: profileFingerprint, success: false });
        return json({ error: "Incorrect six-digit Player PIN. Ask your captain to reset it if needed." }, 403);
      }
      if (!canManage && !pinMatches) {
        if (!profilePinValid) return json({ error: "Create a six-digit Player PIN" }, 400);
        const phone = normalize(body.phone);
        const email = normalize(body.email).toLocaleLowerCase();
        const phoneDigits = phone.replace(/[^0-9]/g, "");
        const { data: contact, error: contactError } = await db
          .from("player_contacts")
          .select("phone,email")
          .eq("season_id", season.id)
          .eq("player_id", player.id)
          .maybeSingle();
        if (contactError) throw contactError;
        const storedDigits = normalize(contact?.phone).replace(/[^0-9]/g, "");
        if (!contact || storedDigits !== phoneDigits || normalize(contact.email).toLocaleLowerCase() !== email) {
          await db.from("waiver_sign_attempts").insert({ fingerprint_sha256: profileFingerprint, success: false });
          return json({ error: "Phone and email must match the details used for your waiver" }, 403);
        }
        nextPinHash = suppliedProfileHash;
      }

      const profileData = { preferredName, jerseyName, positions, experience, selfRating, playStyle, strengths, captainNote };
      const { data: saved, error: saveError } = await db.from("player_profiles").upsert({
        season_id: season.id,
        team_id: player.team_id,
        player_id: player.id,
        profile_data: profileData,
        profile_pin_hash: nextPinHash,
        pin_reset_at: null,
        updated_by: canManage ? operator.id : null,
        updated_by_role: canManage ? operator.role : "player",
        updated_at: new Date().toISOString(),
      }, { onConflict: "season_id,player_id" }).select("player_id,team_id,profile_data,updated_at").single();
      if (saveError) throw saveError;
      await db.from("waiver_sign_attempts").insert({ fingerprint_sha256: profileFingerprint, success: true });
      return json({ ok: true, profile: saved }, profile ? 200 : 201);
    }

    if (action !== "sign") return json({ error: "Unknown action" }, 400);

    const playerId = normalize(body.playerId);
    const signerName = normalize(body.signerName);
    const typedSignature = normalize(body.typedSignature);
    const participantNameConfirmation = normalize(body.participantNameConfirmation);
    const signerCapacity = normalize(body.signerCapacity);
    const acceptedRules = body.acceptedRules === true;
    const acceptedRisk = body.acceptedRisk === true;
    const electronicSignatureConsent = body.electronicSignatureConsent === true;
    const mediaConsent = body.mediaConsent === true;
    const confirmedIdentity = body.confirmedIdentity === true;
    const communicationConsent = body.communicationConsent === true;
    const phone = normalize(body.phone);
    const email = normalize(body.email).toLocaleLowerCase();
    const phoneDigits = phone.replace(/[^0-9]/g, "");

    if (!playerId) return json({ error: "Choose a rostered player" }, 400);
    if (!['adult_player', 'parent_guardian'].includes(signerCapacity)) return json({ error: "Choose who is signing" }, 400);
    if (signerName.length < 2 || signerName.length > 120) return json({ error: "Enter the signer’s full name" }, 400);
    if (typedSignature.toLocaleLowerCase() !== signerName.toLocaleLowerCase()) return json({ error: "The electronic signature must match the signer name" }, 400);
    if (!acceptedRules || !acceptedRisk || !electronicSignatureConsent) return json({ error: "Accept all required acknowledgments" }, 400);
    if (!confirmedIdentity) return json({ error: "Confirm that you are signing for this rostered player" }, 400);
    if (phoneDigits.length < 7 || phoneDigits.length > 20) return json({ error: "Enter a valid phone number" }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return json({ error: "Enter a valid email address" }, 400);
    if (!communicationConsent) return json({ error: "Consent is required so tournament organizers may contact you" }, 400);

    const { data: player, error: playerError } = await db
      .from("players")
      .select("id,name,team_id,season_id,active")
      .eq("id", playerId)
      .eq("season_id", season.id)
      .maybeSingle();
    if (playerError) throw playerError;
    if (!player || player.active === false) return json({ error: "This player is not active on the Season 3 roster" }, 404);
    if (participantNameConfirmation.toLocaleLowerCase() !== normalize(player.name).toLocaleLowerCase()) {
      return json({ error: `Type the roster name exactly: ${player.name}` }, 400);
    }

    const waiverSnapshot = { title: waiver.title, version_key: waiver.version_key, body: waiver.body };
    const waiverHash = await sha256(JSON.stringify(waiverSnapshot));
    const forwardedFor = normalize(req.headers.get("x-forwarded-for")).split(",")[0];
    const userAgent = normalize(req.headers.get("user-agent"));
    const fingerprint = await sha256(`${forwardedFor}|${userAgent}|${key.slice(-16)}`);

    const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const { count: failedAttempts, error: rateError } = await db
      .from("waiver_sign_attempts")
      .select("id", { count: "exact", head: true })
      .eq("fingerprint_sha256", fingerprint)
      .eq("success", false)
      .gte("attempted_at", fifteenMinutesAgo);
    if (rateError) throw rateError;
    if ((failedAttempts || 0) >= 10) return json({ error: "Too many signing attempts. Try again in 15 minutes." }, 429);

    const canFacilitate = operator?.role === "admin" || (operator?.role === "captain" && operator.captain_team_id === player.team_id);

    const { data: existing, error: existingError } = await db
      .from("player_waiver_signatures")
      .select("player_id,signed_at")
      .eq("player_id", player.id)
      .eq("waiver_version_id", waiver.id)
      .maybeSingle();
    if (existingError) throw existingError;
    if (existing) return json({ ok: true, alreadySigned: true, signature: existing });

    const contactHash = await sha256(`${phoneDigits}|${email}`);

    const { data: signature, error: insertError } = await db
      .from("player_waiver_signatures")
      .insert({
        season_id: season.id,
        team_id: player.team_id,
        player_id: player.id,
        waiver_version_id: waiver.id,
        signer_name: signerName,
        signer_capacity: signerCapacity,
        participant_name_confirmation: participantNameConfirmation,
        typed_signature: typedSignature,
        accepted_rules: acceptedRules,
        accepted_risk: acceptedRisk,
        electronic_signature_consent: electronicSignatureConsent,
        media_consent: mediaConsent,
        waiver_snapshot: waiverSnapshot,
        waiver_content_sha256: waiverHash,
        signer_fingerprint_sha256: fingerprint,
        authorized_by: canFacilitate ? operator.id : null,
        authorized_by_name: canFacilitate ? operator.display_name : signerName,
        authorized_role: canFacilitate ? operator.role : "self",
        self_signed: !canFacilitate,
        contact_consent: communicationConsent,
        contact_sha256: contactHash,
      })
      .select("player_id,team_id,signed_at")
      .single();
    if (insertError) {
      if (insertError.code === "23505") return json({ ok: true, alreadySigned: true });
      throw insertError;
    }
    const { error: contactError } = await db.from("player_contacts").upsert({
      season_id: season.id,
      team_id: player.team_id,
      player_id: player.id,
      phone,
      email,
      communication_consent: communicationConsent,
      contact_source: canFacilitate ? "waiver_facilitated" : "waiver_self",
      updated_at: new Date().toISOString(),
    }, { onConflict: "season_id,player_id" });
    if (contactError) {
      console.error("player-contact", contactError);
      return json({ error: "Waiver was signed, but contact details could not be saved. Ask an admin to assist." }, 500);
    }
    await db.from("waiver_sign_attempts").insert({ fingerprint_sha256: fingerprint, success: true });
    return json({ ok: true, signature }, 201);
  } catch (error) {
    console.error("waiver-center", error);
    return json({ error: error instanceof Error ? error.message : "Server error" }, 500);
  }
});
