import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  enableNetwork,
  getDocFromServer,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const db = initializeFirestore(
  app,
  {
    // Force long polling to prevent 10s WebChannel streaming timeouts in iframes,
    // proxies, and unstable mobile networks.
    experimentalForceLongPolling: true,
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
  },
  firebaseConfig.firestoreDatabaseId
);

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void enableNetwork(db).catch(() => {});
  });
}

export const auth = getAuth(app);
auth.languageCode = 'ar';

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error) {
      const msg = error.message.toLowerCase();
      // Permission denied confirms the Firestore server responded
      if (msg.includes('missing or insufficient permissions') || msg.includes('permission-denied')) {
        return true;
      }
      if (
        msg.includes('the client is offline') ||
        msg.includes('could not reach') ||
        msg.includes("didn't respond") ||
        msg.includes('deadline-exceeded') ||
        msg.includes('unavailable')
      ) {
        return false;
      }
    }
    return navigator.onLine;
  }
}

export function formatFirestoreErrorMessageAr(
  error: unknown,
  fallback = 'تعذر إتمام العملية مع قاعدة البيانات حالياً.'
): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  let detail = raw;
  let opType = '';

  try {
    const parsed = JSON.parse(raw) as { error?: string; path?: string; operationType?: string };
    if (parsed?.error) {
      detail = parsed.error;
    }
    if (typeof parsed?.operationType === 'string') {
      opType = parsed.operationType.toLowerCase();
    }
  } catch {
    // Plain error string
  }

  const lower = detail.toLowerCase();
  if (
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission-denied') ||
    lower.includes('permission denied')
  ) {
    if (!auth.currentUser) {
      return 'أنت تتصفح حالياً بالجلسة المحلية دون مصادقة سحابية نشطة. لعرض البيانات الحية، سجّل الدخول عبر Google أو برقم الهاتف وكلمة المرور عند توفر الإنترنت.';
    }
    if (opType === 'create' || opType === 'update' || opType === 'delete' || opType === 'write') {
      return 'لا تملك صلاحية كافية لحفظ أو تعديل هذه البيانات حالياً. تأكد من صحة البيانات المدخلة أو حدّث الصفحة وحاول مرة أخرى.';
    }
    return 'لا تملك صلاحية كافية لقراءة هذه البيانات، أو لم يتم نشر تحديثات قواعد Firestore (firestore.rules) في مشروع Firebase بعد.';
  }

  if (
    lower.includes('client is offline') ||
    lower.includes('network') ||
    lower.includes('unavailable') ||
    lower.includes('could not reach') ||
    lower.includes("didn't respond") ||
    lower.includes('deadline-exceeded')
  ) {
    return 'تعذر الاتصال بالخادم حالياً؛ يتم عرض آخر البيانات المحفوظة محلياً.';
  }

  if (detail.trim().startsWith('{')) {
    return fallback;
  }

  return detail || fallback;
}

export interface FirebaseAuthErrorDetails {
  code: string;
  message: string;
  unauthorizedDomain?: string;
  popupBlocked?: boolean;
  providerNotEnabled?: boolean;
}

