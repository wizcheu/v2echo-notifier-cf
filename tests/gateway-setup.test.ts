import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { chooseGateway } from "../scripts/gateway.mjs";
import { buildDeploymentConfig, patchWorkerConfig, preparePrebuilt } from "../scripts/self-host.mjs";
import { assertCleanReleaseWorkerConfig, sanitizeReleaseWorkerConfig } from "../scripts/pack-release.mjs";
import { validateDeployment } from "../deployment-config";
import { proxySettings } from "../worker/proxy-settings";
import { shouldSuggestGateway } from "../src/components/notifier-labels";

const deployment = {
  accountId: "ab".repeat(16),
  databaseId: "11111111-1111-4111-8111-111111111111",
  workerName: "my-notifier",
};
const active = { state: "Paid", rate_plan: { id: "TEAMS_FREE", public_name: "Teams Free Base" } };
const catalog = {
  id: "TEAMS_FREE", currency: "USD",
  components: [{ name: "users", defaultQuantity: 50, tiers: [{ lowerThreshold: 1, upperThreshold: 50, price: 0 }] }],
};
const list = ["accounts", "subscriptions", "get", "--page", "1", "--per-page", "50"];
const plan = ["billing", "rate-plans", "get", "teams_free"];
const create = ["accounts", "subscriptions", "create", "--rate-plan-id", "TEAMS_FREE", "--frequency", "monthly"];

function scenario(answers: string[] | null, responses: unknown[]) {
  const cf = vi.fn((_args: string[]) => {
    if (!responses.length) throw Error("unexpected Cloudflare call");
    return responses.shift();
  });
  const ask = answers && vi.fn(async (_prompt: string) => {
    if (!answers.length) throw Error("unexpected prompt");
    return answers.shift()!;
  });
  const log = vi.fn();
  return { cf, ask, log };
}

describe("Gateway onboarding", () => {
  it.each(["", "n", "NO"])("does not subscribe when the answer is %j", async answer => {
    const io = scenario([answer], [[], catalog]);
    expect(await chooseGateway(deployment, [], io)).toBe(false);
    expect(io.cf.mock.calls.map(c => c[0])).toEqual([list, plan]);
  });
  it("creates only the free plan, after explicit confirmation, and checks the result", async () => {
    const io = scenario(["yes"], [[], catalog, active, [active]]);
    expect(await chooseGateway(deployment, ["--gateway"], io)).toBe(true);
    expect(io.cf.mock.calls.map(c => c[0])).toEqual([list, plan, create, list]);
    expect(io.ask!.mock.invocationCallOrder[0]).toBeLessThan(io.cf.mock.invocationCallOrder[2]);
    const shown = JSON.stringify([io.log.mock.calls, io.ask!.mock.calls]);
    for (const term of [deployment.accountId, "TEAMS_FREE", "0 USD", "支付"]) expect(shown).toContain(term);
  });
  it.each(["TEAMS_FREE", "teams_standard", "TEAMS_ENT"])("reuses the active plan %s without a write", async id => {
    const io = scenario([], [[{ state: "Paid", rate_plan: { id } }]]);
    expect(await chooseGateway(deployment, [], io)).toBe(true);
    expect(io.cf.mock.calls).toEqual([[list]]);
  });
  it("checks all pages before offering a subscription", async () => {
    const io = scenario([], [Array(50).fill({ state: "Paid", rate_plan: { id: "other" } }), [active]]);
    expect(await chooseGateway(deployment, [], io)).toBe(true);
    expect(io.cf.mock.calls[1][0][4]).toBe("2");
  });
  it("remembers skip, allows later enabling, and never cancels a subscription", async () => {
    expect(await chooseGateway({ ...deployment, gateway: false }, [], scenario([], []))).toBe(false);
    expect(await chooseGateway({ ...deployment, gateway: true }, [], scenario([], []))).toBe(true);
    expect(await chooseGateway({ ...deployment, gateway: true }, ["--skip-gateway"], scenario([], []))).toBe(false);
    expect(await chooseGateway({ ...deployment, gateway: false }, ["--gateway"], scenario([], [[active]]))).toBe(true);
    await expect(chooseGateway(deployment, ["--gateway", "--skip-gateway"], scenario([], []))).rejects.toThrow();
  });
  it("never authorizes billing without an interactive terminal", async () => {
    const io = scenario(null, [[]]);
    expect(await chooseGateway(deployment, [], io)).toBeUndefined();
    expect(io.cf.mock.calls).toEqual([[list]]);
    await expect(chooseGateway(deployment, ["--gateway"], scenario(null, [[]]))).rejects.toThrow(/终端/);
  });
  it.each([
    null, {}, { ...catalog, id: "TEAMS_STANDARD" }, { ...catalog, components: [] },
    { ...catalog, components: [...catalog.components, { name: "extra" }] },
    { ...catalog, components: [{ name: "users", defaultQuantity: 50, tiers: [{ lowerThreshold: 1, upperThreshold: 50, price: 1 }] }] },
  ])("rejects unavailable, unfamiliar or nonzero pricing (%j)", async price => {
    const io = scenario(["s"], [[], price]);
    expect(await chooseGateway(deployment, [], io)).toBe(false);
    expect(io.cf.mock.calls.map(c => c[0])).toEqual([list, plan]);
  });
  it("does not confuse missing permissions with an unsubscribed account", async () => {
    const io = scenario(["r"], [null, [active]]);
    expect(await chooseGateway(deployment, [], io)).toBe(true);
    expect(io.cf.mock.calls).toEqual([[list], [list]]);
  });
  it("can offer the free plan after renewing read permissions", async () => {
    const io = { ...scenario(["l", "y"], [null, [], catalog, active, [active]]), login: vi.fn() };
    expect(await chooseGateway(deployment, [], io)).toBe(true);
    expect(io.login).toHaveBeenCalledOnce();
    expect(io.cf.mock.calls.map(c => c[0])).toEqual([list, list, plan, create, list]);
  });
  it("does not subscribe over a pending Zero Trust plan", async () => {
    const io = scenario(["s"], [[{ ...active, state: "Pending" }]]);
    expect(await chooseGateway(deployment, [], io)).toBe(false);
    expect(io.cf.mock.calls).toEqual([[list]]);
  });
  it("never repeats an ambiguous billing write and supports a manual recheck", async () => {
    const io = scenario(["y", "r"], [[], catalog, null, [], [active]]);
    expect(await chooseGateway(deployment, [], io)).toBe(true);
    expect(io.cf.mock.calls.map(c => c[0])).toEqual([list, plan, create, list, list]);
    expect(JSON.stringify(io.log.mock.calls)).toContain("dash.cloudflare.com");
  });
  it("allows skipping after a missing payment method without binding", async () => {
    const io = scenario(["y", "s"], [[], catalog, null, []]);
    expect(await chooseGateway(deployment, [], io)).toBe(false);
    expect(io.cf.mock.calls.map(c => c[0])).toEqual([list, plan, create, list]);
  });
});

