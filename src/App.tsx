import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import { AccountSuspendedScreen } from './components/AccountSuspendedScreen';
import { AdenHomeMapView } from './components/AdenHomeMapView';
import { AdminAreaManagement } from './components/AdminAreaManagement';
import { AdminDriverManagement } from './components/AdminDriverManagement';
import { AdminUserManagement } from './components/AdminUserManagement';
import { AuditLogsPanel } from './components/AuditLogsPanel';
import { DashboardShell } from './components/DashboardShell';
import { DriverRegistrationView } from './components/DriverRegistrationView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OnboardingForm } from './components/OnboardingForm';
import { PolicyAndSettingsAdmin } from './components/PolicyAndSettingsAdmin';
import { PolicyGateModal } from './components/PolicyGateModal';
import { RoleHomeOverview, type NavSection } from './components/RoleHomeOverview';
import { UserProfileView } from './components/UserProfileView';
import { WelcomeAuthScreen } from './components/WelcomeAuthScreen';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useTheme } from './hooks/useTheme';
import { auth, testConnection } from './lib/firebase';
import {
  cacheAreaPlacesList,
  cacheAreasList,
  clearOfflineSession,
  getLastSyncTime,
  getOfflineSession,
  getPendingOperations,
  saveOfflineSession,
  type OfflineMapPackMeta,
} from './lib/offlineDb';
import { fetchAreaPlaces, fetchAreas } from './services/areaLocationService';
import { fetchMyDriverApplication } from './services/driverService';
import {
  downloadAdenOfflinePack,
  getAdenOfflinePackStatus,
} from './services/offlineMapService';
import {
  acceptUsagePolicy,
  DEFAULT_APP_SETTINGS,
  DEFAULT_USAGE_POLICY,
  fetchAppSettings,
  fetchModeratorRecord,
  fetchPolicy,
  fetchUserProfile,
  processPendingSyncQueue,
} from './services/userService';
import type {
  AdenArea,
  AppSettings,
  AreaPlace,
  DriverRecord,
  ModeratorRecord,
  PolicyDocument,
  UserProfile,
} from './types';

