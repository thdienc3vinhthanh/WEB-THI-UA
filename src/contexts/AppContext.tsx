import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  doc,
  DocumentData,
  getDoc,
  getDocFromCache,
  getDocs,
  getDocsFromCache,
  limit,
  onSnapshot,
  Query,
  query,
  where,
} from 'firebase/firestore';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  DEFAULT_31_CLASSES,
  DEFAULT_PUBLIC_SETTINGS,
  DEFAULT_VIOLATION_TYPES,
  DEFAULT_WEEKLY_THEMES,
  DEFAULT_WEEK_15,
} from '../constants/schoolData';
import {
  Activity,
  ActivityParticipation,
  AuditLog,
  BonusRecord,
  CleaningRecord,
  CompetitionWeek,
  HistoricalSheetSnapshot,
  ImportLog,
  LessonRecord,
  SchoolClass,
  SchoolYear,
  SettingPublic,
  StaffInvite,
  Student,
  Teacher,
  TeacherFeedback,
  UserAccount,
  UserRole,
  ViolationRecord,
  ViolationType,
  WeeklyResult,
  WeeklyTheme,
} from '../types';
import {
  auth,
  db,
  handleFirestoreError,
  isQuotaExceededError,
  OperationType,
  reloadCurrentUserSession,
  signOutUser,
  testConnection,
} from '../services/firebase';
import { bootstrapSchoolDataIfEmpty, resolveOrCreateUserAccount, syncDefaultWeeklyThemes } from '../services/firestoreService';

function mergeDocsById<T extends { id: string }>(historical: T[], live: T[]): T[] {
  if (historical.length === 0) return live;
  const map = new Map<string, T>();
  for (const item of historical) map.set(item.id, item);
  for (const item of live) map.set(item.id, item);
  return Array.from(map.values());
}

