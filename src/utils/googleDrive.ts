import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const GOOGLE_DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'];

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of GOOGLE_DRIVE_SCOPES) {
  provider.addScope(scope);
}

let isSigningIn = false;
// Keep access token strictly in memory — never persist in localStorage or sessionStorage.
let cachedAccessToken: string | null = null;
let cachedUser: User | null = null;

export interface GoogleDriveBackupFile {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
}

export function initGoogleAuthListener(
  onUpdate: (info: { user: User | null; hasDriveToken: boolean }) => void
) {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      cachedUser = user;
      onUpdate({ user, hasDriveToken: Boolean(cachedAccessToken) });
    } else if (!isSigningIn) {
      cachedUser = null;
      cachedAccessToken = null;
      onUpdate({ user: null, hasDriveToken: false });
    }
  });
}

export function getGoogleDriveSession() {
  return {
    user: cachedUser,
    hasToken: Boolean(cachedAccessToken),
  };
}

export async function signInWithGoogleForDrive(): Promise<{
  user: User;
  accessToken: string;
}> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('دریافت مجوز دسترسی به گوگل درایو انجام نشد.');
    }
    cachedAccessToken = credential.accessToken;
    cachedUser = result.user;
    return { user: result.user, accessToken: credential.accessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogle(): Promise<void> {
  cachedAccessToken = null;
  cachedUser = null;
  await auth.signOut();
}

function clearTokenIfExpired(status: number) {
  if (status === 401) {
    cachedAccessToken = null;
  }
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function ensureGoogleDriveFolder(folderName: string): Promise<string | null> {
  const cleanName = folderName.trim().replace(/[\\/:*?"<>|]/g, '').slice(0, 64);
  if (!cleanName || !cachedAccessToken) return null;

  const q = encodeURIComponent(
    `trashed=false and mimeType='application/vnd.google-apps.folder' and name='${escapeDriveQueryValue(cleanName)}'`
  );
  const listResp = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=1&fields=files(id,name)`,
    { headers: { Authorization: `Bearer ${cachedAccessToken}` } }
  );
  clearTokenIfExpired(listResp.status);
  if (listResp.ok) {
    const existing = (await listResp.json()) as { files?: { id: string }[] };
    if (existing.files && existing.files[0]?.id) {
      return existing.files[0].id;
    }
  } else if (listResp.status === 401) {
    throw new Error('نشست گوگل درایو منقضی شده است. لطفاً مجدداً متصل شوید.');
  }

  const createResp = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cachedAccessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        name: cleanName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );
  clearTokenIfExpired(createResp.status);
  if (!createResp.ok) {
    return null;
  }
  const created = (await createResp.json()) as { id?: string };
  return created.id ?? null;
}

export async function uploadBackupToGoogleDrive(
  filename: string,
  jsonContent: string,
  folderName?: string
): Promise<GoogleDriveBackupFile> {
  if (!cachedAccessToken) {
    throw new Error('ابتدا به حساب گوگل درایو متصل شوید.');
  }

  const folderId = folderName ? await ensureGoogleDriveFolder(folderName) : null;

  const boundary = `mizan_boundary_${Date.now()}`;
  const metadata: {
    name: string;
    mimeType: string;
    description: string;
    parents?: string[];
  } = {
    name: filename,
    mimeType: 'application/json',
    description: 'نسخه پشتیبان نرم‌افزار حسابداری و فروشگاه میزان',
  };
  if (folderId) {
    metadata.parents = [folderId];
  }

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    jsonContent,
    `--${boundary}--`,
  ].join('\r\n');

  const response = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,size,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cachedAccessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  clearTokenIfExpired(response.status);
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('نشست گوگل درایو منقضی شده است. لطفاً مجدداً متصل شوید.');
    }
    throw new Error('ذخیره فایل در گوگل درایو ناموفق بود.');
  }

  return (await response.json()) as GoogleDriveBackupFile;
}

export async function listGoogleDriveBackups(folderName?: string): Promise<GoogleDriveBackupFile[]> {
  if (!cachedAccessToken) return [];
  let folderFilter = '';
  const cleanName = folderName?.trim().replace(/[\\/:*?"<>|]/g, '').slice(0, 64);
  if (cleanName) {
    const fq = encodeURIComponent(
      `trashed=false and mimeType='application/vnd.google-apps.folder' and name='${escapeDriveQueryValue(cleanName)}'`
    );
    const fResp = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${fq}&pageSize=1&fields=files(id)`,
      { headers: { Authorization: `Bearer ${cachedAccessToken}` } }
    );
    if (fResp.ok) {
      const fData = (await fResp.json()) as { files?: { id: string }[] };
      const folderId = fData.files?.[0]?.id;
      if (folderId) {
        folderFilter = ` and '${folderId}' in parents`;
      }
    }
  }
  const q = encodeURIComponent(
    `trashed=false and mimeType='application/json'${folderFilter}`
  );
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&pageSize=20&fields=files(id,name,modifiedTime,size,webViewLink)`;

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${cachedAccessToken}` },
  });

  clearTokenIfExpired(response.status);
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('نشست گوگل درایو منقضی شده است. لطفاً مجدداً متصل شوید.');
    }
    throw new Error('دریافت فهرست فایل‌های پشتیبان گوگل درایو انجام نشد.');
  }

  const data = (await response.json()) as { files?: GoogleDriveBackupFile[] };
  return data.files ?? [];
}

export async function downloadGoogleDriveBackup(fileId: string): Promise<string> {
  if (!cachedAccessToken) {
    throw new Error('ابتدا به حساب گوگل درایو متصل شوید.');
  }
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${cachedAccessToken}` },
    }
  );
  clearTokenIfExpired(response.status);
  if (!response.ok) {
    throw new Error('دریافت فایل پشتیبان از گوگل درایو ناموفق بود.');
  }
  return await response.text();
}

export async function deleteGoogleDriveBackup(fileId: string): Promise<void> {
  if (!cachedAccessToken) {
    throw new Error('ابتدا به حساب گوگل درایو متصل شوید.');
  }
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${cachedAccessToken}` },
    }
  );
  clearTokenIfExpired(response.status);
  if (!response.ok && response.status !== 204) {
    throw new Error('حذف فایل از گوگل درایو ناموفق بود.');
  }
}