export function formatFirebaseAuthErrorAr(
  error: unknown,
  context: 'google' | 'phone_password' = 'google'
): FirebaseAuthErrorDetails {
  const errObj = (error ?? {}) as { code?: unknown; message?: unknown };
  const code = typeof errObj.code === 'string' ? errObj.code : '';
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const combined = `${code} ${msg}`.toLowerCase();

  if (combined.includes('unauthorized-domain')) {
    const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
    return {
      code: 'auth/unauthorized-domain',
      unauthorizedDomain: hostname,
      message: `نطاق التشغيل الحالي (${hostname || 'غير معروف'}) غير مضاف في قائمة النطاقات المصرح بها (Authorized domains) داخل مشروع Firebase (${firebaseConfig.projectId}).`,
    };
  }

  if (combined.includes('email-already-in-use')) {
    return {
      code: 'auth/email-already-in-use',
      message:
        'رقم الهاتف هذا مسجّل ومحمى مسبقاً! انتقل إلى تبويب «تسجيل الدخول» وأدخل كلمة المرور الخاصة بك.',
    };
  }

  if (
    combined.includes('invalid-credential') ||
    combined.includes('wrong-password') ||
    combined.includes('user-not-found') ||
    combined.includes('invalid-login-credentials')
  ) {
    return {
      code: 'auth/invalid-credential',
      message:
        'رقم الهاتف غير مسجّل أو كلمة المرور غير صحيحة. تأكد من الرقم والرمز السري أو أنشئ حساباً جديداً.',
    };
  }

  if (combined.includes('weak-password')) {
    return {
      code: 'auth/weak-password',
      message: 'كلمة المرور ضعيفة. اختر كلمة مرور أو رمزاً سرياً لا يقل عن 6 أحرف أو أرقام.',
    };
  }

  if (combined.includes('too-many-requests')) {
    return {
      code: 'auth/too-many-requests',
      message:
        'تم تقييد محاولات الدخول مؤقتاً لحماية الحساب بعد عدة محاولات خاطئة. يرجى الانتظار قليلاً ثم المحاولة.',
    };
  }

  if (combined.includes('user-disabled')) {
    return {
      code: 'auth/user-disabled',
      message: 'تم تعطيل هذا الحساب من قِبل الإدارة.',
    };
  }

  if (combined.includes('popup-closed-by-user')) {
    return {
      code: 'auth/popup-closed-by-user',
      message: 'تم إغلاق نافذة تسجيل الدخول عبر Google قبل إتمام العملية.',
    };
  }

  if (combined.includes('cancelled-popup-request')) {
    return {
      code: 'auth/cancelled-popup-request',
      message: 'تم إلغاء طلب النافذة المنبثقة السابق. يرجى الضغط مرة واحدة والانتظار حتى تكتمل النافذة.',
    };
  }

  if (combined.includes('popup-blocked')) {
    return {
      code: 'auth/popup-blocked',
      popupBlocked: true,
      message:
        'حظر المتصفح أو إطار العرض النافذة المنبثقة لتسجيل الدخول. اسمح بالنوافذ المنبثقة أو افتح التطبيق في تبويب مستقل.',
    };
  }

  if (combined.includes('requires-recent-login')) {
    return {
      code: 'auth/requires-recent-login',
      message:
        'لحماية حسابك، يرجى تأكيد كلمة المرور الحالية أو إعادة تسجيل الدخول حديثاً قبل تحديث كلمة المرور.',
    };
  }

  if (
    combined.includes('operation-not-allowed') ||
    combined.includes('password_login_disabled') ||
    combined.includes('admin-restricted-operation')
  ) {
    if (context === 'phone_password') {
      return {
        code: 'auth/operation-not-allowed',
        providerNotEnabled: true,
        message:
          'مزوّد Email/Password غير مفعّل حالياً في إعدادات Authentication لمشروع Firebase (يرجع الخادم PASSWORD_LOGIN_DISABLED / OPERATION_NOT_ALLOWED). يمكنك الدخول فوراً عبر Google أو تفعيل Email/Password من لوحة تحكم Firebase.',
      };
    }
    return {
      code: 'auth/operation-not-allowed',
      providerNotEnabled: true,
      message:
        'تسجيل الدخول عبر Google غير مفعّل في إعدادات Authentication بمشروع Firebase. فعّل مزوّد Google من Sign-in method.',
    };
  }

  if (combined.includes('network-request-failed')) {
    return {
      code: 'auth/network-request-failed',
      message: 'تعذر الاتصال بخوادم المصادقة. تحقق من اتصال الإنترنت وحاول مجدداً.',
    };
  }

  if (combined.includes('account-exists-with-different-credential')) {
    return {
      code: 'auth/account-exists-with-different-credential',
      message: 'يوجد حساب مسجل مسبقاً بنفس المعرّف بطريقة دخول مختلفة.',
    };
  }

  return {
    code: code || 'auth/unknown',
    message:
      context === 'phone_password'
        ? `تعذر إتمام الدخول برقم الهاتف (${code || 'خطأ غير متوقع'}). يرجى المحاولة مرة أخرى.`
        : `تعذر تسجيل الدخول عبر Google (${code || 'خطأ غير متوقع'}). يرجى المحاولة مرة أخرى.`,
  };
}

export { firebaseConfig };
