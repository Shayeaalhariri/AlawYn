import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import { AccountSuspendedScreen } from './components/AccountSuspendedScreen';
import { AdenHomeMapView } from './components/AdenHomeMapView';
import { AdminAnalyticsView } from './components/AdminAnalyticsView';
import { AdminAreaManagement } from './components/AdminAreaManagement';
import { AdminDriverManagement } from './components/AdminDriverManagement';
import { AdminPricingManagement } from './components/AdminPricingManagement';
import { AdminUserManagement } from './components/AdminUserManagement';
import { AuditLogsPanel } from './components/AuditLogsPanel';
import { BusMapView } from './components/BusMapView';
import { ChatCenterView } from './components/ChatCenterView';
import { ComplaintsView } from './components/ComplaintsView';
import { DashboardShell } from './components/DashboardShell';
import { DriverRegistrationView } from './components/DriverRegistrationView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { NotificationsCenterView } from './components/NotificationsCenterView';
import { OnboardingForm } from './components/OnboardingForm';
import { PolicyAndSettingsAdmin } from './components/PolicyAndSettingsAdmin';
import { PolicyGateModal } from './components/PolicyGateModal';
import { RoleHomeOverview, type NavSection } from './components/RoleHomeOverview';
import { ScheduledTripsView } from './components/ScheduledTripsView';
import { TripsCenterView } from './components/TripsCenterView';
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
import { getOrCreateConversation, subscribeMyConversations } from './services/chatService';
import { fetchDrivers, fetchMyDriverApplication } from './services/driverService';
import {
  showLocalWebNotification,
  subscribeMyNotifications,
} from './services/notificationService';
import {
  downloadAdenOfflinePack,
  getAdenOfflinePackStatus,
} from './services/offlineMapService';
import {
  buildBaselinePricingCatalog,
  fetchPricingRules,
  subscribePricingRules,
} from './services/pricingService';
import {
  checkAndTriggerDueReminders,
  subscribeDriverAssignedSchedules,
  subscribeOpenSchedulesForDrivers,
  subscribePassengerSchedules,
} from './services/scheduleService';
import {
  acceptUsagePolicy,
  DEFAULT_APP_SETTINGS,
  DEFAULT_USAGE_POLICY,
  ensurePhoneRegistryForExistingUser,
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
  ConversationRecord,
  DriverRecord,
  ModeratorRecord,
  NotificationRecord,
  PolicyDocument,
  PricingRule,
  TripRecord,
  TripScheduleRecord,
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
  const [pricingRules, setPricingRules] = useState<PricingRule[]>(buildBaselinePricingCatalog);
  const [loadingAreas, setLoadingAreas] = useState(false);
  const [manageAreaInitialId, setManageAreaInitialId] = useState<string | null>(null);

  const [offlinePackMeta, setOfflinePackMeta] = useState<OfflineMapPackMeta | null>(null);
  const [downloadingPack, setDownloadingPack] = useState(false);
  const [packProgress, setPackProgress] = useState<{ completed: number; total: number } | null>(
    null
  );

  const [activeSection, setActiveSection] = useState<NavSection>('map');
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [phoneRegistrationPending, setPhoneRegistrationPending] = useState(false);
  const phoneRegPendingRef = useRef(false);

  const [approvedDrivers, setApprovedDrivers] = useState<DriverRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [mySchedules, setMySchedules] = useState<TripScheduleRecord[]>([]);
  const [driverAssignedSchedules, setDriverAssignedSchedules] = useState<TripScheduleRecord[]>([]);
  const [openSchedules, setOpenSchedules] = useState<TripScheduleRecord[]>([]);
  const [preselectedScheduleDriver, setPreselectedScheduleDriver] =
    useState<DriverRecord | null>(null);
  const [complaintPrefillTrip, setComplaintPrefillTrip] = useState<TripRecord | null>(null);

  const seenNotificationIdsRef = useRef<Set<string> | null>(null);

  const refreshPricing = useCallback(async () => {
    const rules = await fetchPricingRules(true).catch(() => buildBaselinePricingCatalog());
    setPricingRules(rules);
  }, []);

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
    try {
      localStorage.removeItem('alawayn_user_session');
    } catch {
      // ignore
    }
    testConnection();
    getOfflineSession().then((saved) => {
      setOfflineSavedSession(saved);
      if (saved?.profile) {
        setProfile(saved.profile);
        setModeratorRecord(saved.moderator ?? null);
        setUsingOfflineBypass(true);
        setAuthReady(true);
        refreshAreas();
        fetchPolicy('usage_policy').then(setPolicy).catch(() => {});
        fetchAppSettings().then(setAppSettings).catch(() => {});
        fetchMyDriverApplication(saved.profile.uid)
          .then(setMyDriverRecord)
          .catch(() => {});
      }
    });
    refreshSyncMetrics();
    const handleQueueChanged = () => {
      refreshSyncMetrics();
    };
    window.addEventListener('alawayn:queue-changed', handleQueueChanged);
    return () => {
      window.removeEventListener('alawayn:queue-changed', handleQueueChanged);
    };
  }, [refreshSyncMetrics, refreshAreas]);

  // Keep official pricing matrix synchronized
  useEffect(() => {
    const unsub = subscribePricingRules(setPricingRules);
    return unsub;
  }, [firebaseUser?.uid, isOnline]);

  // Real-time Stage 6 subscriptions (Notifications, Conversations, Scheduled Trips)
  useEffect(() => {
    if (!profile) {
      setNotifications([]);
      setConversations([]);
      setMySchedules([]);
      setDriverAssignedSchedules([]);
      setOpenSchedules([]);
      seenNotificationIdsRef.current = null;
      return;
    }

    fetchDrivers(false).then(setApprovedDrivers).catch(() => {});

    const unsubNotifs = subscribeMyNotifications(profile, (list) => {
      setNotifications(list);
      if (seenNotificationIdsRef.current === null) {
        seenNotificationIdsRef.current = new Set(list.map((n) => n.id));
        return;
      }
      for (const n of list) {
        if (!seenNotificationIdsRef.current.has(n.id)) {
          seenNotificationIdsRef.current.add(n.id);
          if (!n.isRead && n.senderUid !== profile.uid) {
            void showLocalWebNotification(n.title, n.body);
          }
        }
      }
    });

    const unsubConvs = subscribeMyConversations(profile.uid, setConversations);
    const unsubPassSchedules = subscribePassengerSchedules(profile.uid, setMySchedules);

    let unsubDriverSchedules: () => void = () => {};
    let unsubOpenSchedules: () => void = () => {};
    if (myDriverRecord?.approvalStatus === 'approved' && myDriverRecord?.isActive) {
      unsubDriverSchedules = subscribeDriverAssignedSchedules(
        profile.uid,
        setDriverAssignedSchedules
      );
      unsubOpenSchedules = subscribeOpenSchedulesForDrivers(setOpenSchedules);
    } else {
      setDriverAssignedSchedules([]);
      setOpenSchedules([]);
    }

    return () => {
      unsubNotifs();
      unsubConvs();
      unsubPassSchedules();
      unsubDriverSchedules();
      unsubOpenSchedules();
    };
  }, [
    profile,
    firebaseUser?.uid,
    isOnline,
    myDriverRecord?.approvalStatus,
    myDriverRecord?.isActive,
  ]);

  // Periodic server + client due-reminder check for scheduled trips
  useEffect(() => {
    if (!profile || !isOnline || !firebaseUser) return;
    const combined = [...mySchedules, ...driverAssignedSchedules];
    if (combined.length === 0) return;

    void checkAndTriggerDueReminders(profile, combined);
    const timer = window.setInterval(() => {
      void checkAndTriggerDueReminders(profile, combined);
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [profile, isOnline, firebaseUser, mySchedules, driverAssignedSchedules]);

  const handleOpenInternalChatWithDriver = useCallback(
    async (driver: DriverRecord) => {
      if (!profile) return;
      const conv = await getOrCreateConversation({
        passengerUid: profile.uid,
        passengerName: profile.fullName,
        driverUid: driver.uid,
        driverName: driver.fullName,
        driverId: driver.id,
        driverCode: driver.driverCode,
        actorUid: profile.uid,
      });
      setConversations((prev) => [conv, ...prev.filter((c) => c.id !== conv.id)]);
      setActiveConversationId(conv.id);
      setActiveSection('chat');
    },
    [profile]
  );

  const handleOpenChatWithParticipant = useCallback(
    async (target: {
      passengerUid: string;
      passengerName: string;
      driverUid: string;
      driverName: string;
      driverId: string;
      driverCode: string;
      tripId?: string;
    }) => {
      const conv = await getOrCreateConversation({
        ...target,
        actorUid: profile?.uid,
      });
      setConversations((prev) => [conv, ...prev.filter((c) => c.id !== conv.id)]);
      setActiveConversationId(conv.id);
      setActiveSection('chat');
    },
    [profile?.uid]
  );

  const handleScheduleWithDriver = useCallback((driver: DriverRecord) => {
    setPreselectedScheduleDriver(driver);
    setActiveSection('schedules');
  }, []);

  const handleOpenComplaintWithTrip = useCallback((trip: TripRecord) => {
    setComplaintPrefillTrip(trip);
    setActiveSection('complaints');
  }, []);

  const handleNavigateFromNotification = useCallback(
    (targetSection: string, targetEntityId?: string) => {
      const validSections: NavSection[] = [
        'map',
        'buses',
        'trips',
        'schedules',
        'chat',
        'notifications',
        'complaints',
        'analytics',
        'overview',
        'drivers',
        'pricing',
        'driver_apply',
        'areas',
        'users',
        'moderators',
        'policies',
        'audit',
        'profile',
      ];
      if (validSections.includes(targetSection as NavSection)) {
        setActiveSection(targetSection as NavSection);
        if (targetSection === 'chat' && targetEntityId) {
          setActiveConversationId(targetEntityId);
        }
      }
    },
    []
  );

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const unreadChatsCount = useMemo(() => {
    if (!profile) return 0;
    return conversations.reduce(
      (sum, c) =>
        sum + (c.passengerUid === profile.uid ? c.unreadByPassenger || 0 : c.unreadByDriver || 0),
      0
    );
  }, [conversations, profile]);

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (phoneRegPendingRef.current) {
        return;
      }
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user) {
        const saved = await getOfflineSession();
        if (saved?.profile) {
          setOfflineSavedSession(saved);
          setProfile(saved.profile);
          setModeratorRecord(saved.moderator ?? null);
          setUsingOfflineBypass(true);
          refreshAreas();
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
        const saved = await getOfflineSession();
        if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
        if (!navigator.onLine) {
          if (saved?.profile && saved.profile.uid === user.uid) {
            setProfile(saved.profile);
            setModeratorRecord(saved.moderator ?? null);
          } else {
            const cachedUser = await fetchUserProfile(user.uid).catch(() => null);
            if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
            if (cachedUser) {
              setProfile(cachedUser);
            } else if (saved?.profile && saved.profile.uid === user.uid) {
              setProfile(saved.profile);
              setModeratorRecord(saved.moderator ?? null);
            }
          }
          const [cachedPolicy, cachedSettings, cachedDriver] = await Promise.all([
            fetchPolicy('usage_policy'),
            fetchAppSettings(),
            fetchMyDriverApplication(user.uid).catch(() => null),
          ]);
          if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
          setPolicy(cachedPolicy);
          setAppSettings(cachedSettings);
          setMyDriverRecord(cachedDriver);
          await refreshAreas();
          return;
        }

        // Process any queued offline actions first
        await processPendingSyncQueue(user.uid).catch(() => ({ syncedCount: 0, failedCount: 0 }));
        if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
        const [fetchedUserDoc, activePolicy, activeSettings, loadedAreas, loadedPlaces, myDriver] =
          await Promise.all([
            fetchUserProfile(user.uid).catch(() => null),
            fetchPolicy('usage_policy'),
            fetchAppSettings().catch(() => DEFAULT_APP_SETTINGS),
            fetchAreas(),
            fetchAreaPlaces(),
            fetchMyDriverApplication(user.uid).catch(() => null),
          ]);
        if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;

        let userDoc = fetchedUserDoc;
        if (!userDoc) {
          const latestSaved = await getOfflineSession();
          if (latestSaved?.profile && latestSaved.profile.uid === user.uid) {
            userDoc = latestSaved.profile;
          }
        }
        if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;

        setPolicy(activePolicy);
        setAppSettings(activeSettings);
        setAreas(loadedAreas);
        setAreaPlaces(loadedPlaces);
        setMyDriverRecord(myDriver);
        setProfile(userDoc);

        if (userDoc) {
          void ensurePhoneRegistryForExistingUser(userDoc);
          let modDoc: ModeratorRecord | null = null;
          if (userDoc.role === 'moderator') {
            modDoc = await fetchModeratorRecord(user.uid).catch(() => null);
          }
          if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
          setModeratorRecord(modDoc);
          setOfflineSavedSession({
            profile: userDoc,
            moderator: modDoc,
            savedAt: new Date().toISOString(),
          });
          await saveOfflineSession(userDoc, modDoc);
        }
      } catch (err) {
        console.warn('Error hydrating authenticated session:', err);
      } finally {
        setLoadingProfile(false);
        await refreshSyncMetrics();
      }
    });

    return unsubscribe;
  }, [refreshSyncMetrics, refreshAreas]);

  // Auto-sync when connectivity returns
  const handleManualSync = useCallback(async () => {
    const authedUser = auth.currentUser;
    const activeUid = authedUser?.uid;
    if (!navigator.onLine || !authedUser || !activeUid) return;
    setIsSyncing(true);
    try {
      await processPendingSyncQueue(activeUid);
      if (!auth.currentUser || auth.currentUser.uid !== activeUid) return;
      const [freshProfile, freshPolicy, freshSettings, freshAreas, freshPlaces, freshDriver] =
        await Promise.all([
          fetchUserProfile(activeUid).catch(() => null),
          fetchPolicy('usage_policy'),
          fetchAppSettings().catch(() => DEFAULT_APP_SETTINGS),
          fetchAreas(),
          fetchAreaPlaces(),
          fetchMyDriverApplication(activeUid).catch(() => null),
        ]);
      if (!auth.currentUser || auth.currentUser.uid !== activeUid) return;
      setPolicy(freshPolicy);
      setAppSettings(freshSettings);
      setAreas(freshAreas);
      setAreaPlaces(freshPlaces);
      setMyDriverRecord(freshDriver);
      if (freshProfile) {
        let modDoc: ModeratorRecord | null = null;
        if (freshProfile.role === 'moderator') {
          modDoc = await fetchModeratorRecord(activeUid).catch(() => null);
        }
        if (!auth.currentUser || auth.currentUser.uid !== activeUid) return;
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
    } catch (err) {
      console.warn('Manual sync warning:', err);
    } finally {
      setIsSyncing(false);
      await refreshSyncMetrics();
    }
  }, [refreshSyncMetrics, runOfflineMapDownload]);

  useEffect(() => {
    if (isOnline && firebaseUser && auth.currentUser?.uid === firebaseUser.uid) {
      handleManualSync();
    }
  }, [isOnline, firebaseUser, handleManualSync]);

  const handleEnterOfflineSession = () => {
    if (!offlineSavedSession) return;
    setProfile(offlineSavedSession.profile);
    setModeratorRecord(offlineSavedSession.moderator ?? null);
    setUsingOfflineBypass(true);
    refreshAreas();
    fetchPolicy('usage_policy').then(setPolicy).catch(() => {});
    fetchAppSettings().then(setAppSettings).catch(() => {});
    fetchMyDriverApplication(offlineSavedSession.profile.uid)
      .then(setMyDriverRecord)
      .catch(() => {});
  };

  const handleAcceptPolicy = async () => {
    if (!profile) return;
    const res = await acceptUsagePolicy(profile, policy.version);
    setProfile(res.profile);
    setOfflineSavedSession((prev) =>
      prev
        ? { ...prev, profile: res.profile, savedAt: new Date().toISOString() }
        : { profile: res.profile, moderator: moderatorRecord, savedAt: new Date().toISOString() }
    );
    await refreshSyncMetrics();
  };

  const handleSignOut = async () => {
    setFirebaseUser(null);
    setOfflineSavedSession(null);
    setUsingOfflineBypass(false);
    setProfile(null);
    setModeratorRecord(null);
    setMyDriverRecord(null);
    await clearOfflineSession();
    try {
      localStorage.removeItem('alawayn_user_session');
    } catch {
      // ignore
    }
    await signOut(auth).catch(() => {});
  };

  if (!authReady || (loadingProfile && !phoneRegistrationPending)) {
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
  if ((!firebaseUser && !usingOfflineBypass) || phoneRegistrationPending) {
    return (
      <WelcomeAuthScreen
        isOnline={isOnline}
        offlineSessionProfile={offlineSavedSession?.profile ?? null}
        offlineSavedAt={offlineSavedSession?.savedAt ?? null}
        theme={theme}
        onToggleTheme={toggleTheme}
        onEnterOfflineSession={handleEnterOfflineSession}
        onPhoneRegistrationPendingChange={(pending) => {
          phoneRegPendingRef.current = pending;
          setPhoneRegistrationPending(pending);
        }}
        onDirectLoginSuccess={(newProfile) => {
          phoneRegPendingRef.current = false;
          setPhoneRegistrationPending(false);
          setOfflineSavedSession({
            profile: newProfile,
            moderator: null,
            savedAt: new Date().toISOString(),
          });
          setProfile(newProfile);
          if (auth.currentUser) {
            setFirebaseUser(auth.currentUser);
            setUsingOfflineBypass(false);
          } else {
            setUsingOfflineBypass(true);
          }
          refreshAreas();
          fetchPolicy('usage_policy').then(setPolicy).catch(() => {});
          fetchAppSettings().then(setAppSettings).catch(() => {});
          fetchMyDriverApplication(newProfile.uid)
            .then(setMyDriverRecord)
            .catch(() => {});
          void refreshSyncMetrics();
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
          setOfflineSavedSession({
            profile: createdProfile,
            moderator: null,
            savedAt: new Date().toISOString(),
          });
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
    return (
      <PolicyGateModal
        policy={policy}
        onAccept={handleAcceptPolicy}
        onSignOut={handleSignOut}
      />
    );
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
  const canManagePricing =
    profile.role === 'super_admin' ||
    (profile.role === 'moderator' && perms.includes('manage_pricing'));
  const canSendBroadcast =
    profile.role === 'super_admin' ||
    (profile.role === 'moderator' && perms.includes('send_notifications'));
  const canReviewReports =
    profile.role === 'super_admin' ||
    (profile.role === 'moderator' && perms.includes('review_reports'));
  const canReviewComplaints =
    profile.role === 'super_admin' ||
    (profile.role === 'moderator' && perms.includes('review_complaints'));
  const canViewAnalytics =
    profile.role === 'super_admin' ||
    (profile.role === 'moderator' &&
      (perms.includes('view_reports') || perms.includes('review_complaints')));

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
      unreadNotificationsCount={unreadNotificationsCount}
      unreadChatsCount={unreadChatsCount}
      theme={theme}
      onToggleTheme={toggleTheme}
    >
      {activeSection === 'map' && (
        <AdenHomeMapView
          profile={profile}
          myDriverRecord={myDriverRecord}
          areas={areas}
          areaPlaces={areaPlaces}
          pricingRules={pricingRules}
          isOnline={isOnline}
          loadingAreas={loadingAreas}
          offlinePackMeta={offlinePackMeta}
          downloadingPack={downloadingPack}
          packProgress={packProgress}
          onDownloadOfflinePack={() => runOfflineMapDownload(areas, areaPlaces)}
          onOpenBusMap={() => setActiveSection('buses')}
          onOpenTripsCenter={() => setActiveSection('trips')}
          onOpenInternalChat={handleOpenInternalChatWithDriver}
          onScheduleWithDriver={handleScheduleWithDriver}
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

      {activeSection === 'buses' && (
        <BusMapView
          profile={profile}
          areas={areas}
          pricingRules={pricingRules}
          myDriverRecord={myDriverRecord}
          isOnline={isOnline}
          onOpenTripsCenter={() => setActiveSection('trips')}
          onOpenInternalChat={handleOpenInternalChatWithDriver}
          onScheduleWithDriver={handleScheduleWithDriver}
        />
      )}

      {activeSection === 'trips' && (
        <TripsCenterView
          profile={profile}
          myDriverRecord={myDriverRecord}
          isOnline={isOnline}
          isStaffViewer={canManageDrivers || canViewAudit}
          onDriverUpdated={(drv) => setMyDriverRecord(drv)}
          onNavigateToMap={() => setActiveSection('map')}
          onOpenChatWithParticipant={handleOpenChatWithParticipant}
          onOpenComplaintWithTrip={handleOpenComplaintWithTrip}
        />
      )}

      {activeSection === 'schedules' && (
        <ScheduledTripsView
          user={profile}
          areas={areas}
          drivers={approvedDrivers}
          pricingRules={pricingRules}
          mySchedules={mySchedules}
          driverAssignedSchedules={driverAssignedSchedules}
          openSchedules={openSchedules}
          myDriverProfile={myDriverRecord}
          preselectedDriver={preselectedScheduleDriver}
          onClearPreselectedDriver={() => setPreselectedScheduleDriver(null)}
          onConvertedToTrip={() => setActiveSection('trips')}
          onOpenChatWithDriver={(target) =>
            void handleOpenChatWithParticipant({
              passengerUid: profile.uid,
              passengerName: profile.fullName,
              driverUid: target.driverUid,
              driverName: target.driverName,
              driverId: target.driverId,
              driverCode: target.driverCode,
            })
          }
        />
      )}

      {activeSection === 'chat' && (
        <ChatCenterView
          user={profile}
          conversations={conversations}
          activeConversationId={activeConversationId}
          onSelectConversation={setActiveConversationId}
          canReviewReports={canReviewReports}
          drivers={approvedDrivers}
          onStartConversationWithDriver={handleOpenInternalChatWithDriver}
        />
      )}

      {activeSection === 'notifications' && (
        <NotificationsCenterView
          user={profile}
          notifications={notifications}
          canSendBroadcast={canSendBroadcast}
          onNavigateTarget={handleNavigateFromNotification}
        />
      )}

      {activeSection === 'complaints' && (
        <ComplaintsView
          profile={profile}
          drivers={approvedDrivers}
          isOnline={isOnline}
          canReviewComplaints={canReviewComplaints}
          prefillTrip={complaintPrefillTrip}
          onClearPrefillTrip={() => setComplaintPrefillTrip(null)}
        />
      )}

      {activeSection === 'analytics' && canViewAnalytics && (
        <AdminAnalyticsView
          currentUser={profile}
          areas={areas}
          isOnline={isOnline}
          canReadUsers={canManageUsers}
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

      {activeSection === 'pricing' && canManagePricing && (
        <AdminPricingManagement
          currentUser={profile}
          areas={areas}
          pricingRules={pricingRules}
          isOnline={isOnline}
          onPricingChanged={setPricingRules}
          onRefresh={refreshPricing}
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
