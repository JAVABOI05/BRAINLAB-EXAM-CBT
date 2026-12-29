import { supabase } from "./supabase";

/**
 * Authenticated same-origin requests for Competition Arena APIs.
 * Browser Supabase sessions are stored client-side, so fetch does not attach
 * the access token automatically. Arena route handlers resolve users from the
 * Authorization Bearer token.
 */
export async function arenaApiFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  const headers = new Headers(init.headers);
  if (session?.access_token) {
    headers.set("Authorization", `Bearer ${session.access_token}`);
  }
  return fetch(input, { ...init, headers });
}
