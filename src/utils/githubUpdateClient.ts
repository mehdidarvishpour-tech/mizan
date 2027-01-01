export interface UpdateStatusResponse {
  ok: boolean;
  configured: boolean;
  repo?: string;
  branch?: string;
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion?: string;
  releaseName?: string;
  sourceType?: 'release' | 'commit';
  publishedAt?: string;
  htmlUrl?: string;
  changelog: string[];
  checkedAt: string;
  error?: string;
  fetchMode?: 'server' | 'direct_github';
  errorKind?: 'validation' | 'not_found' | 'rate_limit' | 'auth' | 'network' | 'timeout' | 'server';
}

export interface ApplyUpdatePayload {
  backupConfirmed: boolean;
  backupFilename: string;
  backupChecksum: string;
  backupSizeBytes: number;
  preUpdateTotalRecords?: number;
  version: string;
  releaseName?: string;
  changelog?: string[];
  htmlUrl?: string;
}

export interface ApplyUpdateResponse {
  ok: boolean;
  version?: string;
  releaseName?: string;
  backupFilename?: string;
  backupChecksum?: string;
  backupSizeBytes?: number;
  preUpdateTotalRecords?: number;
  appliedAt?: string;
  changelog?: string[];
  htmlUrl?: string;
  error?: string;
  mode?: 'server' | 'local';
}

const REPO_REGEX = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const BRANCH_REGEX = /^[A-Za-z0-9_./-]{1,80}$/;
const DEFAULT_TIMEOUT_MS = 10000;

