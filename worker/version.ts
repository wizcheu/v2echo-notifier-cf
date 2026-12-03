import type { VersionCheckResult } from "../shared/contracts";
import {
  APP_VERSION,
  compareVersions,
  LATEST_RELEASE_API_URL,
  LATEST_RELEASE_PAGE_URL,
  normalizeVersion,
  RELEASE_REPO,
  RELEASES_PAGE_URL,
} from "../shared/version";
import type { UpstreamFetch } from "./types";

const MAX_RELEASE_BYTES = 65536;

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  let total = 0;
  let text = "";
  const decoder = new TextDecoder();
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("release payload too large");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return text + decoder.decode();
}

function parseTagFromReleaseRedirect(location: string | null): string | null {
  if (!location) return null;
  let parsed: URL;
  try {
    parsed = new URL(location, LATEST_RELEASE_PAGE_URL);
  } catch {
    return null;
  }
  const prefix = `/${RELEASE_REPO}/releases/tag/`;
  if (parsed.origin !== "https://github.com" || !parsed.pathname.startsWith(prefix)) {
    return null;
  }
  let tag: string;
  try {
    tag = decodeURIComponent(parsed.pathname.slice(prefix.length).replace(/\/+$/, ""));
  } catch {
    return null;
  }
  if (!tag || tag.includes("/")) return null;
  return tag;
}

function buildVersionResult(
  currentVersion: string,
  tag: string,
  publishedAt: string | null,
  now: number,
): VersionCheckResult | null {
  const latest = normalizeVersion(tag);
  if (!latest) return null;
  const cmp = compareVersions(currentVersion, latest);
  return {
    current_version: currentVersion,
    latest_version: latest,
    has_update: cmp === -1,
    release_url: `${RELEASES_PAGE_URL}/tag/${encodeURIComponent(tag)}`,
    published_at: publishedAt,
    checked_at: now,
  };
}

async function checkLatestReleaseViaRedirect(
  fetcher: UpstreamFetch,
  currentVersion: string,
  now: number,
): Promise<VersionCheckResult | null> {
  try {
    const response = await fetcher(LATEST_RELEASE_PAGE_URL, {
      method: "HEAD",
      redirect: "manual",
      headers: {
        "User-Agent": `v2echo-notifier-cf/${currentVersion}`,
      },
      signal: AbortSignal.timeout(8000),
    });
    if (response.status < 300 || response.status >= 400) return null;
    const tag = parseTagFromReleaseRedirect(response.headers.get("location"));
    if (!tag) return null;
    return buildVersionResult(currentVersion, tag, null, now);
  } catch {
    return null;
  }
}

/** Read the latest published full release from the notifier's public repository. */
export async function checkLatestRelease(
  fetcher: UpstreamFetch = fetch,
  currentVersion = APP_VERSION,
  now = Date.now(),
): Promise<VersionCheckResult> {
  let response: Response;
  try {
    response = await fetcher(LATEST_RELEASE_API_URL, {
      method: "GET",
      redirect: "manual",
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `v2echo-notifier-cf/${currentVersion}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    const fallback = await checkLatestReleaseViaRedirect(fetcher, currentVersion, now);
    if (fallback) return fallback;
    return {
      current_version: currentVersion,
      latest_version: null,
      has_update: false,
      release_url: RELEASES_PAGE_URL,
      published_at: null,
      checked_at: now,
      note: "无法连接 GitHub 检查更新，请稍后重试或前往 Releases 页面查看。",
    };
  }

  if (response.status === 404) {
    return {
      current_version: currentVersion,
      latest_version: null,
      has_update: false,
      release_url: RELEASES_PAGE_URL,
      published_at: null,
      checked_at: now,
      note: "GitHub 仓库尚未发布正式 Release。",
    };
  }
  if (response.status === 403 || response.status === 429) {
    const fallback = await checkLatestReleaseViaRedirect(fetcher, currentVersion, now);
    if (fallback) return fallback;
    return {
      current_version: currentVersion,
      latest_version: null,
      has_update: false,
      release_url: RELEASES_PAGE_URL,
      published_at: null,
      checked_at: now,
      note: "GitHub API 触发临时限流，请稍后再试。",
    };
  }
  if (!response.ok) {
    return {
      current_version: currentVersion,
      latest_version: null,
      has_update: false,
      release_url: RELEASES_PAGE_URL,
      published_at: null,
      checked_at: now,
      note: `GitHub 返回异常状态（HTTP ${response.status}），请稍后重试。`,
    };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(await readBoundedText(response, MAX_RELEASE_BYTES));
  } catch {
    return {
      current_version: currentVersion,
      latest_version: null,
      has_update: false,
      release_url: RELEASES_PAGE_URL,
      published_at: null,
      checked_at: now,
      note: "版本信息响应格式无效，请前往 GitHub Releases 查看。",
    };
  }

  const data = payload as {
    tag_name?: unknown;
    published_at?: unknown;
  } | null;
  const tag = typeof data?.tag_name === "string" ? data.tag_name.trim() : "";
  const publishedAt =
    typeof data?.published_at === "string" && !Number.isNaN(Date.parse(data.published_at))
      ? data.published_at
      : null;
  const result = buildVersionResult(currentVersion, tag, publishedAt, now);
  if (!result) {
    return {
      current_version: currentVersion,
      latest_version: null,
      has_update: false,
      release_url: RELEASES_PAGE_URL,
      published_at: null,
      checked_at: now,
      note: "未识别到有效的发布版本号。",
    };
  }
  return result;
}
