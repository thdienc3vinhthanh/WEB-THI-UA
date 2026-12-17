import { getApps, deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
const rawDatabaseId = (
  firebaseConfig as { firestoreDatabaseId?: string }
).firestoreDatabaseId?.trim();
const resolvedDatabaseId =
  rawDatabaseId && rawDatabaseId !== '(default)' ? rawDatabaseId : undefined;

function createFirestoreInstance() {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      resolvedDatabaseId
    );
  } catch {
    return resolvedDatabaseId ? getFirestore(app, resolvedDatabaseId) : getFirestore(app);
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);

export function isQuotaExceededError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  return (
    code.includes('resource-exhausted') ||
    msg.includes('resource-exhausted') ||
    msg.includes('quota limit exceeded') ||
    msg.includes('quota exceeded')
  );
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Không thể kết nối máy chủ Firebase. Vui lòng kiểm tra cấu hình mạng.');
    }
    return false;
  }
}

export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider);
}

export async function signInWithCredentials(email: string, password: string) {
  return signInWithEmailAndPassword(auth, email.trim(), password);
}

export async function signOutUser() {
  return signOut(auth);
}

/**
 * Creates a Firebase Auth Email/Password user via an isolated secondary Firebase App
 * so the currently logged-in Admin session is never interrupted or signed out.
 */
export async function createAuthUserViaSecondaryApp(params: {
  email: string;
  password: string;
  displayName: string;
}): Promise<{ uid: string; email: string; verificationSent: boolean }> {
  const secondaryName = 'AdminAccountProvisioner';
  const existingApp = getApps().find((a) => a.name === secondaryName);
  const secondaryApp = existingApp || initializeApp(firebaseConfig, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const cred = await createUserWithEmailAndPassword(
      secondaryAuth,
      params.email.trim().toLowerCase(),
      params.password
    );
    if (params.displayName.trim()) {
      await updateProfile(cred.user, {
        displayName: params.displayName.trim().slice(0, 120),
      });
    }
    let verificationSent = false;
    try {
      await sendEmailVerification(cred.user);
      verificationSent = true;
    } catch (verifyErr) {
      console.warn('Không thể gửi email xác minh tự động:', verifyErr);
    }
    const uid = cred.user.uid;
    const email = (cred.user.email || params.email).trim().toLowerCase();
    await signOut(secondaryAuth);
    return { uid, email, verificationSent };
  } finally {
    try {
      await signOut(secondaryAuth);
    } catch {
      // ignore cleanup error
    }
    if (!existingApp) {
      try {
        await deleteApp(secondaryApp);
      } catch {
        // ignore cleanup error
      }
    }
  }
}

export async function resendCurrentUserVerification(): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('Không tìm thấy tài khoản đang đăng nhập.');
  }
  await sendEmailVerification(auth.currentUser);
}

export async function reloadCurrentUserSession(): Promise<boolean> {
  if (!auth.currentUser) return false;
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true);
  return Boolean(auth.currentUser.emailVerified);
}

