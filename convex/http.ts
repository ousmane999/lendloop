import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifySignedRequest } from "./lib/hmac";

const http = httpRouter();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
    },
  });
}

async function authenticateN8nRequest(
  request: Request,
): Promise<{ ok: true; rawBody: string } | { ok: false; response: Response }> {
  const secret = process.env.N8N_TO_CONVEX_SECRET;
  if (!secret) {
    return {
      ok: false,
      response: jsonResponse(
        { error: "Server configuration error: N8N_TO_CONVEX_SECRET is not set." },
        500,
      ),
    };
  }

  const url = new URL(request.url);
  const rawBody = request.method === "GET" ? "" : await request.text();

  const verification = await verifySignedRequest({
    secret,
    method: request.method,
    path: url.pathname,
    rawBody,
    timestampHeader: request.headers.get(TIMESTAMP_HEADER),
    signatureHeader: request.headers.get(SIGNATURE_HEADER),
  });

  if (!verification.valid) {
    return {
      ok: false,
      response: jsonResponse(
        { error: `Unauthorized webhook signature: ${verification.reason}` },
        401,
      ),
    };
  }

  return { ok: true, rawBody };
}

/**
 * POST /api/n8n/events/reserve
 * Body: { eventKey: string, type: "notify" | "reminder", loanId?: string }
 */
export const reserveEventHttp = httpAction(async (ctx: ActionCtx, request: Request) => {
  const auth = await authenticateN8nRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  let body: { eventKey?: unknown; type?: unknown; loanId?: unknown };
  try {
    body = JSON.parse(auth.rawBody) as { eventKey?: unknown; type?: unknown; loanId?: unknown };
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  if (
    typeof body.eventKey !== "string" ||
    body.eventKey.trim().length === 0 ||
    (body.type !== "notify" && body.type !== "reminder")
  ) {
    return jsonResponse(
      { error: "Invalid payload: expected non-empty eventKey and type ('notify' | 'reminder')." },
      400,
    );
  }

  const result = await ctx.runMutation(internal.automation.reserveEvent, {
    eventKey: body.eventKey.trim(),
    type: body.type,
    ...(typeof body.loanId === "string" && body.loanId.trim().length > 0
      ? { loanId: body.loanId.trim() }
      : {}),
  });

  return jsonResponse(result, 200);
});

/**
 * POST /api/n8n/events/complete
 * Body: { eventKey: string, outcome: "sent" | "failed", error?: string }
 */
export const completeEventHttp = httpAction(async (ctx: ActionCtx, request: Request) => {
  const auth = await authenticateN8nRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  let body: { eventKey?: unknown; outcome?: unknown; error?: unknown };
  try {
    body = JSON.parse(auth.rawBody) as { eventKey?: unknown; outcome?: unknown; error?: unknown };
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  if (
    typeof body.eventKey !== "string" ||
    body.eventKey.trim().length === 0 ||
    (body.outcome !== "sent" && body.outcome !== "failed")
  ) {
    return jsonResponse(
      { error: "Invalid payload: expected eventKey and outcome ('sent' | 'failed')." },
      400,
    );
  }

  try {
    const result = await ctx.runMutation(internal.automation.completeEvent, {
      eventKey: body.eventKey.trim(),
      outcome: body.outcome,
      ...(typeof body.error === "string" ? { error: body.error } : {}),
    });
    return jsonResponse(result, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to complete event.";
    return jsonResponse({ error: message }, 404);
  }
});

/**
 * GET /api/n8n/loans/overdue
 * Returns minimized overdue loans ready for daily 08:00 UTC reminder processing.
 */
export const listOverdueHttp = httpAction(async (ctx: ActionCtx, request: Request) => {
  const auth = await authenticateN8nRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  const result = await ctx.runQuery(internal.automation.listOverdueForReminder, {});
  return jsonResponse(result, 200);
});

/**
 * POST /api/n8n/errors
 * Body: { workflowName: string, executionId?: string, errorMessage: string, loanId?: string }
 */
export const reportWorkflowErrorHttp = httpAction(async (ctx: ActionCtx, request: Request) => {
  const auth = await authenticateN8nRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  let body: {
    workflowName?: unknown;
    executionId?: unknown;
    errorMessage?: unknown;
    loanId?: unknown;
  };
  try {
    body = JSON.parse(auth.rawBody) as {
      workflowName?: unknown;
      executionId?: unknown;
      errorMessage?: unknown;
      loanId?: unknown;
    };
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  if (typeof body.workflowName !== "string" || typeof body.errorMessage !== "string") {
    return jsonResponse(
      { error: "Invalid payload: expected workflowName and errorMessage strings." },
      400,
    );
  }

  const result = await ctx.runMutation(internal.automation.recordWorkflowError, {
    workflowName: body.workflowName,
    errorMessage: body.errorMessage,
    ...(typeof body.executionId === "string" ? { executionId: body.executionId } : {}),
    ...(typeof body.loanId === "string" ? { loanId: body.loanId } : {}),
  });

  return jsonResponse(result, 200);
});

http.route({
  path: "/api/n8n/events/reserve",
  method: "POST",
  handler: reserveEventHttp,
});

http.route({
  path: "/api/n8n/events/complete",
  method: "POST",
  handler: completeEventHttp,
});

http.route({
  path: "/api/n8n/loans/overdue",
  method: "GET",
  handler: listOverdueHttp,
});

http.route({
  path: "/api/n8n/errors",
  method: "POST",
  handler: reportWorkflowErrorHttp,
});

export default http;
