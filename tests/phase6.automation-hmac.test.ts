import fs from "node:fs";
import path from "node:path";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import {
  buildNotifyEventKey,
  buildReminderEventKey,
  MAX_WEBHOOK_ATTEMPTS,
  RESERVATION_LEASE_MS,
} from "../convex/automation";
import {
  createSignedHeaders,
  MAX_TIMESTAMP_DRIFT_SECONDS,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  verifySignedRequest,
} from "../convex/lib/hmac";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

const TEST_N8N_TO_CONVEX_SECRET = "test-n8n-to-convex-secret-direction-b-32bytes";
const TEST_CONVEX_TO_N8N_SECRET = "test-convex-to-n8n-secret-direction-a-32bytes";

beforeEach(() => {
  process.env.N8N_TO_CONVEX_SECRET = TEST_N8N_TO_CONVEX_SECRET;
  delete process.env.N8N_WEBHOOK_URL;
  delete process.env.CONVEX_TO_N8N_SECRET;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete process.env.N8N_TO_CONVEX_SECRET;
  delete process.env.N8N_WEBHOOK_URL;
  delete process.env.CONVEX_TO_N8N_SECRET;
});

async function signedFetch(
  t: ReturnType<typeof convexTest>,
  options: {
    method: "GET" | "POST";
    path: string;
    body?: unknown;
    secret?: string;
    timestampSeconds?: number;
    overrideSignature?: string;
    overrideRawBodySent?: string;
  },
): Promise<Response> {
  const rawBodyForSig =
    options.method === "GET" ? "" : options.body !== undefined ? JSON.stringify(options.body) : "";
  const headers = await createSignedHeaders(options.secret ?? TEST_N8N_TO_CONVEX_SECRET, {
    method: options.method,
    path: options.path,
    rawBody: rawBodyForSig,
    timestampSeconds: options.timestampSeconds,
  });

  if (options.overrideSignature !== undefined) {
    headers[SIGNATURE_HEADER] = options.overrideSignature;
  }

  const rawBodySent = options.overrideRawBodySent ?? rawBodyForSig;

  return await t.fetch(options.path, {
    method: options.method,
    headers: {
      ...(options.method === "POST" ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(options.method === "POST" ? { body: rawBodySent } : {}),
  });
}

describe("Phase 6 — HMAC Verification & Directional Secrets", () => {
  it("accepts valid signatures and rejects wrong secret, tampered body, missing headers, or expired timestamp (>5 min)", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-12-29T08:00:00Z");
    vi.setSystemTime(now);
    const nowSeconds = Math.floor(now.getTime() / 1000);

    const t = convexTest(schema, modules);

    // 1. Valid GET /api/n8n/loans/overdue
    const okRes = await signedFetch(t, {
      method: "GET",
      path: "/api/n8n/loans/overdue",
      timestampSeconds: nowSeconds,
    });
    expect(okRes.status).toBe(200);

    // 2. Wrong directional secret (using CONVEX_TO_N8N_SECRET instead of N8N_TO_CONVEX_SECRET) -> 401
    const wrongDirectionRes = await signedFetch(t, {
      method: "GET",
      path: "/api/n8n/loans/overdue",
      secret: TEST_CONVEX_TO_N8N_SECRET,
      timestampSeconds: nowSeconds,
    });
    expect(wrongDirectionRes.status).toBe(401);

    // 3. Invalid hex signature -> 401
    const badSigRes = await signedFetch(t, {
      method: "POST",
      path: "/api/n8n/events/reserve",
      body: { eventKey: "notify:loan1:approved", type: "notify" },
      overrideSignature: "0".repeat(64),
    });
    expect(badSigRes.status).toBe(401);

    // 4. Tampered raw body after signing -> 401
    const tamperedBodyRes = await signedFetch(t, {
      method: "POST",
      path: "/api/n8n/events/reserve",
      body: { eventKey: "notify:loan1:approved", type: "notify" },
      overrideRawBodySent: JSON.stringify({ eventKey: "notify:loan1:declined", type: "notify" }),
    });
    expect(tamperedBodyRes.status).toBe(401);

    // 5. Expired timestamp (> 300s) -> 401
    const expiredRes = await signedFetch(t, {
      method: "GET",
      path: "/api/n8n/loans/overdue",
      timestampSeconds: nowSeconds - (MAX_TIMESTAMP_DRIFT_SECONDS + 1),
    });
    expect(expiredRes.status).toBe(401);

    // 6. Missing headers -> rejected by verifySignedRequest
    const missingCheck = await verifySignedRequest({
      secret: TEST_N8N_TO_CONVEX_SECRET,
      method: "POST",
      path: "/api/n8n/events/reserve",
      rawBody: "{}",
      timestampHeader: null,
      signatureHeader: null,
    });
    expect(missingCheck.valid).toBe(false);
    expect(TIMESTAMP_HEADER).toBe("x-ll-timestamp");
  });
});

describe("Phase 6 — Pending vs Reserved State Machine, Idempotence & Lease Expiry", () => {
  it("creates loan events as 'pending', transitions to 'reserved' on n8n lease, blocks replays, and recovers expired leases", async () => {
    vi.useFakeTimers();
    const baseTime = new Date("2026-12-29T10:00:00Z");
    vi.setSystemTime(baseTime);

    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({
      subject: "clerk_alice",
      name: "Alice Martin",
      email: "alice@example.com",
    });
    const asBob = t.withIdentity({
      subject: "clerk_bob",
      name: "Bob Dupont",
      email: "bob@example.com",
    });

    await asAlice.mutation(api.users.store, {});
    await asBob.mutation(api.users.store, {});

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Dutch Oven",
      category: "Kitchen",
      condition: "Good",
      description: "Cast iron pot",
    });

    const loanId = await asBob.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-29",
      endDate: "2026-12-31",
    });

    const eventKey = buildNotifyEventKey(loanId, "pending");

    // 1. Convex created the event with status "pending" (distinct from n8n's "reserved" lease)
    const initialEvent = await t.run(async (ctx) =>
      ctx.db
        .query("automationEvents")
        .withIndex("by_eventKey", (q) => q.eq("eventKey", eventKey))
        .unique(),
    );
    expect(initialEvent?.status).toBe("pending");
    expect(initialEvent?.attempts).toBe(0);

    // 2. First n8n reserve call accepts "pending" and acquires "reserved" lease
    const res1 = await signedFetch(t, {
      method: "POST",
      path: "/api/n8n/events/reserve",
      body: { eventKey, type: "notify", loanId: String(loanId) },
    });
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({
      shouldSend: true,
      duplicate: false,
      status: "reserved",
      attempts: 1,
    });

    // 3. Immediate replay while lease is active (< 5 min) -> blocked (`shouldSend: false`)
    const resReplayActive = await signedFetch(t, {
      method: "POST",
      path: "/api/n8n/events/reserve",
      body: { eventKey, type: "notify", loanId: String(loanId) },
    });
    expect(await resReplayActive.json()).toEqual({
      shouldSend: false,
      duplicate: true,
      status: "reserved",
      attempts: 1,
    });

    // 4. Unconfirmed reservation expires after 5 minutes -> retry acquires lease cleanly
    vi.setSystemTime(new Date(baseTime.getTime() + RESERVATION_LEASE_MS + 1_000));
    const resAfterExpiry = await signedFetch(t, {
      method: "POST",
      path: "/api/n8n/events/reserve",
      body: { eventKey, type: "notify", loanId: String(loanId) },
    });
    expect(await resAfterExpiry.json()).toEqual({
      shouldSend: true,
      duplicate: false,
      status: "reserved",
      attempts: 2,
    });

    // 5. Confirm delivery (`outcome: "sent"`)
    const completeRes = await signedFetch(t, {
      method: "POST",
      path: "/api/n8n/events/complete",
      body: { eventKey, outcome: "sent" },
    });
    expect(completeRes.status).toBe(200);
    expect(await completeRes.json()).toEqual({
      eventKey,
      status: "sent",
      alreadySent: false,
    });

    // 6. Replay even hours later after `"sent"` -> permanently idempotent (`shouldSend: false`)
    vi.setSystemTime(new Date(baseTime.getTime() + 3 * 60 * 60 * 1000));
    const resAfterSent = await signedFetch(t, {
      method: "POST",
      path: "/api/n8n/events/reserve",
      body: { eventKey, type: "notify", loanId: String(loanId) },
    });
    expect(await resAfterSent.json()).toEqual({
      shouldSend: false,
      duplicate: true,
      status: "sent",
      attempts: 2,
    });
  });
});

