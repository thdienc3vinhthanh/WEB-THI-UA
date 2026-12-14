import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  DEFAULT_31_CLASSES,
  DEFAULT_PUBLIC_SETTINGS,
  DEFAULT_SCHOOL_YEAR_ID,
  DEFAULT_SCHOOL_YEAR_LABEL,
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
  ViolationRecord,
  ViolationType,
  WeeklyResult,
  WeeklyTheme,
} from '../types';
import { emailToKey, getNowISO, makeSafeId } from '../utils/vietnamese';
import { auth, db, handleFirestoreError, OperationType } from './firebase';

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export async function recordAuditLog(params: {
  action: AuditLog['action'];
  collectionName: string;
  documentId: string;
  summary: string;
  beforeData?: Record<string, unknown>;
  afterData?: Record<string, unknown>;
}) {
  const user = auth.currentUser;
  if (!user) return;
  const id = makeSafeId(`audit_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const payload = stripUndefined({
    action: params.action,
    collectionName: params.collectionName.slice(0, 60),
    documentId: params.documentId.slice(0, 128),
    summary: params.summary.slice(0, 300),
    beforeData: params.beforeData,
    afterData: params.afterData,
    actorUid: user.uid,
    actorEmail: (user.email || '').slice(0, 160),
    actorName: (user.displayName || user.email || 'Admin').slice(0, 120),
    createdAt: getNowISO(),
  });
  try {
    await setDoc(doc(db, 'audit_logs', id), payload);
  } catch (err) {
    console.warn('Không thể ghi nhật ký audit:', err);
  }
}

export async function upsertDocument<T extends { id: string }>(
  collectionName: string,
  data: T,
  auditSummary?: string,
  isCreate = false,
  beforeData?: Record<string, unknown>
): Promise<void> {
  const safeId = makeSafeId(data.id);
  const { id: _ignored, ...rest } = data as Record<string, unknown>;
  const payload = stripUndefined({
    ...rest,
    updatedAt: getNowISO(),
  });
  if (isCreate && !payload.createdAt && ['students', 'violations', 'users', 'teacher_feedbacks'].includes(collectionName)) {
    payload.createdAt = getNowISO();
  }
  try {
    await setDoc(doc(db, collectionName, safeId), payload, { merge: false });
    if (auditSummary) {
      await recordAuditLog({
        action: isCreate ? 'create' : 'update',
        collectionName,
        documentId: safeId,
        summary: auditSummary,
        beforeData,
        afterData: payload,
      });
    }
  } catch (error) {
    handleFirestoreError(error, isCreate ? OperationType.CREATE : OperationType.UPDATE, `${collectionName}/${safeId}`);
  }
}

export async function softDeleteDocument(
  collectionName: string,
  id: string,
  summary: string,
  beforeData?: Record<string, unknown>
): Promise<void> {
  const safeId = makeSafeId(id);
  try {
    await updateDoc(doc(db, collectionName, safeId), {
      deleted: true,
      updatedAt: getNowISO(),
    });
    await recordAuditLog({
      action: 'delete',
      collectionName,
      documentId: safeId,
      summary,
      beforeData,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${collectionName}/${safeId}`);
  }
}