describe("Gateway binding", () => {
  it.each([
    "V2EX 网页返回 HTTP 403（响应：HTML）",
    "V2EX API 被 Cloudflare 拒绝访问（错误 1010）",
    "V2EX 网页返回人机验证页",
  ])("suggests Gateway for direct V2EX access restrictions only (%s)", detail => {
    const direct = { enabled: false, gateway_bound: false };
    expect(shouldSuggestGateway(direct, detail)).toBe(true);
    expect(shouldSuggestGateway({ ...direct, enabled: true }, detail)).toBe(false);
    expect(shouldSuggestGateway({ ...direct, gateway_bound: true }, detail)).toBe(false);
    expect(shouldSuggestGateway(null, detail)).toBe(false);
    expect(shouldSuggestGateway(direct, "推送返回 HTTP 403")).toBe(false);
    expect(shouldSuggestGateway(direct, "V2EX API 限流")).toBe(false);
  });
  it("prepares an archive for the current CLI once, including after a cancelled setup", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "notifier-prebuilt-"));
    const output = path.join(dir, ".cloudflare/output");
    const file = "workers/default/worker.config.json";
    try {
      expect(() => preparePrebuilt(dir)).toThrow(/预构建/);
      mkdirSync(path.join(output, "v0/workers/default"), { recursive: true });
      writeFileSync(path.join(output, "v0", file), "{}");
      preparePrebuilt(dir);
      expect(existsSync(path.join(output, "v0"))).toBe(false);
      preparePrebuilt(dir);
      expect(readFileSync(path.join(output, "v1", file), "utf8")).toBe("{}");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("round-trips the local decision and changes only the VPC binding", () => {
    const input = { ...deployment, gateway: true };
    expect(validateDeployment(buildDeploymentConfig(input))).toEqual(input);
    for (const bad of [null, 1, "false"]) {
      expect(() => buildDeploymentConfig({ ...deployment, gateway: bad })).toThrow();
      expect(() => validateDeployment({ ...deployment, gateway: bad })).toThrow();
    }
    const enabled = patchWorkerConfig({ env: {} }, input);
    expect(enabled.env.V2EX_EGRESS).toEqual({ type: "vpc-network", networkId: "cf1:network" });
    expect(enabled.env.V2EX_PAT).toBeUndefined();
    expect(patchWorkerConfig(enabled, { ...input, gateway: false }).env.V2EX_EGRESS).toBeUndefined();
    const clean = sanitizeReleaseWorkerConfig(enabled);
    expect(clean.env.V2EX_EGRESS).toBeUndefined();
    expect(() => assertCleanReleaseWorkerConfig({ ...clean, env: { ...clean.env, V2EX_EGRESS: {} } })).toThrow();
  });
  it("reports the binding independently of a manual proxy, without exposing credentials", async () => {
    const db = { one: async () => ({ enabled: 1, address: "https://example.com", payload: "private" }) };
    for (const available of [false, true]) {
      const env = available ? { V2EX_EGRESS: { fetch: async () => new Response() } } : {};
      const result = await proxySettings(db as never, env as never);
      expect(result).toMatchObject({ enabled: true, gateway_bound: available });
      expect(JSON.stringify(result)).not.toContain("private");
    }
  });
});