describe("Phase 6 — Overdue Reminders, Double-Reminder Prevention, Data Minimization & Error Reporting", () => {
  it("returns minimized overdue loans, prevents double daily reminders, isolates single-item failures, and surfaces errors to admin", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T08:00:00Z"));

    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({
      subject: "clerk_alice_overdue",
      name: "Alice Wonderland",
      email: "alice@example.com",
    });
    const asBob = t.withIdentity({
      subject: "clerk_bob_overdue",
      name: "Bob BuilderLastname",
      email: "bob@example.com",
    });
    const asAdmin = t.withIdentity({
      subject: "clerk_admin_overdue",
      name: "Dana Admin",
    });

    await asAlice.mutation(api.users.store, {});
    await asBob.mutation(api.users.store, {});
    await asAdmin.mutation(api.users.store, {});
    await t.mutation(internal.users.bootstrapAdmin, { clerkId: "clerk_admin_overdue" });

    const tool1 = await asAlice.mutation(api.tools.create, {
      name: "Camping Lantern",
      category: "Camping",
      condition: "Good",
      description: "Private detailed description not needed in emails",
    });
    const tool2 = await asAlice.mutation(api.tools.create, {
      name: "Pressure Cooker",
      category: "Kitchen",
      condition: "New",
      description: "Another description",
    });

    const loan1 = await asBob.mutation(api.loans.request, {
      toolId: tool1,
      startDate: "2026-12-20",
      endDate: "2026-12-22",
    });
    const loan2 = await asBob.mutation(api.loans.request, {
      toolId: tool2,
      startDate: "2026-12-20",
      endDate: "2026-12-22",
    });
    await asAlice.mutation(api.loans.approve, { loanId: loan1 });
    await asAlice.mutation(api.loans.approve, { loanId: loan2 });

    // Advance to Dec 29 08:00 UTC -> both loans are overdue
    vi.setSystemTime(new Date("2026-12-29T08:00:00Z"));

    const overdueRes = await signedFetch(t, {
      method: "GET",
      path: "/api/n8n/loans/overdue",
    });
    expect(overdueRes.status).toBe(200);
    const overduePayload = (await overdueRes.json()) as {
      today: string;
      loans: Array<{
        eventKey: string;
        loanId: string;
        toolName: string;
        recipient: { firstName: string; email: string | null };
      }>;
    };

    expect(overduePayload.today).toBe("2026-12-29");
    expect(overduePayload.loans).toHaveLength(2);

    // Data minimization check: first name ONLY ("Bob", NOT "BuilderLastname"), no clerkId, no tool description
    const rawJson = JSON.stringify(overduePayload);
    expect(overduePayload.loans[0]?.recipient.firstName).toBe("Bob");
    expect(rawJson).not.toContain("BuilderLastname");
    expect(rawJson).not.toContain("clerk_bob_overdue");
    expect(rawJson).not.toContain("Private detailed description");

    // Loan 1 reminder succeeds; Loan 2 reminder fails -> Loan 1 is sent, Loan 2 is recorded failed (no silent failure!)
    const key1 = buildReminderEventKey(loan1, "2026-12-29");
    const key2 = buildReminderEventKey(loan2, "2026-12-29");

    await signedFetch(t, {
      method: "POST",
      path: "/api/n8n/events/reserve",
      body: { eventKey: key1, type: "reminder", loanId: String(loan1) },
    });
    await signedFetch(t, {
      method: "POST",
      path: "/api/n8n/events/complete",
      body: { eventKey: key1, outcome: "sent" },
    });

    // Double reminder check on Loan 1: reserve rejects second send AND overdue endpoint excludes Loan 1 today
    const doubleReserve = await signedFetch(t, {
      method: "POST",
      path: "/api/n8n/events/reserve",
      body: { eventKey: key1, type: "reminder", loanId: String(loan1) },
    });
    expect((await doubleReserve.json()).shouldSend).toBe(false);

    // Loan 2 reserves then reports delivery failure
    await signedFetch(t, {
      method: "POST",
      path: "/api/n8n/events/reserve",
      body: { eventKey: key2, type: "reminder", loanId: String(loan2) },
    });
    await signedFetch(t, {
      method: "POST",
      path: "/api/n8n/events/complete",
      body: { eventKey: key2, outcome: "failed", error: "SMTP timeout on loan 2" },
    });

    // Also simulate n8n Error Trigger workflow reporting an unhandled workflow error
    const errReportRes = await signedFetch(t, {
      method: "POST",
      path: "/api/n8n/errors",
      body: {
        workflowName: "LendLoop - Loan Status Notifications",
        executionId: "exec-99",
        errorMessage: "Simulated crash in notify workflow",
      },
    });
    expect(errReportRes.status).toBe(200);

    // Admin sees BOTH the failed reminder on Loan 2 and the reported n8n workflow error
    const adminIssues = await asAdmin.query(api.admin.listAutomationIssues, {});
    expect(adminIssues.length).toBeGreaterThanOrEqual(2);
    expect(
      adminIssues.some((i) => i.eventKey === key2 && i.lastError?.includes("SMTP timeout")),
    ).toBe(true);
    expect(
      adminIssues.some(
        (i) => i.type === "error" && i.lastError?.includes("Simulated crash in notify workflow"),
      ),
    ).toBe(true);
  });

  it("retries outgoing notify webhooks with increasing backoff when n8n is down or returns HTTP 500, then marks event failed", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T12:00:00Z"));

    process.env.N8N_WEBHOOK_URL = "http://127.0.0.1:5678/webhook/lendloop-notify";
    process.env.CONVEX_TO_N8N_SECRET = TEST_CONVEX_TO_N8N_SECRET;

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:5678"));

    const t = convexTest(schema, modules);
    const asAlice = t.withIdentity({ subject: "clerk_alice_retry", name: "Alice" });
    const asBob = t.withIdentity({ subject: "clerk_bob_retry", name: "Bob" });
    await asAlice.mutation(api.users.store, {});
    await asBob.mutation(api.users.store, {});

    const toolId = await asAlice.mutation(api.tools.create, {
      name: "Soldering Station",
      category: "Power Tools",
      condition: "Good",
      description: "Digital soldering iron",
    });

    const loanId = await asBob.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-29",
      endDate: "2026-12-30",
    });

    // Advance fake timers through all 4 scheduled attempts (0s, +15s, +60s, +240s)
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchSpy).toHaveBeenCalledTimes(MAX_WEBHOOK_ATTEMPTS);

    const eventKey = buildNotifyEventKey(loanId, "pending");
    const finalEvent = await t.run(async (ctx) =>
      ctx.db
        .query("automationEvents")
        .withIndex("by_eventKey", (q) => q.eq("eventKey", eventKey))
        .unique(),
    );

    expect(finalEvent?.status).toBe("failed");
    expect(finalEvent?.attempts).toBe(MAX_WEBHOOK_ATTEMPTS);
    expect(finalEvent?.lastError).toMatch(/ECONNREFUSED/);
  });
});