export function normalizeGithubRepoInput(
  rawRepo: string,
  rawBranch?: string
): { repo: string; branch: string } {
  let cleaned = String(rawRepo || '')
    .trim()
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
    .replace(/^git@github\.com:/i, '')
    .replace(/\.git(?:\/.*)?$/i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');

  let branch = String(rawBranch || '').trim() || 'main';

  // Support pasted full GitHub URLs like owner/repo/tree/main or owner/repo/releases
  const treeMatch = cleaned.match(/^([^/]+\/[^/]+)\/tree\/(.+)$/i);
  if (treeMatch) {
    cleaned = treeMatch[1];
    if (!rawBranch?.trim()) {
      branch = treeMatch[2].replace(/\/+$/, '') || 'main';
    }
  } else {
    const parts = cleaned.split('/').filter(Boolean);
    if (parts.length > 2) {
      cleaned = `${parts[0]}/${parts[1]}`;
    }
  }

  return { repo: cleaned, branch };
}

function normalizeVersionToken(raw?: string): string {
  return String(raw || '')
    .trim()
    .replace(/^v/i, '')
    .toLowerCase();
}

function parseChangelogLines(body: string | undefined | null): string[] {
  if (!body) return [];
  return String(body)
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[-*•]\s*/, '').replace(/^#+\s*/, '').trim())
    .filter((line) => line.length > 0)
    .slice(0, 25);
}

function compareSemverLoose(a: string, b: string): number | null {
  const pa = normalizeVersionToken(a).split('.');
  const pb = normalizeVersionToken(b).split('.');
  if (pa.length < 2 || pb.length < 2) return null;
  const na = pa.map((x) => Number(x.replace(/[^0-9].*$/, '')));
  const nb = pb.map((x) => Number(x.replace(/[^0-9].*$/, '')));
  if (na.some((n) => !Number.isFinite(n)) || nb.some((n) => !Number.isFinite(n))) return null;
  const len = Math.max(na.length, nb.length);
  for (let i = 0; i < len; i += 1) {
    const da = na[i] ?? 0;
    const db = nb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function parseJsonIfJsonContent(resp: Response): Promise<unknown | null> {
  const ct = (resp.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('application/json') && !ct.includes('+json')) {
    return null;
  }
  try {
    return await resp.json();
  } catch {
    return null;
  }
}

async function checkGithubDirectFromBrowser(params: {
  repo: string;
  branch: string;
  currentVersion: string;
  lastInstalledTag: string;
}): Promise<UpdateStatusResponse> {
  const checkedAt = new Date().toISOString();
  const { repo, branch, currentVersion, lastInstalledTag } = params;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };

  try {
    const relResp = await fetchWithTimeout(
      `https://api.github.com/repos/${repo}/releases/latest`,
      { headers, credentials: 'omit' }
    );

    if (relResp.ok) {
      const rel = (await relResp.json()) as {
        tag_name?: string;
        name?: string;
        body?: string;
        published_at?: string;
        html_url?: string;
      };
      const latestTag = String(rel.tag_name || '').trim();
      const cmp = compareSemverLoose(latestTag, lastInstalledTag);
      const hasUpdate =
        Boolean(latestTag) &&
        (cmp !== null
          ? cmp > 0
          : normalizeVersionToken(latestTag) !== normalizeVersionToken(lastInstalledTag));

      const notes = parseChangelogLines(rel.body);
      return {
        ok: true,
        configured: true,
        repo,
        branch,
        hasUpdate,
        currentVersion,
        latestVersion: latestTag,
        releaseName: rel.name || latestTag,
        sourceType: 'release',
        publishedAt: rel.published_at,
        htmlUrl: rel.html_url,
        changelog:
          notes.length > 0
            ? notes
            : [`انتشار نسخه جدید ${latestTag} بدون یادداشت تغییرات تکمیلی.`],
        checkedAt,
        fetchMode: 'direct_github',
      };
    }

    if (relResp.status === 403 || relResp.status === 429) {
      return {
        ok: false,
        configured: true,
        repo,
        branch,
        hasUpdate: false,
        currentVersion,
        changelog: [],
        checkedAt,
        fetchMode: 'direct_github',
        errorKind: 'rate_limit',
        error:
          'محدودیت نرخ درخواست عمومی گیت‌هاب فعال شده است. چند دقیقه دیگر یا با اجرای سرور برنامه و تنظیم GITHUB_TOKEN دوباره تلاش کنید.',
      };
    }

    // Fallback to branch commits when no Release is published yet
    const commitsResp = await fetchWithTimeout(
      `https://api.github.com/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=8`,
      { headers, credentials: 'omit' }
    );

    if (commitsResp.status === 404) {
      return {
        ok: false,
        configured: true,
        repo,
        branch,
        hasUpdate: false,
        currentVersion,
        changelog: [],
        checkedAt,
        fetchMode: 'direct_github',
        errorKind: 'not_found',
        error:
          'مخزن یا شاخه گیت‌هاب یافت نشد. نام مخزن (owner/repo)، نام شاخه یا عمومی بودن مخزن را بررسی کنید (برای مخزن‌های خصوصی، سرور برنامه همراه با GITHUB_TOKEN لازم است).',
      };
    }

    if (commitsResp.status === 403 || commitsResp.status === 429) {
      return {
        ok: false,
        configured: true,
        repo,
        branch,
        hasUpdate: false,
        currentVersion,
        changelog: [],
        checkedAt,
        fetchMode: 'direct_github',
        errorKind: 'rate_limit',
        error:
          'محدودیت نرخ درخواست گیت‌هاب فعال شده است. چند دقیقه دیگر دوباره تلاش کنید.',
      };
    }

    if (!commitsResp.ok) {
      return {
        ok: false,
        configured: true,
        repo,
        branch,
        hasUpdate: false,
        currentVersion,
        changelog: [],
        checkedAt,
        fetchMode: 'direct_github',
        errorKind: 'server',
        error: `پاسخ غیرمنتظره از گیت‌هاب (کد ${commitsResp.status}).`,
      };
    }

    const commits = (await commitsResp.json()) as Array<{
      sha?: string;
      html_url?: string;
      commit?: {
        message?: string;
        author?: { date?: string };
      };
    }>;

    const latest = commits[0];
    if (!latest?.sha) {
      return {
        ok: true,
        configured: true,
        repo,
        branch,
        hasUpdate: false,
        currentVersion,
        changelog: [],
        checkedAt,
        fetchMode: 'direct_github',
      };
    }

    const shortSha = latest.sha.slice(0, 7);
    const latestToken = `${branch}-${shortSha}`;
    const hasUpdate =
      normalizeVersionToken(lastInstalledTag) !== normalizeVersionToken(latestToken) &&
      normalizeVersionToken(lastInstalledTag) !== normalizeVersionToken(shortSha);

    const changelog: string[] = [];
    for (const c of commits) {
      const sha7 = c.sha?.slice(0, 7) || '';
      if (
        normalizeVersionToken(lastInstalledTag) === normalizeVersionToken(`${branch}-${sha7}`) ||
        normalizeVersionToken(lastInstalledTag) === normalizeVersionToken(sha7)
      ) {
        break;
      }
      const firstLine = String(c.commit?.message || '').split(/\r?\n/)[0].trim();
      if (firstLine) {
        changelog.push(`${firstLine}${sha7 ? ` (${sha7})` : ''}`);
      }
    }

    return {
      ok: true,
      configured: true,
      repo,
      branch,
      hasUpdate,
      currentVersion,
      latestVersion: latestToken,
      releaseName: `به‌روزرسانی جدید روی شاخه ${branch} (${shortSha})`,
      sourceType: 'commit',
      publishedAt: latest.commit?.author?.date,
      htmlUrl: latest.html_url,
      changelog:
        changelog.length > 0
          ? changelog
          : [String(latest.commit?.message || 'تغییرات جدید ثبت‌شده در گیت‌هاب').split(/\r?\n/)[0]],
      checkedAt,
      fetchMode: 'direct_github',
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      configured: true,
      repo,
      branch,
      hasUpdate: false,
      currentVersion,
      changelog: [],
      checkedAt,
      fetchMode: 'direct_github',
      errorKind: isAbort ? 'timeout' : 'network',
      error: isAbort
        ? 'مهلت ارتباط با گیت‌هاب به پایان رسید. اتصال اینترنت یا فیلترشکن را بررسی کنید.'
        : 'امکان اتصال مستقیم به گیت‌هاب وجود ندارد؛ اتصال اینترنت یا محدودیت شبکه مرورگر را بررسی کنید.',
    };
  }
}

export async function checkGithubUpdateSmart(params: {
  repo: string;
  branch?: string;
  currentVersion: string;
  lastInstalledTag: string;
}): Promise<UpdateStatusResponse> {
  const checkedAt = new Date().toISOString();
  const { repo, branch } = normalizeGithubRepoInput(params.repo, params.branch);
  const currentVersion = String(params.currentVersion || '1.0.0').trim() || '1.0.0';
  const lastInstalledTag = String(params.lastInstalledTag || currentVersion).trim() || currentVersion;

  if (!repo) {
    return {
      ok: true,
      configured: false,
      hasUpdate: false,
      currentVersion,
      changelog: [],
      checkedAt,
    };
  }

  if (!REPO_REGEX.test(repo)) {
    return {
      ok: false,
      configured: true,
      repo,
      branch,
      hasUpdate: false,
      currentVersion,
      changelog: [],
      checkedAt,
      errorKind: 'validation',
      error: 'فرمت نام مخزن گیت‌هاب نامعتبر است. فرمت صحیح: owner/repo',
    };
  }

  if (!BRANCH_REGEX.test(branch) || branch.includes('..')) {
    return {
      ok: false,
      configured: true,
      repo,
      branch,
      hasUpdate: false,
      currentVersion,
      changelog: [],
      checkedAt,
      errorKind: 'validation',
      error: 'نام شاخه (branch) گیت‌هاب نامعتبر است.',
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      configured: true,
      repo,
      branch,
      hasUpdate: false,
      currentVersion,
      changelog: [],
      checkedAt,
      errorKind: 'network',
      error: 'دستگاه آفلاین است. پس از اتصال به اینترنت دوباره بررسی کنید.',
    };
  }

  // 1. Primary: Try the app's own Express backend (supports private repos via GITHUB_TOKEN)
  try {
    const qs = new URLSearchParams({
      repo,
      branch,
      currentVersion,
      lastInstalledTag,
    });
    const resp = await fetchWithTimeout(`/api/updates/status?${qs.toString()}`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    const parsed = (await parseJsonIfJsonContent(resp)) as UpdateStatusResponse | null;
    if (parsed && typeof parsed.ok === 'boolean') {
      // If server succeeded, or returned an authoritative client/auth error, use it directly
      if (parsed.ok) {
        return { ...parsed, repo, branch, fetchMode: 'server' };
      }
      if (
        parsed.errorKind === 'validation' ||
        parsed.errorKind === 'auth' ||
        parsed.errorKind === 'rate_limit' ||
        parsed.errorKind === 'not_found'
      ) {
        return { ...parsed, repo, branch, fetchMode: 'server' };
      }
    }
    // Non-JSON (e.g., GitHub Pages / static SPA HTML fallback / proxy 502) or server network error:
    // fall through to direct browser GitHub API check below.
  } catch {
    // Backend unavailable (static hosting or unreachable) — fall back to direct GitHub API
  }

  // 2. Fallback: Direct public GitHub REST API from the browser (CORS-enabled)
  return checkGithubDirectFromBrowser({
    repo,
    branch,
    currentVersion,
    lastInstalledTag,
  });
}

export async function applyUpdateSmart(
  payload: ApplyUpdatePayload
): Promise<ApplyUpdateResponse> {
  if (!payload.backupConfirmed || !payload.backupFilename?.trim()) {
    return {
      ok: false,
      error: 'برای ایمنی اطلاعات، ابتدا باید نسخه پشتیبان کامل تهیه و تأیید شود.',
    };
  }
  const backupChecksum = String(payload.backupChecksum || '').trim();
  const backupSizeBytes = Number(payload.backupSizeBytes || 0);
  if (!backupChecksum || backupChecksum.length < 8 || !Number.isFinite(backupSizeBytes) || backupSizeBytes <= 0) {
    return {
      ok: false,
      error:
        'سلامت نسخه پشتیبان (Checksum و حجم فایل) تأیید نشده است. تا زمان تهیه پشتیبان معتبر امکان به‌روزرسانی وجود ندارد.',
    };
  }
  const version = String(payload.version || '').trim();
  if (!version) {
    return {
      ok: false,
      error: 'شناسه نسخه جدید نامعتبر است.',
    };
  }

  // 1. Try server-side apply confirmation when backend is available
  try {
    const resp = await fetchWithTimeout('/api/updates/apply', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    const parsed = (await parseJsonIfJsonContent(resp)) as ApplyUpdateResponse | null;
    if (parsed && typeof parsed.ok === 'boolean') {
      if (resp.ok && parsed.ok) {
        return { ...parsed, mode: 'server' };
      }
      // If the server explicitly rejected the payload (e.g. missing backup), surface that error
      if (resp.status === 400 || resp.status === 403) {
        return parsed;
      }
    }
    // Non-JSON response (static hosting / 404 / 405 HTML fallback) -> continue locally
  } catch {
    // Backend unreachable (e.g. GitHub Pages / static deploy) -> continue locally
  }

  // 2. Fallback for static deployments without Express backend (backup already downloaded & verified)
  return {
    ok: true,
    version,
    releaseName: String(payload.releaseName || version).trim(),
    backupFilename: payload.backupFilename.trim(),
    backupChecksum,
    backupSizeBytes: Math.round(backupSizeBytes),
    preUpdateTotalRecords: payload.preUpdateTotalRecords,
    appliedAt: new Date().toISOString(),
    changelog: Array.isArray(payload.changelog)
      ? payload.changelog.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 30)
      : [],
    htmlUrl:
      typeof payload.htmlUrl === 'string' && payload.htmlUrl.startsWith('https://github.com/')
        ? payload.htmlUrl
        : undefined,
    mode: 'local',
  };
}

export const DEFAULT_GITHUB_UPDATE_REPO = 'mehdidarvishpour-tech/mizan';
export const DEFAULT_GITHUB_UPDATE_BRANCH = 'main';
export const UPDATE_RESULT_EVENT = 'mizan:github-update-result';
export const OPEN_UPDATE_MODAL_EVENT = 'mizan:open-update-modal';
export const PENDING_UPDATE_KEY = 'mizan_pending_github_update';

export function emitUpdateCheckResult(result: UpdateStatusResponse): void {
  try {
    window.dispatchEvent(new CustomEvent<UpdateStatusResponse>(UPDATE_RESULT_EVENT, { detail: result }));
  } catch {
    // ignore in non-DOM environments
  }
}

export function triggerOpenUpdateModal(result?: UpdateStatusResponse): void {
  try {
    if (result) {
      sessionStorage.setItem(PENDING_UPDATE_KEY, JSON.stringify(result));
      emitUpdateCheckResult(result);
    }
    window.dispatchEvent(new CustomEvent<UpdateStatusResponse | undefined>(OPEN_UPDATE_MODAL_EVENT, { detail: result }));
  } catch {
    // ignore in non-DOM environments
  }
}

