export interface GithubUpdateCheckResult {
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
  errorKind?: 'validation' | 'not_found' | 'rate_limit' | 'auth' | 'network' | 'timeout' | 'server';
}

export interface AppliedUpdateResult {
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
}

const REPO_REGEX = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const BRANCH_REGEX = /^[A-Za-z0-9_./-]{1,80}$/;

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

function buildGithubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Mizan-Accounting-Updater',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const token = process.env['GITHUB_TOKEN'] || process.env['GH_TOKEN'];
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

export const DEFAULT_GITHUB_UPDATE_REPO = 'mehdidarvishpour-tech/mizan';
export const DEFAULT_GITHUB_UPDATE_BRANCH = 'main';

export async function checkGithubUpdate(params: {
  repo?: string;
  branch?: string;
  currentVersion?: string;
  lastInstalledTag?: string;
}): Promise<GithubUpdateCheckResult> {
  const checkedAt = new Date().toISOString();
  const explicitRepo =
    params.repo !== undefined ? String(params.repo).trim() : undefined;
  let repo = String(
    explicitRepo !== undefined && explicitRepo !== ''
      ? explicitRepo
      : process.env['GITHUB_UPDATE_REPO'] || DEFAULT_GITHUB_UPDATE_REPO
  )
    .trim()
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
    .replace(/^git@github\.com:/i, '')
    .replace(/\.git(?:\/.*)?$/i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
  let branch =
    String(
      params.branch || process.env['GITHUB_UPDATE_BRANCH'] || DEFAULT_GITHUB_UPDATE_BRANCH
    ).trim() || DEFAULT_GITHUB_UPDATE_BRANCH;
  const treeMatch = repo.match(/^([^/]+\/[^/]+)\/tree\/(.+)$/i);
  if (treeMatch) {
    repo = treeMatch[1];
    if (!params.branch?.trim()) {
      branch = treeMatch[2].replace(/\/+$/, '') || 'main';
    }
  } else {
    const parts = repo.split('/').filter(Boolean);
    if (parts.length > 2) {
      repo = `${parts[0]}/${parts[1]}`;
    }
  }
  const currentVersion = String(params.currentVersion || '1.0.0').trim() || '1.0.0';
  const lastInstalled = String(params.lastInstalledTag || currentVersion).trim();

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

  const headers = buildGithubHeaders();

  try {
    // 1. Try latest GitHub Release first
    const relResp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers,
      signal: AbortSignal.timeout(9000),
    });

    if (relResp.ok) {
      const rel = (await relResp.json()) as {
        tag_name?: string;
        name?: string;
        body?: string;
        published_at?: string;
        html_url?: string;
      };
      const latestTag = String(rel.tag_name || '').trim();
      const cmp = compareSemverLoose(latestTag, lastInstalled);
      const hasUpdate =
        Boolean(latestTag) &&
        (cmp !== null
          ? cmp > 0
          : normalizeVersionToken(latestTag) !== normalizeVersionToken(lastInstalled));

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
        errorKind: 'rate_limit',
        error: 'محدودیت نرخ درخواست گیت‌هاب فعال شده است. چند دقیقه دیگر یا با تنظیم GITHUB_TOKEN روی سرور دوباره تلاش کنید.',
      };
    }

    if (relResp.status === 401) {
      return {
        ok: false,
        configured: true,
        repo,
        branch,
        hasUpdate: false,
        currentVersion,
        changelog: [],
        checkedAt,
        errorKind: 'auth',
        error: 'توکن دسترسی گیت‌هاب نامعتبر است (GITHUB_TOKEN).',
      };
    }

    // 2. Fallback: Check latest commits on the configured branch (when no Release exists)
    const commitsResp = await fetch(
      `https://api.github.com/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=8`,
      {
        headers,
        signal: AbortSignal.timeout(9000),
      }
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
        errorKind: 'not_found',
        error: 'مخزن یا شاخه گیت‌هاب یافت نشد. نام owner/repo یا عمومی بودن مخزن را بررسی کنید.',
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
      };
    }

    const shortSha = latest.sha.slice(0, 7);
    const latestToken = `${branch}-${shortSha}`;
    const hasUpdate =
      normalizeVersionToken(lastInstalled) !== normalizeVersionToken(latestToken) &&
      normalizeVersionToken(lastInstalled) !== normalizeVersionToken(shortSha);

    const changelog: string[] = [];
    for (const c of commits) {
      const sha7 = c.sha?.slice(0, 7) || '';
      if (
        normalizeVersionToken(lastInstalled) === normalizeVersionToken(`${branch}-${sha7}`) ||
        normalizeVersionToken(lastInstalled) === normalizeVersionToken(sha7)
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
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      repo,
      branch,
      hasUpdate: false,
      currentVersion,
      changelog: [],
      checkedAt,
      errorKind: err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'network',
      error:
        err instanceof Error && err.name === 'TimeoutError'
          ? 'مهلت ارتباط با سرور گیت‌هاب به پایان رسید. اتصال اینترنت را بررسی کنید.'
          : 'امکان بررسی آپدیت از گیت‌هاب وجود ندارد؛ اتصال اینترنت را بررسی کنید.',
    };
  }
}

export function confirmAndRecordUpdate(payload: {
  backupConfirmed?: boolean;
  backupFilename?: string;
  backupChecksum?: string;
  backupSizeBytes?: number;
  preUpdateTotalRecords?: number;
  version?: string;
  releaseName?: string;
  changelog?: string[];
  htmlUrl?: string;
}): AppliedUpdateResult {
  if (!payload.backupConfirmed || !payload.backupFilename?.trim()) {
    return {
      ok: false,
      error: 'برای ایمنی اطلاعات، ابتدا باید نسخه پشتیبان کامل تهیه و تأیید شود.',
    };
  }
  const checksum = String(payload.backupChecksum || '').trim();
  const sizeBytes = Number(payload.backupSizeBytes || 0);
  if (!checksum || checksum.length < 8 || !Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return {
      ok: false,
      error:
        'سلامت نسخه پشتیبان (کد کنترلی Checksum و حجم فایل) تأیید نشده است؛ به‌روزرسانی متوقف شد.',
    };
  }
  const version = String(payload.version || '').trim();
  if (!version) {
    return {
      ok: false,
      error: 'شناسه نسخه جدید نامعتبر است.',
    };
  }
  const safeChangelog = Array.isArray(payload.changelog)
    ? payload.changelog.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 30)
    : [];
  const totalRecords =
    typeof payload.preUpdateTotalRecords === 'number' &&
    Number.isFinite(payload.preUpdateTotalRecords) &&
    payload.preUpdateTotalRecords >= 0
      ? Math.round(payload.preUpdateTotalRecords)
      : undefined;
  return {
    ok: true,
    version,
    releaseName: String(payload.releaseName || version).trim(),
    backupFilename: payload.backupFilename.trim(),
    backupChecksum: checksum,
    backupSizeBytes: Math.round(sizeBytes),
    preUpdateTotalRecords: totalRecords,
    appliedAt: new Date().toISOString(),
    changelog: safeChangelog,
    htmlUrl: typeof payload.htmlUrl === 'string' && payload.htmlUrl.startsWith('https://github.com/')
      ? payload.htmlUrl
      : undefined,
  };
}
