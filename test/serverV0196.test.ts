/**
 * memory-cloud v0.196.0: what reaches this SDK.
 *
 * - `issued_by_other` on member key listings and the mint answer (#3116):
 *   workspaceClient.test.ts.
 * - A plan storage limit of 0 means no file storage: an upload is refused
 *   with `QUOTA-001`, `quota_type` `storage_bytes` and `limit: 0` (#3112):
 *   filesClient.test.ts.
 * - The upgrade hint (#3111): `required_plan` is the first plan above the
 *   workspace's that holds the request with the add-ons it keeps (it can
 *   name a lower plan than before) and `null` on the top plan and when no
 *   plan holds the request. The SDK passes it through as sent and derives
 *   no plan of its own (below).
 *
 * The member credential regenerate routes, the connector key rotation and
 * the admin plan API are not wrapped by this SDK.
 */

import { describe, expect, it } from "vitest";

import { cliErrorMessage } from "../src/cli/output.js";
import { KaguraQuotaError } from "../src/errors.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000001";

function capRefusal(requiredPlan: string | null | undefined): Record<string, unknown> {
  // `undefined`: the keys are left out, as an MCP envelope drops None values.
  const plan: Record<string, unknown> =
    requiredPlan === undefined
      ? {}
      : {
          required_plan: requiredPlan,
          required_plan_display: requiredPlan === null ? null : "Pro",
        };
  return {
    status: "error",
    error: "quota_exceeded",
    message: "Memory limit reached.",
    gate: "quota",
    quota_type: "memories",
    current: 1200,
    limit: 1200,
    ...plan,
    current_plan: "free",
  };
}

describe("required_plan of a quota refusal (v0.196.0)", () => {
  for (const [label, plan] of [
    ["absent (MCP drops None values)", undefined],
    ["null (as REST details may keep it)", null],
  ] as const) {
    it(`${label}: no plan holds the request, and no plan is derived`, async () => {
      const server = new FakeServer();
      server.toolResults.remember = capRefusal(plan);
      const err = await makeClient(server)
        .remember({ contextId: CTX, summary: "s", content: "c" })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(KaguraQuotaError);
      const quota = err as KaguraQuotaError;
      expect(quota.gate).toBe("quota");
      expect(quota.requiredPlan).toBeNull();
      expect(quota.requiredPlanDisplay).toBeNull();
      expect(cliErrorMessage(quota)).not.toContain("Required plan");
    });
  }

  it("the plan the server names is kept as sent", async () => {
    const server = new FakeServer();
    server.toolResults.remember = capRefusal("pro");
    const quota = (await makeClient(server)
      .remember({ contextId: CTX, summary: "s", content: "c" })
      .catch((e: unknown) => e)) as KaguraQuotaError;
    expect(quota.requiredPlan).toBe("pro");
    expect(cliErrorMessage(quota)).toContain("  Required plan: Pro (pro)");
  });
});
