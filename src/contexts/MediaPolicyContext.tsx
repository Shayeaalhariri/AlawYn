import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import type {
  EffectiveMediaPolicy,
  MediaPolicySettings,
  MediaUserOverride,
  UserProfile,
} from '../types';
import {
  DEFAULT_EFFECTIVE_MEDIA_POLICY,
  DEFAULT_MEDIA_POLICY,
  GLOBAL_MEDIA_POLICY_DOC_ID,
  normalizeMediaPolicyDoc,
  normalizeMediaUserOverrideDoc,
  resolveEffectiveMediaPolicyClient,
} from '../services/mediaPolicyService';

interface MediaPolicyContextValue {
  policy: EffectiveMediaPolicy;
  globalPolicy: MediaPolicySettings;
  userOverride: MediaUserOverride | null;
  loading: boolean;
}

const MediaPolicyContext = createContext<MediaPolicyContextValue>({
  policy: DEFAULT_EFFECTIVE_MEDIA_POLICY,
  globalPolicy: DEFAULT_MEDIA_POLICY,
  userOverride: null,
  loading: false,
});

export const MediaPolicyProvider: React.FC<{
  user: UserProfile | null;
  isAuthenticated?: boolean;
  children: React.ReactNode;
}> = ({ user, isAuthenticated, children }) => {
  const [globalPolicy, setGlobalPolicy] = useState<MediaPolicySettings>(DEFAULT_MEDIA_POLICY);
  const [userOverride, setUserOverride] = useState<MediaUserOverride | null>(null);
  const [globalReady, setGlobalReady] = useState(false);
  const [overrideReady, setOverrideReady] = useState(false);

  const uid = user?.uid || '';
  const hasCloudAuth = Boolean(isAuthenticated ?? auth.currentUser) && Boolean(auth.currentUser);

  useEffect(() => {
    if (!uid || !hasCloudAuth) {
      setGlobalPolicy(DEFAULT_MEDIA_POLICY);
      setUserOverride(null);
      setGlobalReady(true);
      setOverrideReady(true);
      return;
    }

    setGlobalReady(false);
    setOverrideReady(false);

    const unsubGlobal = onSnapshot(
      doc(db, 'media_policies', GLOBAL_MEDIA_POLICY_DOC_ID),
      (snap) => {
        setGlobalPolicy(snap.exists() ? normalizeMediaPolicyDoc(snap.data()) : DEFAULT_MEDIA_POLICY);
        setGlobalReady(true);
      },
      (err) => {
        console.warn('[MediaPolicyContext] failed reading media_policies/global:', {
          code: (err as { code?: string })?.code || 'unknown',
          message: err?.message,
        });
        setGlobalPolicy(DEFAULT_MEDIA_POLICY);
        setGlobalReady(true);
      }
    );

    const unsubOverride = onSnapshot(
      doc(db, 'media_user_overrides', uid),
      (snap) => {
        setUserOverride(snap.exists() ? normalizeMediaUserOverrideDoc(uid, snap.data()) : null);
        setOverrideReady(true);
      },
      (err) => {
        console.warn(`[MediaPolicyContext] failed reading media_user_overrides/${uid}:`, {
          code: (err as { code?: string })?.code || 'unknown',
          message: err?.message,
        });
        setUserOverride(null);
        setOverrideReady(true);
      }
    );

    return () => {
      unsubGlobal();
      unsubOverride();
    };
  }, [uid, hasCloudAuth]);

  const role = user?.role || 'passenger';
  const loadedFromServer = Boolean(uid && globalReady && overrideReady);

  const policy = useMemo<EffectiveMediaPolicy>(() => {
    if (!user) return DEFAULT_EFFECTIVE_MEDIA_POLICY;
    return resolveEffectiveMediaPolicyClient({
      role,
      globalPolicy,
      userOverride,
      loadedFromServer,
    });
  }, [user, role, globalPolicy, userOverride, loadedFromServer]);

  const loading = Boolean(uid && (!globalReady || !overrideReady));

  const value = useMemo<MediaPolicyContextValue>(
    () => ({
      policy,
      globalPolicy,
      userOverride,
      loading,
    }),
    [policy, globalPolicy, userOverride, loading]
  );

  return <MediaPolicyContext.Provider value={value}>{children}</MediaPolicyContext.Provider>;
};

export function useMediaPolicy(): MediaPolicyContextValue {
  return useContext(MediaPolicyContext);
}
