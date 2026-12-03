import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { LATEST_RELEASE_API_URL, LATEST_RELEASE_PAGE_URL, RELEASES_PAGE_URL } from "../shared/version";

const adminToken = "synthetic-health-admin-".repeat(4);
const installedVersion = "1.0.0";
let empty: Miniflare;
let configured: Miniflare;
let outbound = 0;
let githubStatus = 200;
let githubWebStatus = 429;
let githubWebTag = "v1.2.0";

beforeAll(async () => {
  const result = await build({
    entryPoints: ["worker/index.ts"],
    external: ["cloudflare:sockets"],
    bundle: true,
    write: false,
    format: "esm",
    target: "es2022",
    define: { __APP_VERSION__: JSON.stringify(installedVersion) },
  });
  const options = {
    modules: true,
    script: result.outputFiles[0].text,
    compatibilityDate: "2026-10-19",
    outboundService: () => {
      outbound++;
      return new Response("unexpected upstream", { status: 500 });
    },
  };
  empty = new Miniflare(convertV4MiniflareOptions(options));
  configured = new Miniflare(
    convertV4MiniflareOptions({
      ...options,
      bindings: { ADMIN_TOKEN: adminToken },
      d1Databases: ["DB"],
      outboundService: (request) => {
        outbound++;
        if (request.url === LATEST_RELEASE_API_URL) {
          return Response.json({ tag_name: "v1.1.0" }, { status: githubStatus });
        }
        if (request.url === LATEST_RELEASE_PAGE_URL) {
          if (githubWebStatus >= 300 && githubWebStatus < 400) {
            return new Response(null, {
              status: githubWebStatus,
              headers: { Location: `${RELEASES_PAGE_URL}/tag/${githubWebTag}` },
            });
          }
          return new Response(null, { status: githubWebStatus });
        }
        return new Response(null, { status: 404 });
      },
    }),
  );
  const db = await configured.getD1Database("DB");
  await db.exec((await readFile("migrations/0001_initial.sql", "utf8")).replace(/\n/g, " "));
}, 60_000);

afterAll(async () => {
  await Promise.all([empty?.dispose(), configured?.dispose()]);
});

beforeEach(() => {
  outbound = 0;
  githubStatus = 200;
  githubWebStatus = 429;
  githubWebTag = "v1.2.0";
});

describe("release check response caching", () => {
  const path = "http://local/api/version/check";
  const headers = { Authorization: `Bearer ${adminToken}` };

  it("allows only the authenticated browser to cache a result for its installed version", async () => {
    const response = await configured.dispatchFetch(`${path}?version=${installedVersion}`, { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      current_version: installedVersion,
      latest_version: "1.1.0",
      has_update: true,
      release_url: `${RELEASES_PAGE_URL}/tag/v1.1.0`,
    });
    expect(response.headers.get("Cache-Control")).toBe("private, max-age=3600");
    const vary = response.headers.get("Vary")?.toLowerCase().split(/,\s*/);
    expect(vary).toEqual(expect.arrayContaining(["cookie", "authorization"]));
    expect(outbound).toBe(1);
  });

  it("does not cache unauthenticated responses or contact GitHub for them", async () => {
    const response = await configured.dispatchFetch(`${path}?version=${installedVersion}`);
    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(outbound).toBe(0);
  });

  it("does not cache GitHub failures", async () => {
    githubStatus = 429;
    githubWebStatus = 429;
    const response = await configured.dispatchFetch(`${path}?version=${installedVersion}`, { headers });
    expect(await response.json()).toMatchObject({ latest_version: null });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(outbound).toBe(2);
  });

  it("caches a successful redirect fallback when the GitHub REST API is rate limited", async () => {
    githubStatus = 403;
    githubWebStatus = 302;
    githubWebTag = "v1.2.0";
    const response = await configured.dispatchFetch(`${path}?version=${installedVersion}`, { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      current_version: installedVersion,
      latest_version: "1.2.0",
      has_update: true,
      release_url: `${RELEASES_PAGE_URL}/tag/v1.2.0`,
    });
    expect(response.headers.get("Cache-Control")).toBe("private, max-age=3600");
    expect(outbound).toBe(2);
  });

  it.each(["?version=0.9.0", ""])("does not cache a result for an outdated or missing version (%s)", async (query) => {
    const response = await configured.dispatchFetch(path + query, { headers });
    expect(await response.json()).toMatchObject({ current_version: installedVersion, latest_version: "1.1.0" });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("anonymous app health route", () => {
  it("responds without credentials, secrets, database bindings or external requests", async () => {
    const response = await empty.dispatchFetch("http://local/api/app/v1/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("Content-Type")).toContain("application/json");
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(outbound).toBe(0);
  });

  it.each(["HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])(
    "rejects %s without entering authentication or database handling",
    async (method) => {
      const response = await empty.dispatchFetch("http://local/api/app/v1/health", { method });
      expect(response.status).toBe(405);
      expect(response.headers.get("Allow")).toBe("GET");
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      if (method !== "HEAD")
        expect(await response.json()).toEqual({ error: "请求方法无效" });
      expect(outbound).toBe(0);
    },
  );

  it.each(["/api/app/v1/health/", "/api/app/v1/health-extra", "/api/health"])(
    "does not exempt the neighboring path %s from configuration requirements",
    async (path) => {
      const response = await empty.dispatchFetch(`http://local${path}`);
      expect(response.status).toBe(503);
      expect(outbound).toBe(0);
    },
  );

  it.each(["/api/state", "/api/proxy-settings", "/api/notifier/records", "/api/version/check"])(
    "keeps authentication required for %s",
    async (path) => {
      const response = await configured.dispatchFetch(`http://local${path}`);
      expect(response.status).toBe(401);
      expect(outbound).toBe(0);
    },
  );
});
