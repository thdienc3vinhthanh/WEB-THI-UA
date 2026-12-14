import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, limit, onSnapshot, query, where } from 'firebase/firestore';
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
import { auth, db, handleFirestoreError, OperationType, signOutUser, testConnection } from '../services/firebase';
import { bootstrapSchoolDataIfEmpty, resolveOrCreateUserAccount, syncDefaultWeeklyThemes } from '../services/firestoreService';

interface AppContextValue {
  authReady: boolean;
  firebaseUser: User | null;
  userAccount: UserAccount | null;
  role: UserRole;
  isNormalModeForced: boolean;
  setNormalModeForced: (val: boolean) => void;
  effectiveRole: UserRole;
  assignedClassIds: string[];
  loadingData: boolean;
  toast: { type: 'success' | 'error' | 'info'; message: string } | null;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  logout: () => Promise<void>;
  refreshAllData: () => Promise<void>;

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
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userAccount, setUserAccount] = useState<UserAccount | null>(null);
  const [isNormalModeForced, setNormalModeForced] = useState(false);
  const [loadingData, setLoadingData] = useState(true);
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
  const [violations, setViolations] = useState<ViolationRecord[]>([]);
  const [lessonRecords, setLessonRecords] = useState<LessonRecord[]>([]);
  const [cleaningRecords, setCleaningRecords] = useState<CleaningRecord[]>([]);
  const [participations, setParticipations] = useState<ActivityParticipation[]>([]);
  const [bonusRecords, setBonusRecords] = useState<BonusRecord[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [staffInvites, setStaffInvites] = useState<StaffInvite[]>([]);
  const [feedbacks, setFeedbacks] = useState<TeacherFeedback[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [importLogs, setImportLogs] = useState<ImportLog[]>([]);
  const themesLoadedFromDbRef = useRef(false);
  const autoSyncedThemesRef = useRef(false);
  const hasSettingsInDbRef = useRef(false);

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

  const role: UserRole = useMemo(() => {
    if (!firebaseUser || !firebaseUser.emailVerified) return 'public';
    if (firebaseUser.email === BOOTSTRAP_ADMIN_EMAIL) return 'admin';
    if (userAccount?.active && userAccount.role === 'admin') return 'admin';
    if (userAccount?.active && userAccount.role === 'gvcn') return 'gvcn';
    return 'public';
  }, [firebaseUser, userAccount]);

  const effectiveRole: UserRole = isNormalModeForced ? 'public' : role;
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

  // Subscribe to Public Collections (safe for all users including anonymous Normal Mode)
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
      (err) => console.warn('Settings read warning:', err)
    );

    const unsubYears = onSnapshot(
      query(collection(db, 'school_years'), limit(30)),
      (snap) => {
        if (!snap.empty) {
          setSchoolYears(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SchoolYear, 'id'>) })));
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'school_years')
    );

    const unsubClasses = onSnapshot(
      query(collection(db, 'classes'), limit(60)),
      (snap) => {
        if (!snap.empty) {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SchoolClass, 'id'>) }));
          list.sort((a, b) => (a.order || 99) - (b.order || 99) || a.name.localeCompare(b.name));
          setClasses(list);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'classes')
    );

    const unsubWeeks = onSnapshot(
      query(collection(db, 'weeks'), limit(100)),
      (snap) => {
        if (!snap.empty || hasSettingsInDbRef.current) {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CompetitionWeek, 'id'>) }));
          list.sort((a, b) => a.weekNumber - b.weekNumber);
          setWeeks(list);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'weeks')
    );

    const unsubThemes = onSnapshot(
      query(collection(db, 'weekly_themes'), limit(100)),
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
      (err) => handleFirestoreError(err, OperationType.LIST, 'weekly_themes')
    );

    const unsubVTypes = onSnapshot(
      query(collection(db, 'violation_types'), limit(100)),
      (snap) => {
        if (!snap.empty || hasSettingsInDbRef.current) {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ViolationType, 'id'>) }));
          list.sort((a, b) => (a.order || 99) - (b.order || 99));
          setViolationTypes(list);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'violation_types')
    );

    const unsubActivities = onSnapshot(
      query(collection(db, 'activities'), limit(200)),
      (snap) => {
        setActivities(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Activity, 'id'>) })));
        setLoadingData(false);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'activities')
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
  }, [authReady]);

  // Subscribe to Weekly Results (scoped strictly so public queries ONLY published==true!)
  useEffect(() => {
    if (!authReady) return;
    if (effectiveRole === 'admin') {
      return onSnapshot(
        query(collection(db, 'weekly_results'), limit(3000)),
        (snap) => {
          setWeeklyResults(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WeeklyResult, 'id'>) })));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'weekly_results')
      );
    }

    // Public or GVCN: read published results
    const qPub = query(collection(db, 'weekly_results'), where('published', '==', true), limit(3000));
    return onSnapshot(
      qPub,
      (snap) => {
        setWeeklyResults(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WeeklyResult, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'weekly_results')
    );
  }, [authReady, effectiveRole]);

  // Subscribe to Private Collections ONLY when authenticated as Admin or GVCN (and not forced into Normal Mode)
  useEffect(() => {
    if (!authReady) return;
    if (effectiveRole === 'public') {
      setStudents([]);
      setViolations([]);
      setLessonRecords([]);
      setCleaningRecords([]);
      setParticipations([]);
      setBonusRecords([]);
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

    const buildScopedQuery = (colName: string, maxDocs: number) =>
      isAdm
        ? query(collection(db, colName), limit(maxDocs))
        : query(collection(db, colName), where('classId', 'in', gvcnClasses), limit(maxDocs));

    unsubs.push(
      onSnapshot(
        buildScopedQuery('students', 2500),
        (snap) => setStudents(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Student, 'id'>) }))),
        (err) => handleFirestoreError(err, OperationType.LIST, 'students')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('violations', 6000),
        (snap) => setViolations(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ViolationRecord, 'id'>) }))),
        (err) => handleFirestoreError(err, OperationType.LIST, 'violations')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('lesson_records', 5000),
        (snap) => setLessonRecords(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LessonRecord, 'id'>) }))),
        (err) => handleFirestoreError(err, OperationType.LIST, 'lesson_records')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('cleaning_records', 4000),
        (snap) => setCleaningRecords(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CleaningRecord, 'id'>) }))),
        (err) => handleFirestoreError(err, OperationType.LIST, 'cleaning_records')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('activity_participation', 2000),
        (snap) => setParticipations(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityParticipation, 'id'>) }))),
        (err) => handleFirestoreError(err, OperationType.LIST, 'activity_participation')
      )
    );

    unsubs.push(
      onSnapshot(
        buildScopedQuery('bonus_records', 3000),
        (snap) => setBonusRecords(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BonusRecord, 'id'>) }))),
        (err) => handleFirestoreError(err, OperationType.LIST, 'bonus_records')
      )
    );

    if (uid) {
      const qFeedback = isAdm
        ? query(collection(db, 'teacher_feedbacks'), limit(300))
        : query(collection(db, 'teacher_feedbacks'), where('senderUid', '==', uid), limit(100));
      unsubs.push(
        onSnapshot(
          qFeedback,
          (snap) => setFeedbacks(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TeacherFeedback, 'id'>) }))),
          (err) => handleFirestoreError(err, OperationType.LIST, 'teacher_feedbacks')
        )
      );
    }

    if (isAdm) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'teachers'), limit(200)),
          (snap) => setTeachers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Teacher, 'id'>) }))),
          (err) => handleFirestoreError(err, OperationType.LIST, 'teachers')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'users'), limit(200)),
          (snap) => setUsers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<UserAccount, 'id'>) }))),
          (err) => handleFirestoreError(err, OperationType.LIST, 'users')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'staff_invites'), limit(200)),
          (snap) => setStaffInvites(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StaffInvite, 'id'>) }))),
          (err) => handleFirestoreError(err, OperationType.LIST, 'staff_invites')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'audit_logs'), limit(300)),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }));
            list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
            setAuditLogs(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'audit_logs')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'import_logs'), limit(100)),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ImportLog, 'id'>) }));
            list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
            setImportLogs(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'import_logs')
        )
      );
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, effectiveRole, firebaseUser?.uid, assignedClassIds]);

  const logout = useCallback(async () => {
    await signOutUser();
    setUserAccount(null);
    setNormalModeForced(false);
    showToast('Đã đăng xuất khỏi hệ thống.', 'info');
  }, [showToast]);

  const refreshAllData = useCallback(async () => {
    const snap = await getDoc(doc(db, 'settings', 'public_config'));
    if (snap.exists()) {
      setSettings({ id: snap.id, ...(snap.data() as Omit<SettingPublic, 'id'>) });
    }
    if (effectiveRole === 'admin') {
      const resSnap = await getDocs(query(collection(db, 'weekly_results'), limit(2000)));
      setWeeklyResults(resSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WeeklyResult, 'id'>) })));
    }
  }, [effectiveRole]);

  const value: AppContextValue = {
    authReady,
    firebaseUser,
    userAccount,
    role,
    isNormalModeForced,
    setNormalModeForced,
    effectiveRole,
    assignedClassIds,
    loadingData,
    toast,
    showToast,
    logout,
    refreshAllData,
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
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
