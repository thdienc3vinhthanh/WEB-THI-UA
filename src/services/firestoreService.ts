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
import {
  auth,
  createAuthUserViaSecondaryApp,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';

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

export async function hardDeleteDocumentsBatch(
  collectionName: string,
  ids: string[],
  summary: string
): Promise<void> {
  if (ids.length === 0) return;
  const chunkSize = 400;
  try {
    for (let i = 0; i < ids.length; i += chunkSize) {
      const batch = writeBatch(db);
      const chunk = ids.slice(i, i + chunkSize);
      for (const id of chunk) {
        const safeId = makeSafeId(id);
        batch.delete(doc(db, collectionName, safeId));
      }
      await batch.commit();
    }
    await recordAuditLog({
      action: 'delete',
      collectionName,
      documentId: ids[0],
      summary: `[Xóa hàng loạt ${ids.length} mục] ${summary}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, collectionName);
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
      const { id: _ignored, createdAt, ...rest } = s as unknown as Record<string, unknown>;
      const cleanName = String(s.fullName || '').trim().slice(0, 120);
      const cleanNorm = (String(s.normalizedName || '').trim() || cleanName).slice(0, 120);
      batch.set(
        doc(db, 'students', safeId),
        stripUndefined({
          ...rest,
          studentCode: String(s.studentCode || '').trim().slice(0, 40),
          fullName: cleanName,
          normalizedName: cleanNorm,
          dateOfBirth: String(s.dateOfBirth || '').trim().slice(0, 20),
          classId: makeSafeId(s.classId),
          className: String(s.className || '').trim().slice(0, 20),
          schoolYearId: makeSafeId(s.schoolYearId || 'sy_2026_2027'),
          ...(typeof createdAt === 'string' && createdAt ? { createdAt } : {}),
          updatedAt: getNowISO(),
        }),
        { merge: true }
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

export async function saveAndActivateSchoolYear(params: {
  year: SchoolYear;
  existingYears: SchoolYear[];
  settings: SettingPublic;
  weeks: CompetitionWeek[];
}): Promise<void> {
  const { year, existingYears, settings, weeks } = params;
  const safeYearId = makeSafeId(year.id);
  const batch = writeBatch(db);

  for (const prev of existingYears) {
    if (prev.id !== safeYearId && prev.isActive) {
      batch.set(
        doc(db, 'school_years', makeSafeId(prev.id)),
        stripUndefined({
          name: prev.name,
          startDate: prev.startDate || '',
          endDate: prev.endDate || '',
          isActive: false,
          createdAt: prev.createdAt || getNowISO(),
        })
      );
    }
  }

  batch.set(
    doc(db, 'school_years', safeYearId),
    stripUndefined({
      name: year.name.trim(),
      startDate: year.startDate || '',
      endDate: year.endDate || '',
      isActive: true,
      createdAt: year.createdAt || getNowISO(),
    })
  );

  const matchingWeeks = weeks
    .filter((w) => w.schoolYearId === safeYearId)
    .sort((a, b) => a.weekNumber - b.weekNumber);
  const preferredWeek =
    matchingWeeks.find((w) => w.status === 'in_progress') ||
    matchingWeeks[matchingWeeks.length - 1];

  const { id: _sid, ...settingsRest } = settings as unknown as Record<string, unknown>;
  batch.set(
    doc(db, 'settings', 'public_config'),
    stripUndefined({
      ...settingsRest,
      currentSchoolYearId: safeYearId,
      currentSchoolYearLabel: year.name.trim(),
      activeWeekId: preferredWeek ? preferredWeek.id : '',
      updatedAt: getNowISO(),
    })
  );

  try {
    await batch.commit();
    await recordAuditLog({
      action: 'update',
      collectionName: 'school_years',
      documentId: safeYearId,
      summary: `Chuyển năm học hiện hành sang ${year.name}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `school_years/${safeYearId}`);
  }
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

export async function syncDefaultWeeklyThemes(
  existingWeeks: CompetitionWeek[] = []
): Promise<void> {
  try {
    const batch = writeBatch(db);
    const now = getNowISO();
    const themeTitleMap = new Map<string, string>();

    for (const th of DEFAULT_WEEKLY_THEMES) {
      const { id, ...rest } = th;
      themeTitleMap.set(id, th.title);
      batch.set(
        doc(db, 'weekly_themes', id),
        stripUndefined({
          ...rest,
          deleted: false,
          updatedAt: now,
        })
      );
    }

    for (const wk of existingWeeks) {
      if (wk.status === 'finalized') continue;
      if (wk.themeId && themeTitleMap.has(wk.themeId)) {
        const nextTitle = themeTitleMap.get(wk.themeId)!;
        if (wk.themeName !== nextTitle) {
          batch.update(doc(db, 'weeks', wk.id), {
            themeName: nextTitle.slice(0, 200),
            updatedAt: now,
          });
        }
      }
    }

    await batch.commit();
    await recordAuditLog({
      action: 'update',
      collectionName: 'weekly_themes',
      documentId: 'default_themes',
      summary: 'Cập nhật 4 chủ điểm tuần chuẩn theo quy định mới',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'weekly_themes');
  }
}

export async function resolveOrCreateUserAccount(): Promise<UserAccount | null> {
  const user = auth.currentUser;
  if (!user || !user.email || !user.emailVerified) return null;

  try {
    const userDocRef = doc(db, 'users', user.uid);
    const userSnap = await getDoc(userDocRef);
    if (userSnap.exists()) {
      const existingAccount = {
        id: userSnap.id,
        ...(userSnap.data() as Omit<UserAccount, 'id'>),
      };
      // Ensure admin marker exists for active admins (needed if promoted via invite/admin panel)
      if (existingAccount.role === 'admin' && existingAccount.active) {
        try {
          const adminSnap = await getDoc(doc(db, 'admins', user.uid));
          if (!adminSnap.exists()) {
            await setDoc(doc(db, 'admins', user.uid), {
              uid: user.uid,
              email: user.email.slice(0, 160),
              displayName: (existingAccount.displayName || user.displayName || 'Quản trị viên').slice(0, 120),
              createdAt: getNowISO(),
            });
          }
        } catch {
          // Non-fatal if marker check fails
        }
      }
      return existingAccount;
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

    // Check if admins/{uid} marker already exists
    const adminSnap = await getDoc(doc(db, 'admins', user.uid));
    if (adminSnap.exists()) {
      const marker = adminSnap.data() as { displayName?: string };
      const account: Omit<UserAccount, 'id'> = {
        uid: user.uid,
        email: user.email,
        displayName: (user.displayName || marker.displayName || 'Quản trị viên').slice(0, 120),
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
          displayName: (user.displayName || invite.displayName || user.email).slice(0, 120),
          role: invite.role,
          assignedClassIds: invite.assignedClassIds || [],
          active: true,
          createdAt: getNowISO(),
          updatedAt: getNowISO(),
        };
        await setDoc(userDocRef, account);
        if (invite.role === 'admin') {
          try {
            await setDoc(doc(db, 'admins', user.uid), {
              uid: user.uid,
              email: user.email.slice(0, 160),
              displayName: account.displayName,
              createdAt: getNowISO(),
            });
          } catch {
            // Non-fatal; users/{uid} with role='admin' already grants full admin access
          }
        }
        return { id: user.uid, ...account };
      }
    }

    return null;
  } catch (error) {
    console.warn('resolveOrCreateUserAccount error:', error);
    return null;
  }
}

export async function saveStaffInviteWithUserSync(params: {
  invite: StaffInvite;
  isNew: boolean;
  existingUsers: UserAccount[];
}): Promise<number> {
  const { invite, isNew, existingUsers } = params;
  const key = makeSafeId(invite.id || emailToKey(invite.email));
  const cleanEmail = invite.email.trim().toLowerCase().slice(0, 160);
  const cleanName = invite.displayName.trim().slice(0, 120);
  const cleanClasses = invite.role === 'gvcn' ? (invite.assignedClassIds || []).slice(0, 35) : [];
  const now = getNowISO();

  const batch = writeBatch(db);
  batch.set(doc(db, 'staff_invites', key), {
    email: cleanEmail,
    displayName: cleanName,
    role: invite.role,
    assignedClassIds: cleanClasses,
    active: invite.active,
    updatedAt: now,
  });

  let syncedUsersCount = 0;
  const matchingUsers = existingUsers.filter(
    (u) => u.email.trim().toLowerCase() === cleanEmail && u.email.trim().toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL
  );
  for (const matched of matchingUsers) {
    batch.set(doc(db, 'users', makeSafeId(matched.uid)), {
      uid: matched.uid,
      email: matched.email,
      displayName: cleanName,
      role: invite.role,
      assignedClassIds: cleanClasses,
      active: invite.active,
      createdAt: matched.createdAt || now,
      updatedAt: now,
    });
    const adminRef = doc(db, 'admins', makeSafeId(matched.uid));
    if (invite.role === 'admin' && invite.active) {
      batch.set(adminRef, {
        uid: matched.uid,
        email: matched.email.slice(0, 160),
        displayName: cleanName,
        createdAt: matched.createdAt || now,
      });
    } else {
      batch.delete(adminRef);
    }
    syncedUsersCount += 1;
  }

  try {
    await batch.commit();
    await recordAuditLog({
      action: isNew ? 'create' : 'update',
      collectionName: 'staff_invites',
      documentId: key,
      summary: `${isNew ? 'Cấp quyền' : 'Cập nhật quyền'} ${invite.role.toUpperCase()} cho ${cleanEmail}${syncedUsersCount > 0 ? ' (đã đồng bộ tài khoản đang hoạt động)' : ''}`,
    });
    return syncedUsersCount;
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, `staff_invites/${key}`);
  }
}

export async function provisionUserAccountWithCredentials(params: {
  email: string;
  password: string;
  displayName: string;
  role: 'admin' | 'gvcn';
  assignedClassIds: string[];
}): Promise<{ uid: string; email: string; verificationSent: boolean }> {
  const cleanEmail = params.email.trim().toLowerCase().slice(0, 160);
  const cleanName = params.displayName.trim().slice(0, 120);
  const cleanClasses = params.role === 'gvcn' ? params.assignedClassIds.slice(0, 35) : [];

  const created = await createAuthUserViaSecondaryApp({
    email: cleanEmail,
    password: params.password,
    displayName: cleanName,
  });

  const now = getNowISO();
  const safeUid = makeSafeId(created.uid);
  const inviteKey = makeSafeId(emailToKey(cleanEmail));
  const batch = writeBatch(db);

  batch.set(doc(db, 'staff_invites', inviteKey), {
    email: cleanEmail,
    displayName: cleanName,
    role: params.role,
    assignedClassIds: cleanClasses,
    active: true,
    updatedAt: now,
  });

  batch.set(doc(db, 'users', safeUid), {
    uid: safeUid,
    email: cleanEmail,
    displayName: cleanName,
    role: params.role,
    assignedClassIds: cleanClasses,
    active: true,
    createdAt: now,
    updatedAt: now,
  });

  if (params.role === 'admin') {
    batch.set(doc(db, 'admins', safeUid), {
      uid: safeUid,
      email: cleanEmail,
      displayName: cleanName,
      createdAt: now,
    });
  }

  try {
    await batch.commit();
    await recordAuditLog({
      action: 'create',
      collectionName: 'users',
      documentId: safeUid,
      summary: `Tạo tài khoản đăng nhập ${params.role.toUpperCase()} cho ${cleanEmail}`,
    });
    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${safeUid}`);
  }
}

export async function updateUserAccountAndAdminMarker(params: {
  user: UserAccount;
  updates: {
    displayName: string;
    role: 'admin' | 'gvcn';
    assignedClassIds: string[];
    active: boolean;
  };
  staffInvites: StaffInvite[];
  summary: string;
}): Promise<void> {
  const { user, updates, staffInvites, summary } = params;
  if (user.email.trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) {
    throw new Error('Không thể thay đổi vai trò hoặc khóa tài khoản Admin gốc.');
  }
  const now = getNowISO();
  const safeUid = makeSafeId(user.uid);
  const cleanName = updates.displayName.trim().slice(0, 120) || user.displayName;
  const cleanClasses = updates.role === 'gvcn' ? updates.assignedClassIds.slice(0, 35) : [];

  const batch = writeBatch(db);
  batch.set(doc(db, 'users', safeUid), {
    uid: user.uid,
    email: user.email,
    displayName: cleanName,
    role: updates.role,
    assignedClassIds: cleanClasses,
    active: updates.active,
    createdAt: user.createdAt || now,
    updatedAt: now,
  });

  const adminRef = doc(db, 'admins', safeUid);
  if (updates.role === 'admin' && updates.active) {
    batch.set(adminRef, {
      uid: user.uid,
      email: user.email.slice(0, 160),
      displayName: cleanName,
      createdAt: user.createdAt || now,
    });
  } else {
    batch.delete(adminRef);
  }

  const inviteKey = makeSafeId(emailToKey(user.email));
  const matchedInvite = staffInvites.find(
    (inv) => inv.id === inviteKey || inv.email.trim().toLowerCase() === user.email.trim().toLowerCase()
  );
  if (matchedInvite) {
    batch.set(doc(db, 'staff_invites', makeSafeId(matchedInvite.id)), {
      email: matchedInvite.email,
      displayName: cleanName,
      role: updates.role,
      assignedClassIds: cleanClasses,
      active: updates.active,
      updatedAt: now,
    });
  }

  try {
    await batch.commit();
    await recordAuditLog({
      action: 'update',
      collectionName: 'users',
      documentId: safeUid,
      summary,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${safeUid}`);
  }
}

export async function deleteUserAccountAndAdminMarker(params: {
  user: UserAccount;
  staffInvites: StaffInvite[];
}): Promise<void> {
  const { user, staffInvites } = params;
  if (user.email.trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) {
    throw new Error('Không thể xóa tài khoản Admin gốc.');
  }
  const safeUid = makeSafeId(user.uid);
  const batch = writeBatch(db);
  batch.delete(doc(db, 'users', safeUid));
  batch.delete(doc(db, 'admins', safeUid));

  const inviteKey = makeSafeId(emailToKey(user.email));
  const matchedInvite = staffInvites.find(
    (inv) => inv.id === inviteKey || inv.email.trim().toLowerCase() === user.email.trim().toLowerCase()
  );
  if (matchedInvite) {
    batch.delete(doc(db, 'staff_invites', makeSafeId(matchedInvite.id)));
  }

  try {
    await batch.commit();
    await recordAuditLog({
      action: 'delete',
      collectionName: 'users',
      documentId: safeUid,
      summary: `[Xóa phân quyền] ${user.displayName} (${user.email})`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${safeUid}`);
  }
}

export async function deleteStaffInviteAndCleanup(params: {
  invite: StaffInvite;
  existingUsers: UserAccount[];
}): Promise<void> {
  const { invite, existingUsers } = params;
  const batch = writeBatch(db);
  batch.delete(doc(db, 'staff_invites', makeSafeId(invite.id)));

  const cleanEmail = invite.email.trim().toLowerCase();
  const matchedUsers = existingUsers.filter(
    (u) => u.email.trim().toLowerCase() === cleanEmail && u.email.trim().toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL
  );
  for (const matched of matchedUsers) {
    const safeUid = makeSafeId(matched.uid);
    batch.delete(doc(db, 'users', safeUid));
    batch.delete(doc(db, 'admins', safeUid));
  }

  try {
    await batch.commit();
    await recordAuditLog({
      action: 'delete',
      collectionName: 'staff_invites',
      documentId: makeSafeId(invite.id),
      summary: `[Xóa phân quyền] ${invite.displayName} (${invite.email})`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `staff_invites/${invite.id}`);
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
  const isOwner =
    (auth.currentUser?.email || '').trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  const collectionsToBackup = [
    'settings',
    'school_years',
    'classes',
    'students',
    'teachers',
    ...(isOwner ? ['users', 'staff_invites'] : []),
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
  const isOwner =
    (auth.currentUser?.email || '').trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  const allowedCollections = new Set([
    'settings',
    'school_years',
    'classes',
    'students',
    'teachers',
    ...(isOwner ? ['staff_invites'] : []),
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

export interface HistoricalWriteOp {
  collectionName:
    | 'weeks'
    | 'weekly_results'
    | 'historical_sheet_snapshots'
    | 'violations'
    | 'lesson_records'
    | 'cleaning_records'
    | 'bonus_records'
    | 'teachers'
    | 'classes';
  id: string;
  data: Record<string, unknown>;
}

export interface HistoricalImportProgress {
  completedChunks: number;
  totalChunks: number;
  succeededCount: number;
  skippedCount: number;
  errorCount: number;
  failedChunkIndices: number[];
  batchId: string;
  batchTimestamp: string;
  writtenKeys: string[];
  errors: string[];
}

/**
 * Commits historical Excel records to Firestore in small Spark-compatible chunks (120 writes/batch),
 * supporting progress tracking, retry/resume of only failed chunks, and safe manifest logging for undo.
 */
export async function commitHistoricalImportInChunks(params: {
  ops: HistoricalWriteOp[];
  chunkSize?: number;
  resumeFromState?: {
    batchId: string;
    batchTimestamp: string;
    completedChunkSet: Set<number>;
    writtenKeys: string[];
    succeededCount: number;
    skippedCount: number;
  };
  logMetadata: {
    fileName: string;
    sheetNames: string[];
    schoolYearId: string;
    weekNumbers: number[];
    skippedDuplicates: number;
    pendingConfirmationCount: number;
    importedByUid: string;
    importedByName: string;
    notes?: string;
  };
  onProgress?: (progress: HistoricalImportProgress) => void;
}): Promise<{
  progress: HistoricalImportProgress;
  completedChunkSet: Set<number>;
  importLogSaved: boolean;
}> {
  const chunkSize = params.chunkSize ?? 120;
  const batchId =
    params.resumeFromState?.batchId ||
    makeSafeId(`imp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const batchTimestamp = params.resumeFromState?.batchTimestamp || getNowISO();
  const completedChunkSet = new Set<number>(
    params.resumeFromState ? Array.from(params.resumeFromState.completedChunkSet) : []
  );
  const writtenKeys: string[] = params.resumeFromState
    ? [...params.resumeFromState.writtenKeys]
    : [];

  const chunks: HistoricalWriteOp[][] = [];
  for (let i = 0; i < params.ops.length; i += chunkSize) {
    chunks.push(params.ops.slice(i, i + chunkSize));
  }

  let succeededCount = params.resumeFromState?.succeededCount ?? 0;
  const skippedCount = params.resumeFromState?.skippedCount ?? params.logMetadata.skippedDuplicates;
  let errorCount = 0;
  const failedChunkIndices: number[] = [];
  const errors: string[] = [];

  for (let idx = 0; idx < chunks.length; idx += 1) {
    if (completedChunkSet.has(idx)) continue;
    const chunk = chunks[idx];
    const batch = writeBatch(db);
    const chunkManifestKeys: string[] = [];

    for (const op of chunk) {
      const safeId = makeSafeId(op.id);
      const { id: _ignored, ...rest } = op.data;
      const payload = stripUndefined({
        ...rest,
        updatedAt: batchTimestamp,
      });
      if (op.collectionName === 'violations' && !payload.createdAt) {
        payload.createdAt = batchTimestamp;
      }
      batch.set(doc(db, op.collectionName, safeId), payload, { merge: false });
      if (op.collectionName !== 'classes' && op.collectionName !== 'teachers') {
        chunkManifestKeys.push(`${op.collectionName}:${safeId}`);
      }
    }

    try {
      await batch.commit();
      completedChunkSet.add(idx);
      succeededCount += chunk.length;
      writtenKeys.push(...chunkManifestKeys);
    } catch (err) {
      errorCount += chunk.length;
      failedChunkIndices.push(idx);
      const msg = err instanceof Error ? err.message : 'Lỗi ghi Firestore theo lô';
      errors.push(`Lô #${idx + 1}: ${msg}`);
    }

    params.onProgress?.({
      completedChunks: completedChunkSet.size,
      totalChunks: chunks.length,
      succeededCount,
      skippedCount,
      errorCount,
      failedChunkIndices: [...failedChunkIndices],
      batchId,
      batchTimestamp,
      writtenKeys: [...writtenKeys],
      errors: [...errors],
    });
  }

  const finalProgress: HistoricalImportProgress = {
    completedChunks: completedChunkSet.size,
    totalChunks: chunks.length,
    succeededCount,
    skippedCount,
    errorCount,
    failedChunkIndices,
    batchId,
    batchTimestamp,
    writtenKeys,
    errors,
  };

  let importLogSaved = false;
  if (failedChunkIndices.length === 0) {
    let manifestJson = JSON.stringify(writtenKeys);
    if (manifestJson.length > 780000) {
      // Compact manifest fallback to week/result keys if huge
      const essential = writtenKeys.filter(
        (k) => k.startsWith('weeks:') || k.startsWith('weekly_results:')
      );
      manifestJson = JSON.stringify(essential);
    }

    const logDoc: ImportLog = {
      id: batchId,
      fileName: params.logMetadata.fileName.slice(0, 200),
      importType: 'historical_scores',
      sheetNames: params.logMetadata.sheetNames.slice(0, 40),
      schoolYearId: params.logMetadata.schoolYearId.slice(0, 128),
      weekNumbers: params.logMetadata.weekNumbers.slice(0, 40),
      importedCount: succeededCount,
      skippedDuplicates: skippedCount,
      pendingConfirmationCount: params.logMetadata.pendingConfirmationCount,
      errorCount,
      batchId,
      manifestJson,
      notes: (params.logMetadata.notes || '').slice(0, 500),
      rolledBack: false,
      importedByUid: params.logMetadata.importedByUid,
      importedByName: params.logMetadata.importedByName.slice(0, 120),
      createdAt: batchTimestamp,
    };

    try {
      const { id: logId, ...logRest } = logDoc as unknown as Record<string, unknown>;
      await setDoc(doc(db, 'import_logs', makeSafeId(String(logId))), stripUndefined(logRest));
      await recordAuditLog({
        action: 'import',
        collectionName: 'import_logs',
        documentId: batchId,
        summary: `Nhập Excel lịch sử (${params.logMetadata.fileName}): ${succeededCount} bản ghi, ${params.logMetadata.weekNumbers.length} tuần`,
      });
      importLogSaved = true;
    } catch (err) {
      console.warn('Không thể lưu nhật ký import_logs:', err);
    }
  }

  return { progress: finalProgress, completedChunkSet, importLogSaved };
}

/**
 * Safely rolls back an entire historical import batch without touching Week 15+
 * or any records modified manually after the import timestamp.
 */
export async function rollbackHistoricalImportBatch(log: ImportLog): Promise<{
  deletedCount: number;
  skippedModifiedCount: number;
}> {
  if (!log.manifestJson) {
    throw new Error('Lần nhập này không có danh sách hoàn tác.');
  }
  const keys = JSON.parse(log.manifestJson) as string[];
  const safeDeletableCols = new Set([
    'weeks',
    'weekly_results',
    'historical_sheet_snapshots',
    'violations',
    'lesson_records',
    'cleaning_records',
    'bonus_records',
  ]);

  let deletedCount = 0;
  let skippedModifiedCount = 0;
  const toDelete: Array<{ col: string; id: string }> = [];

  for (const entry of keys) {
    const [col, id] = entry.split(':');
    if (!col || !id || !safeDeletableCols.has(col)) continue;
    // Never touch Week 15+
    if (id.includes('week_15') || id.includes('week_16')) continue;

    try {
      const snap = await getDoc(doc(db, col, id));
      if (!snap.exists()) continue;
      const data = snap.data() as Record<string, unknown>;
      if (log.createdAt && data.updatedAt && String(data.updatedAt) !== log.createdAt) {
        skippedModifiedCount += 1;
        continue;
      }
      toDelete.push({ col, id });
    } catch {
      skippedModifiedCount += 1;
    }
  }

  const chunkSize = 150;
  for (let i = 0; i < toDelete.length; i += chunkSize) {
    const batch = writeBatch(db);
    const chunk = toDelete.slice(i, i + chunkSize);
    for (const item of chunk) {
      batch.delete(doc(db, item.col, item.id));
      deletedCount += 1;
    }
    await batch.commit();
  }

  const { id: logId, ...restLog } = log as unknown as Record<string, unknown>;
  await setDoc(
    doc(db, 'import_logs', makeSafeId(String(logId))),
    stripUndefined({
      ...restLog,
      rolledBack: true,
      rolledBackAt: getNowISO(),
    })
  );

  await recordAuditLog({
    action: 'restore',
    collectionName: 'import_logs',
    documentId: log.id,
    summary: `Hoàn tác lần nhập "${log.fileName}": đã xóa ${deletedCount} bản ghi (giữ ${skippedModifiedCount} bản ghi đã sửa sau nhập)`,
  });

  return { deletedCount, skippedModifiedCount };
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