function AppContent() {
  const isOnline = useOnlineStatus();
  const { theme, toggleTheme } = useTheme();

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [moderatorRecord, setModeratorRecord] = useState<ModeratorRecord | null>(null);
  const [myDriverRecord, setMyDriverRecord] = useState<DriverRecord | null>(null);
  const [policy, setPolicy] = useState<PolicyDocument>(DEFAULT_USAGE_POLICY);
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);

  const [offlineSavedSession, setOfflineSavedSession] = useState<{
    profile: UserProfile;
    moderator?: ModeratorRecord | null;
    savedAt: string;
  } | null>(null);
  const [usingOfflineBypass, setUsingOfflineBypass] = useState(false);

  const [pendingCount, setPendingCount] = useState(0);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const [areas, setAreas] = useState<AdenArea[]>([]);
  const [areaPlaces, setAreaPlaces] = useState<AreaPlace[]>([]);
  const [loadingAreas, setLoadingAreas] = useState(false);
  const [manageAreaInitialId, setManageAreaInitialId] = useState<string | null>(null);

  const [offlinePackMeta, setOfflinePackMeta] = useState<OfflineMapPackMeta | null>(null);
  const [downloadingPack, setDownloadingPack] = useState(false);
  const [packProgress, setPackProgress] = useState<{ completed: number; total: number } | null>(
    null
  );

  const [activeSection, setActiveSection] = useState<NavSection>('map');
  const [loadingProfile, setLoadingProfile] = useState(false);

  const runOfflineMapDownload = useCallback(
    async (areasList: AdenArea[], placesList: AreaPlace[]) => {
      if (!navigator.onLine) return;
      setDownloadingPack(true);
      try {
        const meta = await downloadAdenOfflinePack({
          areas: areasList,
          places: placesList,
          onProgress: (p) => setPackProgress({ completed: p.completed, total: p.total }),
        });
        setOfflinePackMeta(meta);
      } finally {
        setDownloadingPack(false);
      }
    },
    []
  );

  const refreshAreas = useCallback(async () => {
    setLoadingAreas(true);
    try {
      const [list, places] = await Promise.all([fetchAreas(), fetchAreaPlaces()]);
      setAreas(list);
      setAreaPlaces(places);
    } finally {
      setLoadingAreas(false);
    }
  }, []);

  const refreshSyncMetrics = useCallback(async () => {
    const [pending, last, pack] = await Promise.all([
      getPendingOperations(),
      getLastSyncTime(),
      getAdenOfflinePackStatus(),
    ]);
    setPendingCount(pending.length);
    setLastSyncAt(last);
    setOfflinePackMeta(pack);
  }, []);

  // Test Firestore connection and restore offline session info on boot
  useEffect(() => {
    testConnection();
    getOfflineSession().then((saved) => {
      setOfflineSavedSession(saved);
      if (saved?.profile) {
        setProfile(saved.profile);
        setModeratorRecord(saved.moderator ?? null);
        setUsingOfflineBypass(true);
        refreshAreas();
        fetchAppSettings().then(setAppSettings).catch(() => {});
        fetchMyDriverApplication(saved.profile.uid)
          .then(setMyDriverRecord)
          .catch(() => {});
      }
    });
    refreshSyncMetrics();
  }, [refreshSyncMetrics, refreshAreas]);

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user) {
        const saved = await getOfflineSession();
        if (saved?.profile) {
          setProfile(saved.profile);
          setModeratorRecord(saved.moderator ?? null);
          setUsingOfflineBypass(true);
          return;
        }
        setProfile(null);
        setModeratorRecord(null);
        setMyDriverRecord(null);
        return;
      }

      setUsingOfflineBypass(false);
      setLoadingProfile(true);
      try {
        if (!navigator.onLine) {
          const saved = await getOfflineSession();
          if (saved && saved.profile.uid === user.uid) {
            setProfile(saved.profile);
            setModeratorRecord(saved.moderator ?? null);
          }
          const [cachedPolicy, cachedSettings, cachedDriver] = await Promise.all([
            fetchPolicy('usage_policy'),
            fetchAppSettings(),
            fetchMyDriverApplication(user.uid).catch(() => null),
          ]);
          setPolicy(cachedPolicy);
          setAppSettings(cachedSettings);
          setMyDriverRecord(cachedDriver);
          await refreshAreas();
          return;
        }

        // Process any queued offline actions first
        await processPendingSyncQueue(user.uid);
        const [userDoc, activePolicy, activeSettings, loadedAreas, loadedPlaces, myDriver] =
          await Promise.all([
            fetchUserProfile(user.uid),
            fetchPolicy('usage_policy'),
            fetchAppSettings().catch(() => DEFAULT_APP_SETTINGS),
            fetchAreas(),
            fetchAreaPlaces(),
            fetchMyDriverApplication(user.uid).catch(() => null),
          ]);
        setPolicy(activePolicy);
        setAppSettings(activeSettings);
        setAreas(loadedAreas);
        setAreaPlaces(loadedPlaces);
        setMyDriverRecord(myDriver);
        setProfile(userDoc);

        if (userDoc) {
          let modDoc: ModeratorRecord | null = null;
          if (userDoc.role === 'moderator') {
            modDoc = await fetchModeratorRecord(user.uid);
          }
          setModeratorRecord(modDoc);
          await saveOfflineSession(userDoc, modDoc);
        }
      } finally {
        setLoadingProfile(false);
        await refreshSyncMetrics();
      }
    });

    return unsubscribe;
  }, [refreshSyncMetrics]);

  // Auto-sync when connectivity returns
  const handleManualSync = useCallback(async () => {
    const activeUid = firebaseUser?.uid || profile?.uid;
    if (!navigator.onLine || !activeUid) return;
    setIsSyncing(true);
    try {
      await processPendingSyncQueue(activeUid);
      if (firebaseUser) {
        const [freshProfile, freshPolicy, freshSettings, freshAreas, freshPlaces, freshDriver] =
          await Promise.all([
            fetchUserProfile(firebaseUser.uid),
            fetchPolicy('usage_policy'),
            fetchAppSettings().catch(() => DEFAULT_APP_SETTINGS),
            fetchAreas(),
            fetchAreaPlaces(),
            fetchMyDriverApplication(firebaseUser.uid).catch(() => null),
          ]);
        setPolicy(freshPolicy);
        setAppSettings(freshSettings);
        setAreas(freshAreas);
        setAreaPlaces(freshPlaces);
        setMyDriverRecord(freshDriver);
        if (freshProfile) {
          let modDoc: ModeratorRecord | null = null;
          if (freshProfile.role === 'moderator') {
            modDoc = await fetchModeratorRecord(firebaseUser.uid);
          }
          setProfile(freshProfile);
          setModeratorRecord(modDoc);
          await saveOfflineSession(freshProfile, modDoc);
        }

        // Keep offline Aden maps & places package up-to-date automatically when online
        const currentMeta = await getAdenOfflinePackStatus();
        const isStale =
          !currentMeta ||
          currentMeta.cachedTiles < currentMeta.totalTiles ||
          Date.now() - new Date(currentMeta.downloadedAt).getTime() > 24 * 60 * 60 * 1000;
        if (isStale) {
          runOfflineMapDownload(freshAreas, freshPlaces);
        }
      }
    } finally {
      setIsSyncing(false);
      await refreshSyncMetrics();
    }
  }, [firebaseUser, profile?.uid, refreshSyncMetrics, runOfflineMapDownload]);

  useEffect(() => {
    if (isOnline && (firebaseUser || usingOfflineBypass)) {
      handleManualSync();
    }
  }, [isOnline, firebaseUser, usingOfflineBypass, handleManualSync]);

  const handleEnterOfflineSession = () => {
    if (!offlineSavedSession) return;
    setProfile(offlineSavedSession.profile);
    setModeratorRecord(offlineSavedSession.moderator ?? null);
    setUsingOfflineBypass(true);
    refreshAreas();
    fetchAppSettings().then(setAppSettings).catch(() => {});
    fetchMyDriverApplication(offlineSavedSession.profile.uid)
      .then(setMyDriverRecord)
      .catch(() => {});
  };

  const handleAcceptPolicy = async () => {
    if (!profile) return;
    const res = await acceptUsagePolicy(profile, policy.version);
    setProfile(res.profile);
    await refreshSyncMetrics();
  };

  const handleSignOut = async () => {
    await clearOfflineSession();
    try {
      localStorage.removeItem('alawayn_user_session');
    } catch {
      // ignore
    }
    setOfflineSavedSession(null);
    setUsingOfflineBypass(false);
    setProfile(null);
    setModeratorRecord(null);
    setMyDriverRecord(null);
    await signOut(auth).catch(() => {});
  };

  if (!authReady || loadingProfile) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center gap-3 p-6">
        <Loader2 className="h-8 w-8 animate-spin text-teal-800 dark:text-teal-400" />
        <p className="text-sm font-semibold text-slate-600 dark:text-slate-400">
          جاري تهيئة تطبيق على وين...
        </p>
      </div>
    );
  }

  // 1. Unauthenticated Welcome & Login Screen (with Offline saved session option)
  if (!firebaseUser && !usingOfflineBypass) {
    return (
      <WelcomeAuthScreen
        isOnline={isOnline}
        offlineSessionProfile={offlineSavedSession?.profile ?? null}
        offlineSavedAt={offlineSavedSession?.savedAt ?? null}
        theme={theme}
        onToggleTheme={toggleTheme}
        onEnterOfflineSession={handleEnterOfflineSession}
        onDirectLoginSuccess={(newProfile) => {
          setProfile(newProfile);
          setUsingOfflineBypass(true);
          refreshAreas();
          fetchAppSettings().then(setAppSettings).catch(() => {});
          fetchMyDriverApplication(newProfile.uid)
            .then(setMyDriverRecord)
            .catch(() => {});
        }}
      />
    );
  }

  // 2. First-Time Registration Onboarding Form
  if (firebaseUser && !profile) {
    return (
      <OnboardingForm
        firebaseUser={firebaseUser}
        onCompleted={async (createdProfile) => {
          setProfile(createdProfile);
          const activePolicy = await fetchPolicy('usage_policy');
          setPolicy(activePolicy);
          await refreshSyncMetrics();
        }}
      />
    );
  }

  if (!profile) return null;

  // 3. Suspended / Deleted Account Gate
  if (profile.status !== 'active') {
    return (
      <AccountSuspendedScreen
        profile={profile}
        onSignedOut={handleSignOut}
      />
    );
  }

  // 4. Terms & Usage Policy Gate (required after first registration or policy version update)
  if (profile.policyAcceptedVersion < policy.version) {
    return <PolicyGateModal policy={policy} onAccept={handleAcceptPolicy} />;
  }

  // 5. Role-Aware Dashboard Shell
  const perms = moderatorRecord?.permissions ?? [];
  const canManageDrivers =
    profile.role === 'super_admin' ||
    (profile.role === 'moderator' &&
      (perms.includes('manage_drivers') || perms.includes('approve_drivers')));
  const canManageUsers =
    profile.role === 'super_admin' ||
    (profile.role === 'moderator' && perms.includes('manage_users'));
  const canManageAreas =
    profile.role === 'super_admin' ||
    (profile.role === 'moderator' && perms.includes('manage_areas'));
  const canManagePolicies =
    profile.role === 'super_admin' ||
    (profile.role === 'moderator' && perms.includes('manage_policies'));
  const canViewAudit =
    profile.role === 'super_admin' ||
    (profile.role === 'moderator' && perms.includes('view_reports'));

  return (
    <DashboardShell
      profile={profile}
      moderatorRecord={moderatorRecord}
      myDriverRecord={myDriverRecord}
      allowDriverSelfRegister={appSettings.allowDriverSelfRegister}
      activeSection={activeSection}
      onSelectSection={setActiveSection}
      isOnline={isOnline}
      pendingCount={pendingCount}
      theme={theme}
      onToggleTheme={toggleTheme}
    >
      {activeSection === 'map' && (
        <AdenHomeMapView
          profile={profile}
          areas={areas}
          areaPlaces={areaPlaces}
          isOnline={isOnline}
          loadingAreas={loadingAreas}
          offlinePackMeta={offlinePackMeta}
          downloadingPack={downloadingPack}
          packProgress={packProgress}
          onDownloadOfflinePack={() => runOfflineMapDownload(areas, areaPlaces)}
          onManageAreas={
            canManageAreas
              ? (initialId) => {
                  setManageAreaInitialId(initialId ?? null);
                  setActiveSection('areas');
                }
              : undefined
          }
          onAreasSeeded={
            canManageAreas
              ? (next) => {
                  setAreas(next);
                  cacheAreasList(next).catch(() => {});
                }
              : undefined
          }
        />
      )}

      {activeSection === 'overview' && (
        <RoleHomeOverview
          profile={profile}
          moderatorRecord={moderatorRecord}
          isOnline={isOnline}
          pendingCount={pendingCount}
          lastSyncAt={lastSyncAt}
          isSyncing={isSyncing}
          onManualSync={handleManualSync}
          onNavigate={setActiveSection}
        />
      )}

      {activeSection === 'drivers' && canManageDrivers && (
        <AdminDriverManagement
          currentUser={profile}
          moderatorRecord={moderatorRecord}
          areas={areas}
          isOnline={isOnline}
        />
      )}

      {activeSection === 'driver_apply' && (
        <DriverRegistrationView
          profile={profile}
          areas={areas}
          isOnline={isOnline}
          allowSelfRegister={appSettings.allowDriverSelfRegister}
          existingDriver={myDriverRecord}
          onDriverSaved={(drv) => setMyDriverRecord(drv)}
        />
      )}

      {activeSection === 'areas' && canManageAreas && (
        <AdminAreaManagement
          currentUser={profile}
          areas={areas}
          areaPlaces={areaPlaces}
          isOnline={isOnline}
          initialAreaId={manageAreaInitialId}
          onAreasChanged={(next) => {
            setAreas(next);
            cacheAreasList(next).catch(() => {});
          }}
          onAreaPlacesChanged={(next) => {
            setAreaPlaces(next);
            cacheAreaPlacesList(next).catch(() => {});
          }}
          onRefresh={refreshAreas}
        />
      )}

      {activeSection === 'users' && canManageUsers && (
        <AdminUserManagement
          currentUser={profile}
          isOnline={isOnline}
          initialTab="users"
        />
      )}

      {activeSection === 'moderators' && profile.role === 'super_admin' && (
        <AdminUserManagement
          currentUser={profile}
          isOnline={isOnline}
          initialTab="moderators"
        />
      )}

      {activeSection === 'policies' && canManagePolicies && (
        <PolicyAndSettingsAdmin
          currentUser={profile}
          isOnline={isOnline}
          onPolicyUpdated={(updated) => setPolicy(updated)}
        />
      )}

      {activeSection === 'audit' && canViewAudit && (
        <AuditLogsPanel isOnline={isOnline} />
      )}

      {activeSection === 'profile' && (
        <UserProfileView
          profile={profile}
          myDriverRecord={myDriverRecord}
          policy={policy}
          isOnline={isOnline}
          pendingCount={pendingCount}
          lastSyncAt={lastSyncAt}
          isSyncing={isSyncing}
          onProfileUpdated={async (next) => {
            setProfile(next);
            await refreshSyncMetrics();
          }}
          onManualSync={handleManualSync}
          onSignOut={handleSignOut}
        />
      )}
    </DashboardShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