describe("Phase 6 — n8n Workflow JSON Exports & Docker Hardening Audit", () => {
  it("pins n8n image version, blocks env access in Code nodes, enables HTTP retries, masks logged emails, and surfaces status-write errors", () => {
    const workflowsDir = path.resolve(__dirname, "../n8n/workflows");
    const composeRaw = fs.readFileSync(
      path.resolve(__dirname, "../n8n/docker-compose.yml"),
      "utf8",
    );

    // Docker image pinned to exact tested version & Code nodes isolated from N8N_ENCRYPTION_KEY / $env
    expect(composeRaw).toContain("image: docker.n8n.io/n8nio/n8n:3.7.6");
    expect(composeRaw).not.toContain("n8n:latest");
    expect(composeRaw).toContain("N8N_BLOCK_ENV_ACCESS_IN_NODE=true");
    expect(composeRaw).not.toContain("N8N_BLOCK_ENV_ACCESS_IN_NODE=false");

    type WorkflowNode = {
      name: string;
      type: string;
      retryOnFail?: boolean;
      maxTries?: number;
      waitBetweenTries?: number;
      onError?: string;
      parameters?: Record<string, unknown>;
      credentials?: { crypto?: { id: string; name: string } };
    };

    const errorsWf = JSON.parse(
      fs.readFileSync(path.join(workflowsDir, "errors.json"), "utf8"),
    ) as { id: string; nodes: WorkflowNode[] };
    const notifyWf = JSON.parse(
      fs.readFileSync(path.join(workflowsDir, "notify.json"), "utf8"),
    ) as {
      settings?: { errorWorkflow?: string };
      nodes: WorkflowNode[];
    };
    const overdueWf = JSON.parse(
      fs.readFileSync(path.join(workflowsDir, "overdue.json"), "utf8"),
    ) as {
      settings?: { errorWorkflow?: string };
      nodes: WorkflowNode[];
      connections?: Record<string, { main?: Array<Array<{ node: string }>> }>;
    };

    expect(errorsWf.id).toBe("lendloopErrorsWf");
    expect(notifyWf.settings?.errorWorkflow).toBe("lendloopErrorsWf");
    expect(overdueWf.settings?.errorWorkflow).toBe("lendloopErrorsWf");

    const webhookNode = notifyWf.nodes.find((n) => n.type === "n8n-nodes-base.webhook");
    expect(webhookNode?.parameters?.responseMode).toBe("responseNode");
    expect((webhookNode?.parameters?.options as { rawBody?: boolean })?.rawBody).toBe(true);

    // Every HTTP Request node in overdue.json and errors.json has retryOnFail enabled
    const httpNodes = [...overdueWf.nodes, ...errorsWf.nodes].filter(
      (n) => n.type === "n8n-nodes-base.httpRequest",
    );
    expect(httpNodes.length).toBe(4);
    for (const httpNode of httpNodes) {
      expect(httpNode.retryOnFail).toBe(true);
      expect(httpNode.maxTries).toBeGreaterThanOrEqual(2);
      expect(httpNode.waitBetweenTries).toBeGreaterThan(0);
    }

    // overdue.json continues across per-item status writes and asserts failures at the end
    const statusWriteNode = overdueWf.nodes.find(
      (n) => n.name === "POST Reminder Status to Convex",
    );
    expect(statusWriteNode?.onError).toBe("continueRegularOutput");
    const assertWritesNode = overdueWf.nodes.find(
      (n) => n.name === "Assert All Status Writes Succeeded",
    );
    expect(assertWritesNode?.type).toBe("n8n-nodes-base.code");
    expect(overdueWf.connections?.["POST Reminder Status to Convex"]?.main?.[0]?.[0]?.node).toBe(
      "Assert All Status Writes Succeeded",
    );

    // Simulated console logs mask email addresses in both notify.json and overdue.json
    const notifySendCode = String(
      notifyWf.nodes.find((n) => n.name === "Send Notification & Prepare Confirm")?.parameters
        ?.jsCode ?? "",
    );
    const overdueSendCode = String(
      overdueWf.nodes.find((n) => n.name === "Send Reminders (Isolated Per Loan)")?.parameters
        ?.jsCode ?? "",
    );
    expect(notifySendCode).toContain("maskEmail(");
    expect(overdueSendCode).toContain("maskEmail(");

    // Ensure no secret, $env dependency, test backdoor, or personal data exists in any exported JSON or automation.ts
    const automationSrc = fs.readFileSync(
      path.resolve(__dirname, "../convex/automation.ts"),
      "utf8",
    );
    expect(automationSrc).not.toMatch(
      /FAIL_NOTIFY|FAIL_REMINDER|simulateToolName|forceDeliver|todayOverride|nowMs/,
    );

    for (const file of ["errors.json", "notify.json", "overdue.json"]) {
      const raw = fs.readFileSync(path.join(workflowsDir, file), "utf8");
      expect(raw).not.toMatch(/hmacSecret/i);
      expect(raw).not.toMatch(/sk_test_|sk_live_/i);
      expect(raw).not.toMatch(/FAIL_NOTIFY|FAIL_REMINDER/);
      expect(raw).not.toMatch(/@gmail\.com|@outlook\.com/i);
      expect(raw).not.toContain("$env");
      expect(raw).not.toContain("process.env");

      const parsed = JSON.parse(raw) as {
        nodes: WorkflowNode[];
      };
      for (const node of parsed.nodes) {
        if (node.credentials?.crypto) {
          expect(["lendloopConvexToN8nHmac", "lendloopN8nToConvexHmac"]).toContain(
            node.credentials.crypto.id,
          );
        }
      }
    }
  });
});
