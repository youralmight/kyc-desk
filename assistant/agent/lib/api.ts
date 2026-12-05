// Clients for the two systems the assistant operates in, with its own credentials.
// The assistant has no state of its own: everything it knows comes from these calls.

// messageId: the customer message that started this run (a document image is read from it).
// mode "propose": a run that drafts a policy section from a resolved hand-off; it must not touch the case or the customer.
export type Binding = { conversationId: number; accountId: number; messageId?: number; mode?: "work" | "propose" };

export type Check = { check: string; code: string; evidence: string };
export type Submission = {
  id: number; doc_type: string | null; surname: string | null; given_names: string | null; dob: string | null;
  doc_number: string | null; expiry: string | null; unreadable: string | null; tampering: string | null;
  read_by: string; received_at: string; checks: Check[];
};
export type Case = {
  id: number;
  state: "awaiting_document" | "checking" | "awaiting_fix" | "ready_for_review" | "approved" | "rejected";
  name_changed_during_case: boolean;
  account: { id: number; name: string; dob: string; status: string };
  submissions: Submission[];
};
export type Conversation = {
  id: number; account_id: number | null; owner: string; handoff_reason: string | null;
  messages: { id: number; kind: "in" | "out" | "note" | "event"; author: string; text: string; has_attachment: boolean; created_at: string }[];
};
export type PolicySection = { code: string; title: string; body: string; system: string; updated_by: string; updated_at: string };
// action "hand off": say is "sentence" or "nothing"; action "decline": say is the fixed reply.
export type HandoffRule = { code: string; when_text: string; why: string; action: "hand off" | "decline"; say: string };
export type Policy = { sections: PolicySection[]; handoffs: HandoffRule[] };

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function call<T>(base: string | undefined, method: string, path: string, body?: unknown, timeoutMs = 30_000): Promise<T> {
  if (!base) throw new Error(`base URL for ${path} is not configured`);
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { authorization: `Bearer ${process.env.ASSISTANT_TOKEN}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) throw new ApiError(res.status, `${method} ${path} → ${res.status} ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : null) as T;
}

const desk = (method: string, path: string, body?: unknown) => call<any>(process.env.DESK_URL, method, path, body);
const kyc = (method: string, path: string, body?: unknown, timeoutMs?: number) =>
  call<any>(process.env.KYC_URL, method, path, body, timeoutMs);

export const getConversation = (id: number): Promise<Conversation> => desk("GET", `/api/conversations/${id}`);
export const sendMessage = (id: number, text: string, cites: string[]): Promise<{ id: number }> =>
  desk("POST", `/api/conversations/${id}/messages`, { text, cites });
export const handOff = (id: number, reason: string, silent = false) => desk("POST", `/api/conversations/${id}/handoff`, { reason, silent });
export const getPolicy = (): Promise<Policy> => desk("GET", "/api/policy");
export const proposeSection = (id: number, p: { code: string; title: string; body: string; why: string }): Promise<{ id: number }> =>
  desk("POST", `/api/conversations/${id}/proposals`, p);
/** One staff-only line in the conversation's timeline for an assistant step. A failure here never stops the run. */
export async function step(conversationId: number, text: string): Promise<void> {
  try {
    await desk("POST", `/api/conversations/${conversationId}/events`, { text });
  } catch (e) {
    console.error(`[step c${conversationId}] could not record "${text}": ${e instanceof Error ? e.message : e}`);
  }
}

/** The open case, else the latest closed one, else null. */
export async function getCase(accountId: number): Promise<Case | null> {
  try {
    return await kyc("GET", `/api/accounts/${accountId}/case`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}
export const isOpen = (c: Case | null): c is Case => !!c && c.state !== "approved" && c.state !== "rejected";

/** The account's open case, opened now if there is none. */
export async function openCase(accountId: number): Promise<Case> {
  const current = await getCase(accountId);
  return isOpen(current) ? current : kyc("POST", `/api/accounts/${accountId}/cases`);
}
export const requestDocument = (caseId: number): Promise<Case> => kyc("POST", `/api/cases/${caseId}/request-document`);
// The vision read of a 3 MB phone photo takes 8–14 s; allow for retries inside kyc.
export const readDocument = (caseId: number, messageId: number): Promise<Case> =>
  kyc("POST", `/api/cases/${caseId}/read-document`, { message_id: messageId }, 90_000);
export const runChecks = (caseId: number): Promise<Case> => kyc("POST", `/api/cases/${caseId}/run-checks`);
export const requestFix = (caseId: number): Promise<Case> => kyc("POST", `/api/cases/${caseId}/request-fix`);
