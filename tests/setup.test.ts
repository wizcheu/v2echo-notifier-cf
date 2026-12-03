import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureAuth, pickAccountId } from "../scripts/self-host.mjs";

const cf = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawnSync: cf }));

function cfReturns(data: unknown) {
  cf.mockReturnValueOnce({ status: 0, stdout: JSON.stringify(data), stderr: "" });
}

describe("first-time Cloudflare setup", () => {
  beforeEach(() => {
    cf.mockReset();
    vi.stubEnv("CLOUDFLARE_API_TOKEN", "");
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "");
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    [{ authenticated: false, error: "Not logged in" }, ["auth", "login", "--no-device"]],
    [{ authenticated: true, tokenValid: false }, ["auth", "login", "--no-device", "--force"]],
  ])("defaults to a local browser callback and verifies the resulting session for %o", async (identity, args) => {
    cfReturns(identity);
    cfReturns(null);
    cfReturns({ authenticated: true, tokenValid: true });
    const question = vi.fn().mockResolvedValue("");
    await ensureAuth({ question });
    expect(question).toHaveBeenCalledOnce();
    expect(question).toHaveBeenCalledWith(expect.stringMatching(/： $/));
    expect(cf.mock.calls.map(([, command]) => command)).toEqual([["auth", "whoami"], args, ["auth", "whoami"]]);
  });

  it("prints the device authorization link for a remote terminal", async () => {
    cfReturns({ authenticated: false });
    cfReturns(null);
    cfReturns({ authenticated: true, tokenValid: true });
    await ensureAuth({ question: vi.fn().mockResolvedValue("2") });
    expect(cf.mock.calls.map(([, command]) => command)).toEqual([
      ["auth", "whoami"], ["auth", "login", "--device", "--no-browser"], ["auth", "whoami"],
    ]);
  });

  it("stops when the login command exits zero without a valid session", async () => {
    cfReturns({ authenticated: false });
    cfReturns(null);
    cfReturns({ authenticated: true, tokenValid: false });
    await expect(ensureAuth({ question: vi.fn().mockResolvedValue("") })).rejects.toThrow("未能确认 Cloudflare 授权");
    expect(console.log).not.toHaveBeenCalledWith("Cloudflare CLI 已登录。");
  });

  it("cancels without starting an authorization request", async () => {
    cfReturns({ authenticated: false });
    await expect(ensureAuth({ question: vi.fn().mockResolvedValue("n") })).rejects.toThrow("已取消登录");
    expect(cf.mock.calls.map(([, command]) => command)).toEqual([["auth", "whoami"]]);
  });

  it("uses an authenticated CLI session without opening the browser", async () => {
    cfReturns({ authenticated: true, tokenValid: true });
    const question = vi.fn();
    await ensureAuth({ question });
    expect(question).not.toHaveBeenCalled();
    expect(cf).toHaveBeenCalledTimes(1);
  });

  it("uses configured token and account without prompting", async () => {
    const id = "ab".repeat(16);
    vi.stubEnv("CLOUDFLARE_API_TOKEN", "fixture");
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", id);
    const question = vi.fn();
    await ensureAuth({ question });
    expect(await pickAccountId({ question })).toBe(id);
    expect(question).not.toHaveBeenCalled();
    expect(cf).not.toHaveBeenCalled();
  });

  it("identifies a single account and keeps an invalid selection in the multiple-account menu", async () => {
    const first = { name: "First", id: "ab".repeat(16) };
    const second = { name: "Second", id: "cd".repeat(16) };
    cfReturns([first]);
    const question = vi.fn();
    expect(await pickAccountId({ question })).toBe(first.id);
    expect(question).not.toHaveBeenCalled();

    cfReturns([first, second]);
    question.mockResolvedValueOnce("2abc").mockResolvedValueOnce("2");
    expect(await pickAccountId({ question })).toBe(second.id);
    expect(question.mock.calls[0]).toEqual(question.mock.calls[1]);
  });

  it("explains where to copy a manual Account ID and retries a pasted database UUID", async () => {
    cfReturns([]);
    const accountId = "AB".repeat(16);
    const question = vi.fn()
      .mockResolvedValueOnce("11111111-1111-4111-8111-111111111111")
      .mockResolvedValueOnce(` ${accountId} `);
    expect(await pickAccountId({ question })).toBe(accountId.toLowerCase());
    expect(question).toHaveBeenCalledTimes(2);
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/右上角铃铛旁的人形图标.*复制帐户 ID.*Copy Account ID/));
  });
});