interface AppContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  userAccount: UserAccount | null;
  role: UserRole;
  isNormalModeForced: boolean;
  setNormalModeForced: (val: boolean) => void;
  effectiveRole: UserRole;
  isOwnerAdmin: boolean;
  assignedClassIds: string[];
  loadingData: boolean;
  quotaError: boolean;
  historicalLoaded: boolean;
  loadingHistorical: boolean;
  ensureHistoricalLoaded: () => Promise<void>;
  refreshStudents: () => Promise<void>;
  toast: { type: 'success' | 'error' | 'info'; message: string } | null;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  logout: () => Promise<void>;
  refreshAllData: () => Promise<void>;
  refreshAuthSession: () => Promise<boolean>;

  // Data collections
  settings: SettingPublic;
  schoolYears: SchoolYear[];
  classes: SchoolClass[];
  weeks: CompetitionWeek[];
  weeklyThemes: WeeklyTheme[];
  violationTypes: ViolationType[];
  activities: Activity[];
  weeklyResults: WeeklyResult[];

  // Private / role-scoped collections
  students: Student[];
  violations: ViolationRecord[];
  lessonRecords: LessonRecord[];
  cleaningRecords: CleaningRecord[];
  participations: ActivityParticipation[];
  bonusRecords: BonusRecord[];
  teachers: Teacher[];
  users: UserAccount[];
  staffInvites: StaffInvite[];
  feedbacks: TeacherFeedback[];
  auditLogs: AuditLog[];
  importLogs: ImportLog[];
  historicalSheetSnapshots: HistoricalSheetSnapshot[];
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userAccount, setUserAccount] = useState<UserAccount | null>(null);
  const [isNormalModeForced, setNormalModeForced] = useState(false);
  const [loadingData, setLoadingData] = useState(true);
  const [quotaError, setQuotaError] = useState(false);
  const [historicalLoaded, setHistoricalLoaded] = useState(false);
  const [loadingHistorical, setLoadingHistorical] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  const [settings, setSettings] = useState<SettingPublic>(DEFAULT_PUBLIC_SETTINGS);
  const [schoolYears, setSchoolYears] = useState<SchoolYear[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>(DEFAULT_31_CLASSES);
  const [weeks, setWeeks] = useState<CompetitionWeek[]>([DEFAULT_WEEK_15]);
  const [weeklyThemes, setWeeklyThemes] = useState<WeeklyTheme[]>(DEFAULT_WEEKLY_THEMES);
  const [violationTypes, setViolationTypes] = useState<ViolationType[]>(DEFAULT_VIOLATION_TYPES);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [weeklyResults, setWeeklyResults] = useState<WeeklyResult[]>([]);

  const [students, setStudents] = useState<Student[]>([]);
  const [liveViolations, setLiveViolations] = useState<ViolationRecord[]>([]);
  const [histViolations, setHistViolations] = useState<ViolationRecord[]>([]);
  const [liveLessonRecords, setLiveLessonRecords] = useState<LessonRecord[]>([]);
  const [histLessonRecords, setHistLessonRecords] = useState<LessonRecord[]>([]);
  const [liveCleaningRecords, setLiveCleaningRecords] = useState<CleaningRecord[]>([]);
  const [histCleaningRecords, setHistCleaningRecords] = useState<CleaningRecord[]>([]);
  const [liveParticipations, setLiveParticipations] = useState<ActivityParticipation[]>([]);
  const [histParticipations, setHistParticipations] = useState<ActivityParticipation[]>([]);
  const [liveBonusRecords, setLiveBonusRecords] = useState<BonusRecord[]>([]);
  const [histBonusRecords, setHistBonusRecords] = useState<BonusRecord[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [staffInvites, setStaffInvites] = useState<StaffInvite[]>([]);
  const [feedbacks, setFeedbacks] = useState<TeacherFeedback[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [importLogs, setImportLogs] = useState<ImportLog[]>([]);
  const [historicalSheetSnapshots, setHistoricalSheetSnapshots] = useState<HistoricalSheetSnapshot[]>([]);
  const themesLoadedFromDbRef = useRef(false);
  const autoSyncedThemesRef = useRef(false);
  const hasSettingsInDbRef = useRef(false);
  const studentsLoadedRef = useRef(false);
  const historicalLoadedRef = useRef(false);
  const historicalPromiseRef = useRef<Promise<void> | null>(null);

  const violations = useMemo(
    () => mergeDocsById(histViolations, liveViolations),
    [histViolations, liveViolations]
  );
  const lessonRecords = useMemo(
    () => mergeDocsById(histLessonRecords, liveLessonRecords),
    [histLessonRecords, liveLessonRecords]
  );
  const cleaningRecords = useMemo(
    () => mergeDocsById(histCleaningRecords, liveCleaningRecords),
    [histCleaningRecords, liveCleaningRecords]
  );
  const activeActivityIds = useMemo(
    () => new Set(activities.filter((a) => !a.deleted).map((a) => a.id)),
    [activities]
  );
  const participations = useMemo(() => {
    const merged = mergeDocsById(histParticipations, liveParticipations);
    if (loadingData) return merged.filter((p) => !p.deleted);
    return merged.filter((p) => !p.deleted && activeActivityIds.has(p.activityId));
  }, [histParticipations, liveParticipations, activeActivityIds, loadingData]);
  const bonusRecords = useMemo(
    () => mergeDocsById(histBonusRecords, liveBonusRecords),
    [histBonusRecords, liveBonusRecords]
  );

  const activeWeekId = useMemo(
    () =>
      settings.activeWeekId ||
      weeks.find((w) => w.status === 'in_progress')?.id ||
      weeks[weeks.length - 1]?.id ||
      'week_15',
    [settings.activeWeekId, weeks]
  );

  const fetchQueryWithCacheFallback = useCallback(
    async <T extends { id: string }>(q: Query<DocumentData>): Promise<T[]> => {
      try {
        const snap = await getDocs(q);
        return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as T);
      } catch (err) {
        if (isQuotaExceededError(err)) {
          setQuotaError(true);
          try {
            const cacheSnap = await getDocsFromCache(q);
            return cacheSnap.docs.map(
              (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as T
            );
          } catch {
            return [];
          }
        }
        throw err;
      }
    },
    []
  );

  const handleListenerError = useCallback(
    (
      err: unknown,
      op: OperationType,
      path: string,
      fallbackQuery?: Query<DocumentData>,
      onFallbackDocs?: (docs: Array<{ id: string } & Record<string, unknown>>) => void
    ) => {
      if (isQuotaExceededError(err)) {
        setQuotaError(true);
        setLoadingData(false);
        console.warn(`Firestore quota exceeded while listening to ${path}`);
        if (fallbackQuery && onFallbackDocs) {
          void getDocsFromCache(fallbackQuery)
            .then((cacheSnap) => {
              if (!cacheSnap.empty) {
                onFallbackDocs(
                  cacheSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }))
                );
              }
            })
            .catch(() => {
              // ignore cache miss
            });
        }
        return;
      }
      handleFirestoreError(err, op, path);
    },
    []
  );

  const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3500);
  }, []);

  useEffect(() => {
    testConnection();
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        try {
          if (user.email === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified) {
            await bootstrapSchoolDataIfEmpty();
          }
          const profile = await resolveOrCreateUserAccount();
          setUserAccount(profile);
          if (profile) {
            setNormalModeForced(false);
          }
        } catch (err) {
          console.warn('Auth profile sync warning:', err);
        }
      } else {
        setUserAccount(null);
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Keep current user's role/status synchronized in real time when Admin updates permissions
  useEffect(() => {
    if (!authReady || !firebaseUser?.uid || !firebaseUser.emailVerified) return;
    return onSnapshot(
      doc(db, 'users', firebaseUser.uid),
      (snap) => {
        if (snap.exists()) {
          setUserAccount({ id: snap.id, ...(snap.data() as Omit<UserAccount, 'id'>) });
        } else if (firebaseUser.email !== BOOTSTRAP_ADMIN_EMAIL) {
          setUserAccount(null);
        }
      },
      (err) => console.warn('User profile listener warning:', err)
    );
  }, [authReady, firebaseUser?.uid, firebaseUser?.emailVerified, firebaseUser?.email]);

  const role: UserRole = useMemo(() => {
    if (!firebaseUser || !firebaseUser.emailVerified) return 'public';
    if (firebaseUser.email === BOOTSTRAP_ADMIN_EMAIL) return 'admin';
    if (userAccount?.active && userAccount.role === 'admin') return 'admin';
    if (userAccount?.active && userAccount.role === 'gvcn') return 'gvcn';
    return 'public';
  }, [firebaseUser, userAccount]);

  const effectiveRole: UserRole = isNormalModeForced ? 'public' : role;
  const isOwnerAdmin = useMemo(
    () =>
      effectiveRole === 'admin' &&
      Boolean(firebaseUser?.emailVerified) &&
      (firebaseUser?.email || '').trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase(),
    [effectiveRole, firebaseUser?.email, firebaseUser?.emailVerified]
  );
  const assignedClassIds = useMemo(
    () => (role === 'gvcn' && userAccount?.assignedClassIds ? userAccount.assignedClassIds : []),
    [role, userAccount]
  );

  // One-time sync if Firestore still holds legacy default weekly theme titles
  useEffect(() => {
    if (!authReady || effectiveRole !== 'admin') return;
    if (!themesLoadedFromDbRef.current || autoSyncedThemesRef.current) return;
    const legacyTitles = new Set([
      'Chủ điểm 1: Chuyên cần',
      'Chủ điểm 2: Vệ sinh trường lớp',
      'Chủ điểm 3: Đồng phục và giờ giấc',
      'Chủ điểm 4: Sổ đầu bài tốt',
    ]);
    if (weeklyThemes.some((t) => legacyTitles.has(t.title))) {
      autoSyncedThemesRef.current = true;
      void syncDefaultWeeklyThemes(weeks);
    }
  }, [authReady, effectiveRole, weeklyThemes, weeks]);

  // Subscribe to Public Config & Small Metadata Collections
  useEffect(() => {
    if (!authReady) return;
    setLoadingData(true);

    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'public_config'),
      (snap) => {
        if (snap.exists()) {
          hasSettingsInDbRef.current = true;
          setSettings({ id: snap.id, ...(snap.data() as Omit<SettingPublic, 'id'>) });
        }
      },
      (err) => {
        if (isQuotaExceededError(err)) {
          setQuotaError(true);
          setLoadingData(false);
          void getDocFromCache(doc(db, 'settings', 'public_config'))
            .then((cacheSnap) => {
              if (cacheSnap.exists()) {
                hasSettingsInDbRef.current = true;
                setSettings({ id: cacheSnap.id, ...(cacheSnap.data() as Omit<SettingPublic, 'id'>) });
              }
            })
            .catch(() => {
              // ignore cache miss
            });
        }
        console.warn('Settings read warning:', err);
      }
    );

    const qYears = query(collection(db, 'school_years'), limit(30));
    const unsubYears = onSnapshot(
      qYears,
      (snap) => {
        if (!snap.empty) {
          setSchoolYears(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SchoolYear, 'id'>) })));
        }
      },
      (err) =>
        handleListenerError(err, OperationType.LIST, 'school_years', qYears, (docs) =>
          setSchoolYears(docs as unknown as SchoolYear[])
        )
    );

    const qClasses = query(collection(db, 'classes'), limit(60));
    const unsubClasses = onSnapshot(
      qClasses,
      (snap) => {
        if (!snap.empty) {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SchoolClass, 'id'>) }));
          list.sort((a, b) => (a.order || 99) - (b.order || 99) || a.name.localeCompare(b.name));
          setClasses(list);
        }
      },
      (err) =>
        handleListenerError(err, OperationType.LIST, 'classes', qClasses, (docs) => {
          const list = [...(docs as unknown as SchoolClass[])];
          list.sort((a, b) => (a.order || 99) - (b.order || 99) || a.name.localeCompare(b.name));
          setClasses(list);
        })
    );

    const qWeeks = query(collection(db, 'weeks'), limit(100));
    const unsubWeeks = onSnapshot(
      qWeeks,
      (snap) => {
        if (!snap.empty || hasSettingsInDbRef.current) {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CompetitionWeek, 'id'>) }));
          list.sort((a, b) => a.weekNumber - b.weekNumber);
          setWeeks(list);
        }
      },
      (err) =>
        handleListenerError(err, OperationType.LIST, 'weeks', qWeeks, (docs) => {
          const list = [...(docs as unknown as CompetitionWeek[])];
          list.sort((a, b) => a.weekNumber - b.weekNumber);
          setWeeks(list);
        })
    );

    const qThemes = query(collection(db, 'weekly_themes'), limit(100));
    const unsubThemes = onSnapshot(
      qThemes,
      (snap) => {
        if (!snap.empty || hasSettingsInDbRef.current) {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<WeeklyTheme, 'id'>) }))
            .filter((t) => !t.deleted)
            .sort((a, b) => a.id.localeCompare(b.id));
          setWeeklyThemes(list);
          themesLoadedFromDbRef.current = true;
        }
      },
      (err) =>
        handleListenerError(err, OperationType.LIST, 'weekly_themes', qThemes, (docs) => {
          const list = (docs as unknown as WeeklyTheme[])
            .filter((t) => !t.deleted)
            .sort((a, b) => a.id.localeCompare(b.id));
          setWeeklyThemes(list);
        })
    );

    const qVTypes = query(collection(db, 'violation_types'), limit(100));
    const unsubVTypes = onSnapshot(
      qVTypes,
      (snap) => {
        if (!snap.empty || hasSettingsInDbRef.current) {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ViolationType, 'id'>) }));
          list.sort((a, b) => (a.order || 99) - (b.order || 99));
          setViolationTypes(list);
        }
      },
      (err) =>
        handleListenerError(err, OperationType.LIST, 'violation_types', qVTypes, (docs) => {
          const list = [...(docs as unknown as ViolationType[])];
          list.sort((a, b) => (a.order || 99) - (b.order || 99));
          setViolationTypes(list);
        })
    );

    const qActivities = query(collection(db, 'activities'), limit(200));
    const unsubActivities = onSnapshot(
      qActivities,
      (snap) => {
        setActivities(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Activity, 'id'>) })));
        setLoadingData(false);
      },
      (err) =>
        handleListenerError(err, OperationType.LIST, 'activities', qActivities, (docs) =>
          setActivities(docs as unknown as Activity[])
        )
    );

    return () => {
      unsubSettings();
      unsubYears();
      unsubClasses();
      unsubWeeks();
      unsubThemes();
      unsubVTypes();
      unsubActivities();
    };
  }, [authReady, handleListenerError]);

  // One-time load for Weekly Results (avoids keeping heavy live listener open across reloads)
  useEffect(() => {
    if (!authReady) return;
    let active = true;
    void fetchQueryWithCacheFallback<WeeklyResult>(query(collection(db, 'weekly_results'), limit(3000)))
      .then((list) => {
        if (active && list.length > 0) setWeeklyResults(list);
      })
      .catch((err) => {
        if (!isQuotaExceededError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'weekly_results');
        }
      });
    return () => {
      active = false;
    };
  }, [authReady, fetchQueryWithCacheFallback]);

  // Load Students once per session ONLY when signed in (or on explicit historical/export load)
  const refreshStudents = useCallback(async () => {
    try {
      const list = await fetchQueryWithCacheFallback<Student>(
        query(collection(db, 'students'), limit(2500))
      );
      setStudents(list);
      studentsLoadedRef.current = true;
    } catch (err) {
      if (!isQuotaExceededError(err)) {
        handleFirestoreError(err, OperationType.LIST, 'students');
      }
    }
  }, [fetchQueryWithCacheFallback]);

  useEffect(() => {
    if (!authReady || effectiveRole === 'public' || studentsLoadedRef.current) return;
    void refreshStudents();
  }, [authReady, effectiveRole, refreshStudents]);

  // Subscribe ONLY to the active week for high-volume collections (cuts startup reads by ~90%)
  useEffect(() => {
    if (!authReady || !activeWeekId) return;
    const unsubs: Array<() => void> = [];

    const qViol = query(collection(db, 'violations'), where('weekId', '==', activeWeekId), limit(2000));
    unsubs.push(
      onSnapshot(
        qViol,
        (snap) => setLiveViolations(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ViolationRecord, 'id'>) }))),
        (err) =>
          handleListenerError(err, OperationType.LIST, 'violations', qViol, (docs) =>
            setLiveViolations(docs as unknown as ViolationRecord[])
          )
      )
    );

    const qLessons = query(collection(db, 'lesson_records'), where('weekId', '==', activeWeekId), limit(800));
    unsubs.push(
      onSnapshot(
        qLessons,
        (snap) => setLiveLessonRecords(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LessonRecord, 'id'>) }))),
        (err) =>
          handleListenerError(err, OperationType.LIST, 'lesson_records', qLessons, (docs) =>
            setLiveLessonRecords(docs as unknown as LessonRecord[])
          )
      )
    );

    const qCleaning = query(collection(db, 'cleaning_records'), where('weekId', '==', activeWeekId), limit(1000));
    unsubs.push(
      onSnapshot(
        qCleaning,
        (snap) => setLiveCleaningRecords(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CleaningRecord, 'id'>) }))),
        (err) =>
          handleListenerError(err, OperationType.LIST, 'cleaning_records', qCleaning, (docs) =>
            setLiveCleaningRecords(docs as unknown as CleaningRecord[])
          )
      )
    );

    const qPart = query(collection(db, 'activity_participation'), where('weekId', '==', activeWeekId), limit(600));
    unsubs.push(
      onSnapshot(
        qPart,
        (snap) => setLiveParticipations(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityParticipation, 'id'>) }))),
        (err) =>
          handleListenerError(err, OperationType.LIST, 'activity_participation', qPart, (docs) =>
            setLiveParticipations(docs as unknown as ActivityParticipation[])
          )
      )
    );

    const qBonus = query(collection(db, 'bonus_records'), where('weekId', '==', activeWeekId), limit(600));
    unsubs.push(
      onSnapshot(
        qBonus,
        (snap) => setLiveBonusRecords(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BonusRecord, 'id'>) }))),
        (err) =>
          handleListenerError(err, OperationType.LIST, 'bonus_records', qBonus, (docs) =>
            setLiveBonusRecords(docs as unknown as BonusRecord[])
          )
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, activeWeekId, handleListenerError]);

  // Lazy-load full historical weeks once per session when Reports, Excel Export, Lookup, or non-active weeks are opened
  const ensureHistoricalLoaded = useCallback(async () => {
    if (historicalLoadedRef.current) return;
    if (historicalPromiseRef.current) return historicalPromiseRef.current;

    const task = (async () => {
      setLoadingHistorical(true);
      try {
        const [vList, lList, cList, pList, bList, sList, snapList] = await Promise.all([
          fetchQueryWithCacheFallback<ViolationRecord>(query(collection(db, 'violations'), limit(6000))),
          fetchQueryWithCacheFallback<LessonRecord>(query(collection(db, 'lesson_records'), limit(5000))),
          fetchQueryWithCacheFallback<CleaningRecord>(query(collection(db, 'cleaning_records'), limit(4000))),
          fetchQueryWithCacheFallback<ActivityParticipation>(query(collection(db, 'activity_participation'), limit(2000))),
          fetchQueryWithCacheFallback<BonusRecord>(query(collection(db, 'bonus_records'), limit(3000))),
          studentsLoadedRef.current
            ? Promise.resolve<Student[] | null>(null)
            : fetchQueryWithCacheFallback<Student>(query(collection(db, 'students'), limit(2500))),
          fetchQueryWithCacheFallback<HistoricalSheetSnapshot>(
            query(collection(db, 'historical_sheet_snapshots'), limit(20))
          ).catch(() => [] as HistoricalSheetSnapshot[]),
        ]);
        setHistViolations(vList);
        setHistLessonRecords(lList);
        setHistCleaningRecords(cList);
        setHistParticipations(pList);
        setHistBonusRecords(bList);
        setHistoricalSheetSnapshots(snapList);
        if (sList !== null) {
          setStudents(sList);
          studentsLoadedRef.current = true;
        }
        historicalLoadedRef.current = true;
        setHistoricalLoaded(true);
      } catch (err) {
        if (!isQuotaExceededError(err)) {
          console.warn('Historical load warning:', err);
        }
      } finally {
        setLoadingHistorical(false);
        historicalPromiseRef.current = null;
      }
    })();

    historicalPromiseRef.current = task;
    return task;
  }, [fetchQueryWithCacheFallback]);

  // Subscribe to Strictly Private Staff, Feedback, Account & Audit Collections ONLY when authenticated as Admin or GVCN
  useEffect(() => {
    if (!authReady) return;
    if (effectiveRole === 'public') {
      setTeachers([]);
      setUsers([]);
      setStaffInvites([]);
      setFeedbacks([]);
      setAuditLogs([]);
      setImportLogs([]);
      return;
    }

    const unsubs: Array<() => void> = [];
    const uid = firebaseUser?.uid;
    const isAdm = effectiveRole === 'admin';
    const gvcnClasses = assignedClassIds.slice(0, 10);

    if (!isAdm && gvcnClasses.length === 0) {
      return;
    }

    if (uid) {
      const qFeedback = isAdm
        ? query(collection(db, 'teacher_feedbacks'), limit(300))
        : query(collection(db, 'teacher_feedbacks'), where('senderUid', '==', uid), limit(100));
      unsubs.push(
        onSnapshot(
          qFeedback,
          (snap) => setFeedbacks(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TeacherFeedback, 'id'>) }))),
          (err) =>
            handleListenerError(err, OperationType.LIST, 'teacher_feedbacks', qFeedback, (docs) =>
              setFeedbacks(docs as unknown as TeacherFeedback[])
            )
        )
      );
    }

    if (isAdm) {
      const qTeachers = query(collection(db, 'teachers'), limit(200));
      unsubs.push(
        onSnapshot(
          qTeachers,
          (snap) => setTeachers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Teacher, 'id'>) }))),
          (err) =>
            handleListenerError(err, OperationType.LIST, 'teachers', qTeachers, (docs) =>
              setTeachers(docs as unknown as Teacher[])
            )
        )
      );
      if (isOwnerAdmin) {
        const qUsers = query(collection(db, 'users'), limit(200));
        unsubs.push(
          onSnapshot(
            qUsers,
            (snap) => setUsers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<UserAccount, 'id'>) }))),
            (err) =>
              handleListenerError(err, OperationType.LIST, 'users', qUsers, (docs) =>
                setUsers(docs as unknown as UserAccount[])
              )
          )
        );
        const qInvites = query(collection(db, 'staff_invites'), limit(200));
        unsubs.push(
          onSnapshot(
            qInvites,
            (snap) => setStaffInvites(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StaffInvite, 'id'>) }))),
            (err) =>
              handleListenerError(err, OperationType.LIST, 'staff_invites', qInvites, (docs) =>
                setStaffInvites(docs as unknown as StaffInvite[])
              )
          )
        );
      } else {
        setUsers([]);
        setStaffInvites([]);
      }
      const qAudit = query(collection(db, 'audit_logs'), limit(300));
      unsubs.push(
        onSnapshot(
          qAudit,
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }));
            list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
            setAuditLogs(list);
          },
          (err) =>
            handleListenerError(err, OperationType.LIST, 'audit_logs', qAudit, (docs) => {
              const list = [...(docs as unknown as AuditLog[])];
              list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
              setAuditLogs(list);
            })
        )
      );
      const qImports = query(collection(db, 'import_logs'), limit(100));
      unsubs.push(
        onSnapshot(
          qImports,
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ImportLog, 'id'>) }));
            list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
            setImportLogs(list);
          },
          (err) =>
            handleListenerError(err, OperationType.LIST, 'import_logs', qImports, (docs) => {
              const list = [...(docs as unknown as ImportLog[])];
              list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
              setImportLogs(list);
            })
        )
      );
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, effectiveRole, isOwnerAdmin, firebaseUser?.uid, assignedClassIds, handleListenerError]);

  const logout = useCallback(async () => {
    await signOutUser();
    setUserAccount(null);
    setNormalModeForced(false);
    showToast('Đã đăng xuất khỏi hệ thống.', 'info');
  }, [showToast]);

  const refreshAllData = useCallback(async () => {
    try {
      const snap = await getDoc(doc(db, 'settings', 'public_config'));
      if (snap.exists()) {
        setSettings({ id: snap.id, ...(snap.data() as Omit<SettingPublic, 'id'>) });
      }
      const resList = await fetchQueryWithCacheFallback<WeeklyResult>(
        query(collection(db, 'weekly_results'), limit(3000))
      );
      setWeeklyResults(resList);
      if (historicalLoadedRef.current) {
        historicalLoadedRef.current = false;
        await ensureHistoricalLoaded();
      }
    } catch (err) {
      if (isQuotaExceededError(err)) {
        setQuotaError(true);
      } else {
        console.warn('refreshAllData warning:', err);
      }
    }
  }, [fetchQueryWithCacheFallback, ensureHistoricalLoaded]);

  const refreshAuthSession = useCallback(async (): Promise<boolean> => {
    const verified = await reloadCurrentUserSession();
    const current = auth.currentUser;
    setFirebaseUser(current ? ({ ...current } as User) : null);
    if (verified && current) {
      if (current.email === BOOTSTRAP_ADMIN_EMAIL) {
        await bootstrapSchoolDataIfEmpty();
      }
      const profile = await resolveOrCreateUserAccount();
      setUserAccount(profile);
      if (profile) {
        setNormalModeForced(false);
      }
    }
    return verified;
  }, []);

  const value: AppContextValue = {
    authReady,
    firebaseUser,
    userAccount,
    role,
    isNormalModeForced,
    setNormalModeForced,
    effectiveRole,
    isOwnerAdmin,
    assignedClassIds,
    loadingData,
    quotaError,
    historicalLoaded,
    loadingHistorical,
    ensureHistoricalLoaded,
    refreshStudents,
    toast,
    showToast,
    logout,
    refreshAllData,
    refreshAuthSession,
    settings,
    schoolYears,
    classes,
    weeks,
    weeklyThemes,
    violationTypes,
    activities,
    weeklyResults,
    students,
    violations,
    lessonRecords,
    cleaningRecords,
    participations,
    bonusRecords,
    teachers,
    users,
    staffInvites,
    feedbacks,
    auditLogs,
    importLogs,
    historicalSheetSnapshots,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
