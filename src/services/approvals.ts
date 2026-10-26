// Tool approvals: soul parks every acting tool call (run code, change a
// file, drive the mouse, act in the user's Chrome, a user MCP tool that is
// not read-only) until the user answers here. Default deny on soul's side:
// no app polling, a timeout, or a "Deny" all mean the call never runs.
//
// The renderer long-polls GET /approvals/pending?wait=20. That poll is also
// soul's "an app is watching" signal, so it runs for as long as the app is
// open; it costs one idle HTTP request every 20 s.

import { getSoulBaseUrl, refreshSoulToken, soulAuthHeaders } from './soulBase';

export interface PendingApproval {
  id: string;
  tool: string;
  title: string;
  detail: string;
  group: string;
  allow_always: boolean;
  job_id: string | null;
  created_at: number;
  expires_at: number;
}

export type ApprovalDecision = 'allow_once' | 'allow_always' | 'deny';

// Soul requires its per-launch token on every request (X-Unclaw-Token). The
// shared helper in soulBase owns it; decisions only count when they carry the
// renderer's main token.

/** Soul relaunched with a fresh token: refetch it. */
export function resetApprovalToken(): void {
  void refreshSoulToken();
}

async function soulRequest(path: string, init: RequestInit = {}, ms = 30_000): Promise<Response> {
  const headers = new Headers(init.headers);
  for (const [k, v] of Object.entries(await soulAuthHeaders())) headers.set(k, v);
  return fetch(`${getSoulBaseUrl()}${path}`, {
    ...init,
    headers,
    signal: init.signal ?? AbortSignal.timeout(ms),
  });
}

/** One long-poll. Resolves with the open requests (empty after `waitS`
 *  with nothing pending), or null when soul could not be reached. */
export async function pollPendingApprovals(waitS = 20): Promise<PendingApproval[] | null> {
  try {
    const r = await soulRequest(`/approvals/pending?wait=${waitS}`, {}, (waitS + 10) * 1000);
    if (!r.ok) return null;
    const j = (await r.json()) as { pending?: PendingApproval[] };
    return Array.isArray(j.pending) ? j.pending : [];
  } catch {
    return null;
  }
}

export async function decideApproval(id: string, decision: ApprovalDecision): Promise<boolean> {
  try {
    const r = await soulRequest(`/approvals/${encodeURIComponent(id)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision }),
    }, 10_000);
    return r.ok;
  } catch {
    return false;
  }
}