export async function restoreDocument(
  collectionName: string,
  id: string,
  summary: string
): Promise<void> {
  const safeId = makeSafeId(id);
  try {
    await updateDoc(doc(db, collectionName, safeId), {
      deleted: false,
      updatedAt: getNowISO(),
    });
    await recordAuditLog({
      action: 'restore',
      collectionName,
      documentId: safeId,
      summary,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${collectionName}/${safeId}`);
  }
}

export async function hardDeleteDocument(collectionName: string, id: string, summary: string): Promise<void> {
  const safeId = makeSafeId(id);
  try {
    await deleteDoc(doc(db, collectionName, safeId));
    await recordAuditLog({
      action: 'delete',
      collectionName,
      documentId: safeId,
      summary: `[Xóa vĩnh viễn] ${summary}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${collectionName}/${safeId}`);
  }
}

export async function saveWeeklyResultsBatch(results: WeeklyResult[], auditSummary?: string): Promise<void> {
  const chunkSize = 400;
  for (let i = 0; i < results.length; i += chunkSize) {
    const batch = writeBatch(db);
    const chunk = results.slice(i, i + chunkSize);
    for (const r of chunk) {
      const safeId = makeSafeId(r.id);
      const { id: _ignored, ...rest } = r as unknown as Record<string, unknown>;
      batch.set(
        doc(db, 'weekly_results', safeId),
        stripUndefined({ ...rest, updatedAt: getNowISO() })
      );
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'weekly_results');
    }
  }
  if (auditSummary) {
    await recordAuditLog({
      action: 'publish',
      collectionName: 'weekly_results',
      documentId: results[0]?.weekId || 'batch',
      summary: auditSummary,
    });
  }
}

export async function saveStudentsBatch(students: Student[]): Promise<void> {
  const chunkSize = 400;
  for (let i = 0; i < students.length; i += chunkSize) {
    const batch = writeBatch(db);
    const chunk = students.slice(i, i + chunkSize);
    for (const s of chunk) {
      const safeId = makeSafeId(s.id);
      const { id: _ignored, ...rest } = s as unknown as Record<string, unknown>;
      batch.set(
        doc(db, 'students', safeId),
        stripUndefined({
          ...rest,
          createdAt: s.createdAt || getNowISO(),
          updatedAt: getNowISO(),
        })
      );
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'students');
    }
  }
}

export async function syncClassStudentCounts(classes: SchoolClass[], students: Student[]): Promise<void> {
  const batch = writeBatch(db);
  let changed = 0;
  for (const cls of classes) {
    const activeCount = students.filter(
      (s) => !s.deleted && s.status === 'active' && s.classId === cls.id
    ).length;
    if (activeCount !== cls.studentCount) {
      batch.update(doc(db, 'classes', cls.id), {
        studentCount: activeCount,
        updatedAt: getNowISO(),
      });
      changed += 1;
    }
  }
  if (changed > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'classes');
    }
  }
}

export async function softDeleteStudentsBatch(
  studentIds: string[],
  summary: string
): Promise<void> {
  if (studentIds.length === 0) return;
  const now = getNowISO();
  const chunkSize = 400;
  for (let i = 0; i < studentIds.length; i += chunkSize) {
    const batch = writeBatch(db);
    const chunk = studentIds.slice(i, i + chunkSize);
    for (const rawId of chunk) {
      const safeId = makeSafeId(rawId);
      batch.update(doc(db, 'students', safeId), {
        deleted: true,
        updatedAt: now,
      });
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'students');
    }
  }
  await recordAuditLog({
    action: 'delete',
    collectionName: 'students',
    documentId: 'batch_students',
    summary,
  });
}

export async function clearClassesDataBatch(params: {
  groups: Array<{ collectionName: string; ids: string[] }>;
  resetCountClassIds: string[];
  summary: string;
}): Promise<number> {
  let deletedCount = 0;
  const chunkSize = 400;

  for (const grp of params.groups) {
    for (let i = 0; i < grp.ids.length; i += chunkSize) {
      const batch = writeBatch(db);
      const chunk = grp.ids.slice(i, i + chunkSize);
      for (const rawId of chunk) {
        const safeId = makeSafeId(rawId);
        batch.delete(doc(db, grp.collectionName, safeId));
        deletedCount += 1;
      }
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, grp.collectionName);
      }
    }
  }

  if (params.resetCountClassIds.length > 0) {
    const now = getNowISO();
    for (let i = 0; i < params.resetCountClassIds.length; i += chunkSize) {
      const batch = writeBatch(db);
      const chunk = params.resetCountClassIds.slice(i, i + chunkSize);
      for (const rawId of chunk) {
        batch.update(doc(db, 'classes', makeSafeId(rawId)), {
          studentCount: 0,
          updatedAt: now,
        });
      }
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, 'classes');
      }
    }
  }

  await recordAuditLog({
    action: 'delete',
    collectionName: 'classes',
    documentId: 'clear_classes_data',
    summary: params.summary,
  });

  return deletedCount;
}

/**
 * Ensures initial data (31 classes, default violation types, school year, Week 15, public config)
 * exists in Firestore when an Admin signs in for the first time.
 * Never overwrites existing user data!
 */
export async function bootstrapSchoolDataIfEmpty(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user) return false;

  try {
    const settingRef = doc(db, 'settings', 'public_config');
    const settingSnap = await getDoc(settingRef);

    // Ensure bootstrap admin marker if matching
    if (user.email === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified) {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      if (!adminSnap.exists()) {
        await setDoc(doc(db, 'admins', user.uid), {
          uid: user.uid,
          email: user.email,
          displayName: user.displayName || 'Quản trị viên Đoàn trường',
          createdAt: getNowISO(),
        });
      }
      const userSnap = await getDoc(doc(db, 'users', user.uid));
      if (!userSnap.exists()) {
        await setDoc(doc(db, 'users', user.uid), {
          uid: user.uid,
          email: user.email,
          displayName: user.displayName || 'Quản trị viên Đoàn trường',
          role: 'admin',
          assignedClassIds: [],
          active: true,
          createdAt: getNowISO(),
          updatedAt: getNowISO(),
        });
      }
    }

    if (settingSnap.exists()) {
      return false; // Already initialized — do not touch!
    }

    const batch = writeBatch(db);

    const { id: _sid, ...settingPayload } = DEFAULT_PUBLIC_SETTINGS;
    batch.set(settingRef, stripUndefined({ ...settingPayload, updatedAt: getNowISO() }));

    batch.set(doc(db, 'school_years', DEFAULT_SCHOOL_YEAR_ID), {
      name: DEFAULT_SCHOOL_YEAR_LABEL,
      startDate: '2026-09-05',
      endDate: '2027-05-31',
      isActive: true,
      createdAt: getNowISO(),
    });

    for (const cls of DEFAULT_31_CLASSES) {
      const { id, ...rest } = cls;
      batch.set(doc(db, 'classes', id), stripUndefined({ ...rest, updatedAt: getNowISO() }));
    }

    for (const vt of DEFAULT_VIOLATION_TYPES) {
      const { id, ...rest } = vt;
      batch.set(doc(db, 'violation_types', id), stripUndefined(rest));
    }

    for (const th of DEFAULT_WEEKLY_THEMES) {
      const { id, ...rest } = th;
      batch.set(doc(db, 'weekly_themes', id), stripUndefined({ ...rest, updatedAt: getNowISO() }));
    }

    const { id: w15Id, ...w15Rest } = DEFAULT_WEEK_15;
    batch.set(doc(db, 'weeks', w15Id), stripUndefined({ ...w15Rest, updatedAt: getNowISO() }));

    await batch.commit();
    await recordAuditLog({
      action: 'create',
      collectionName: 'settings',
      documentId: 'public_config',
      summary: 'Khởi tạo dữ liệu nền tảng 31 lớp, danh mục vi phạm và Tuần 15 cho Trường THPT Vĩnh Thạnh',
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'bootstrap');
  }
}

export async function resolveOrCreateUserAccount(): Promise<UserAccount | null> {
  const user = auth.currentUser;
  if (!user || !user.email || !user.emailVerified) return null;

  try {
    const userDocRef = doc(db, 'users', user.uid);
    const userSnap = await getDoc(userDocRef);
    if (userSnap.exists()) {
      return { id: userSnap.id, ...(userSnap.data() as Omit<UserAccount, 'id'>) };
    }

    // Check if bootstrap admin
    if (user.email === BOOTSTRAP_ADMIN_EMAIL) {
      const account: Omit<UserAccount, 'id'> = {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName || 'Admin Đoàn trường',
        role: 'admin',
        assignedClassIds: [],
        active: true,
        createdAt: getNowISO(),
        updatedAt: getNowISO(),
      };
      await setDoc(userDocRef, account);
      return { id: user.uid, ...account };
    }

    // Check staff_invites/{emailKey}
    const inviteKey = emailToKey(user.email);
    const inviteSnap = await getDoc(doc(db, 'staff_invites', inviteKey));
    if (inviteSnap.exists()) {
      const invite = inviteSnap.data() as Omit<StaffInvite, 'id'>;
      if (invite.active) {
        const account: Omit<UserAccount, 'id'> = {
          uid: user.uid,
          email: user.email,
          displayName: user.displayName || invite.displayName,
          role: invite.role,
          assignedClassIds: invite.assignedClassIds || [],
          active: true,
          createdAt: getNowISO(),
          updatedAt: getNowISO(),
        };
        await setDoc(userDocRef, account);
        return { id: user.uid, ...account };
      }
    }

    return null;
  } catch (error) {
    console.warn('resolveOrCreateUserAccount error:', error);
    return null;
  }
}

export async function fetchCollectionList<T extends { id: string }>(
  collectionName: string,
  constraints: ReturnType<typeof where>[] = [],
  maxDocs = 2000
): Promise<T[]> {
  try {
    const q = query(collection(db, collectionName), ...constraints, limit(maxDocs));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as T);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionName);
  }
}

export async function exportFullDatabaseBackup(): Promise<Record<string, unknown[]>> {
  const collectionsToBackup = [
    'settings',
    'school_years',
    'classes',
    'students',
    'teachers',
    'users',
    'staff_invites',
    'weeks',
    'violation_types',
    'violations',
    'lesson_records',
    'cleaning_records',
    'activities',
    'activity_participation',
    'weekly_themes',
    'bonus_records',
    'weekly_results',
    'teacher_feedbacks',
  ];

  const backup: Record<string, unknown[]> = {};
  for (const colName of collectionsToBackup) {
    const snap = await getDocs(query(collection(db, colName), limit(5000)));
    backup[colName] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  await recordAuditLog({
    action: 'backup',
    collectionName: 'system',
    documentId: 'full_backup',
    summary: 'Sao lưu toàn bộ cơ sở dữ liệu hệ thống',
  });
  return backup;
}

export async function restoreDatabaseFromBackup(backup: Record<string, unknown[]>): Promise<number> {
  const allowedCollections = new Set([
    'settings',
    'school_years',
    'classes',
    'students',
    'teachers',
    'staff_invites',
    'weeks',
    'violation_types',
    'violations',
    'lesson_records',
    'cleaning_records',
    'activities',
    'activity_participation',
    'weekly_themes',
    'bonus_records',
    'weekly_results',
  ]);

  let count = 0;
  for (const [colName, docs] of Object.entries(backup)) {
    if (!allowedCollections.has(colName) || !Array.isArray(docs)) continue;
    for (let i = 0; i < docs.length; i += 350) {
      const batch = writeBatch(db);
      const chunk = docs.slice(i, i + 350);
      for (const rawDoc of chunk) {
        if (!rawDoc || typeof rawDoc !== 'object') continue;
        const { id, ...rest } = rawDoc as Record<string, unknown>;
        if (typeof id !== 'string' || !id) continue;
        batch.set(doc(db, colName, makeSafeId(id)), stripUndefined(rest));
        count += 1;
      }
      await batch.commit();
    }
  }
  await recordAuditLog({
    action: 'restore',
    collectionName: 'system',
    documentId: 'full_restore',
    summary: `Khôi phục ${count} bản ghi từ file sao lưu JSON`,
  });
  return count;
}

export type {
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
  ViolationRecord,
  ViolationType,
  WeeklyResult,
  WeeklyTheme,
};
