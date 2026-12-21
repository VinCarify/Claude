// Minimal HubSpot Conversations API client: read one thread, post an internal
// comment, assign a thread. Nothing else, and never a customer-facing message.
//
// Errors are HubSpotError with a short `kind`. The service key never appears in
// an error, and response bodies are not logged.

// Two HubSpot calls per tool run must fit Netlify's 10 s limit for synchronous functions.
export const REQUEST_TIMEOUT_MS = 4000;
const MAX_ERROR_MESSAGE = 300;
const THREAD_ID = /^[0-9]{1,20}$/;
const ACTOR_ID = /^A-[0-9]{1,20}$/;

export class HubSpotError extends Error {
  /**
   * @param {"bad_request"|"auth"|"forbidden"|"not_found"|"rate_limited"|"upstream"|"timeout"|"network"} kind
   * @param {number|null} status HTTP status from HubSpot, null if there was no response
   * @param {string} [detail] HubSpot's own error message, shortened
   */
  constructor(kind, status, detail = "") {
    super(`hubspot_${kind}${status ? `_${status}` : ""}`);
    this.name = "HubSpotError";
    this.kind = kind;
    this.status = status;
    this.detail = detail;
  }
}

function kindForStatus(status) {
  if (status === 401) return "auth";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "upstream";
  return "bad_request";
}

function detailFrom(data) {
  const message = data && typeof data === "object" && typeof data.message === "string" ? data.message : "";
  return message.replace(/\s+/g, " ").trim().slice(0, MAX_ERROR_MESSAGE);
}

/**
 * @param {{apiBase: string, token: string, fetchImpl?: typeof fetch, timeoutMs?: number}} options
 */
export function createHubSpotClient({ apiBase, token, fetchImpl = globalThis.fetch, timeoutMs = REQUEST_TIMEOUT_MS }) {
  async function request(method, path, body) {
    const headers = { authorization: `Bearer ${token}`, accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";

    let res;
    try {
      res = await fetchImpl(`${apiBase}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "error",
      });
    } catch (err) {
      if (err?.name === "TimeoutError" || err?.name === "AbortError") throw new HubSpotError("timeout", null);
      throw new HubSpotError("network", null);
    }

    const text = await res.text().catch(() => "");
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!res.ok) throw new HubSpotError(kindForStatus(res.status), res.status, detailFrom(data));
    return data;
  }

  function assertThreadId(threadId) {
    if (!THREAD_ID.test(String(threadId))) throw new TypeError("invalid_thread_id");
  }

  return {
    /** GET /conversations/v3/conversations/threads/{threadId} */
    async getThread(threadId) {
      assertThreadId(threadId);
      return request("GET", `/conversations/v3/conversations/threads/${threadId}`);
    },

    /** POST .../threads/{threadId}/messages with type COMMENT: internal, never sent to the contact. */
    async postComment(threadId, { text, richText, senderActorId = null }) {
      assertThreadId(threadId);
      const body = { type: "COMMENT", text, richText };
      if (senderActorId) {
        if (!ACTOR_ID.test(senderActorId)) throw new TypeError("invalid_actor_id");
        body.senderActorId = senderActorId;
      }
      return request("POST", `/conversations/v3/conversations/threads/${threadId}/messages`, body);
    },

    /** PUT .../threads/{threadId}/assignee with an agent actor ID ("A-<userId>"). */
    async assignThread(threadId, actorId) {
      assertThreadId(threadId);
      if (!ACTOR_ID.test(actorId)) throw new TypeError("invalid_actor_id");
      return request("PUT", `/conversations/v3/conversations/threads/${threadId}/assignee`, { actorId });
    },
  };
}
