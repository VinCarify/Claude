// Local stand-in for the three HubSpot endpoints the connector uses. Test only:
// fake threads, no real data. Used by the dev server (--mock-hubspot) and test/sdk-check.mjs.
//
//   GET  /conversations/v3/conversations/threads/{id}
//   POST /conversations/v3/conversations/threads/{id}/messages   (type COMMENT only)
//   PUT  /conversations/v3/conversations/threads/{id}/assignee

import { createServer } from "node:http";

export const MOCK_SERVICE_KEY = "mock-service-key";
export const MOCK_INBOX_ID = "111222333";

export function defaultThreads() {
  return {
    "1001": { id: "1001", inboxId: MOCK_INBOX_ID, status: "OPEN", archived: false },
    "1002": { id: "1002", inboxId: "999", status: "OPEN", archived: false },
    "1003": { id: "1003", inboxId: MOCK_INBOX_ID, status: "CLOSED", archived: true },
  };
}

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(body === undefined ? "" : JSON.stringify(body));
}

/**
 * @returns {Promise<{url: string, requests: object[], threads: object, close: () => Promise<void>}>}
 */
export async function startMockHubSpot({ port = 0, threads = defaultThreads() } = {}) {
  const requests = [];
  let counter = 0;

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    let body = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = null;
    }
    const url = new URL(req.url, "http://mock");
    requests.push({ method: req.method, path: url.pathname, body, authorization: req.headers.authorization });

    if (req.headers.authorization !== `Bearer ${MOCK_SERVICE_KEY}`) {
      return send(res, 401, { status: "error", message: "Authentication credentials not found." });
    }
    const match = /^\/conversations\/v3\/conversations\/threads\/([0-9]+)(\/messages|\/assignee)?$/.exec(url.pathname);
    if (!match) return send(res, 404, { status: "error", message: "Not found" });
    const thread = threads[match[1]];
    if (!thread) return send(res, 404, { status: "error", message: `Thread ${match[1]} not found` });

    if (!match[2] && req.method === "GET") return send(res, 200, thread);
    if (match[2] === "/messages" && req.method === "POST") {
      if (!body || body.type !== "COMMENT") return send(res, 400, { status: "error", message: "Only comments in the mock" });
      counter += 1;
      return send(res, 200, { id: `comment-${counter}`, type: "COMMENT", text: body.text, conversationsThreadId: thread.id });
    }
    if (match[2] === "/assignee" && req.method === "PUT") {
      if (!body || !/^A-[0-9]+$/.test(body.actorId ?? "")) return send(res, 400, { status: "error", message: "Invalid actorId" });
      thread.assignedTo = body.actorId;
      return send(res, 200, thread);
    }
    return send(res, 405, { status: "error", message: "Method not allowed" });
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const { port: actualPort } = server.address();
  return {
    url: `http://127.0.0.1:${actualPort}`,
    requests,
    threads,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
