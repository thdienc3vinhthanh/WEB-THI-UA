import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ClipboardCheck,
  Edit3,
  RotateCcw,
  Save,
  Search,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { AccessGate } from '../components/AccessGate';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DateInputWithDay } from '../components/DateInputWithDay';
import { useApp } from '../contexts/AppContext';
import { softDeleteDocument, upsertDocument } from '../services/firestoreService';
import {
  BonusRecord,
  GradeLevel,
  LessonRecord,
  SessionTime,
  Student,
  ViolationRecord,
} from '../types';
import {
  addDaysISO,
  buildCompetitionWeekDays,
  findWeekForDate,
  formatDateDDMMYYYY,
  getDayOfWeekNumber,
  getFullDayLabelVN,
  getNowISO,
  getTodayISO_VN,
  makeSafeId,
  matchesVietnameseSearch,
  removeVietnameseTones,
} from '../utils/vietnamese';

type LessonField = 'countA' | 'countB' | 'countC' | 'countD';

interface LessonDraft {
  countA: number;
  countB: number;
  countC: number;
  countD: number;
  notes: string;
}

const EMPTY_LESSON_DRAFT: LessonDraft = {
  countA: 0,
  countB: 0,
  countC: 0,
  countD: 0,
  notes: '',
};

function getDefaultSessionForGrade(grade?: GradeLevel): SessionTime {
  return grade === '10' ? 'afternoon' : 'morning';
}

function calcLessonPenalty(d: Pick<LessonDraft, 'countB' | 'countC' | 'countD'>): number {
  return d.countB * -5 + d.countC * -10 + d.countD * -15;
}

function getLessonInputColorClass(field: LessonField, value: number): string {
  if (!value || value <= 0) {
    return 'bg-white border-slate-300 text-slate-400 font-normal';
  }
  switch (field) {
    case 'countA':
      return 'bg-emerald-50 border-emerald-500 text-emerald-700 font-bold ring-1 ring-emerald-500/25';
    case 'countB':
      return 'bg-amber-50 border-amber-500 text-amber-700 font-bold ring-1 ring-amber-500/25';
    case 'countC':
      return 'bg-red-50 border-red-500 text-red-600 font-bold ring-1 ring-red-500/25';
    case 'countD':
      return 'bg-purple-50 border-purple-500 text-purple-700 font-bold ring-1 ring-purple-500/25';
  }
}

const LESSON_FIELDS: Array<{
  field: LessonField;
  shortLabel: string;
  label: string;
  badgeColor: string;
}> = [
  { field: 'countA', shortLabel: 'Tiết A (0đ)', label: 'Số tiết A (0đ)', badgeColor: 'text-emerald-700' },
  { field: 'countB', shortLabel: 'Tiết B (-5đ)', label: 'Số tiết B (-5đ)', badgeColor: 'text-amber-700' },
  { field: 'countC', shortLabel: 'Tiết C (-10đ)', label: 'Số tiết C (-10đ)', badgeColor: 'text-red-600' },
  { field: 'countD', shortLabel: 'Tiết D (-15đ)', label: 'Số tiết D (-15đ)', badgeColor: 'text-purple-700' },
];

export function ViolationsPage() {
  const {
    effectiveRole,
    assignedClassIds,
    firebaseUser,
    userAccount,
    classes,
    students,
    weeks,
    violationTypes,
    violations,
    lessonRecords,
    bonusRecords,
    settings,
    ensureHistoricalLoaded,
    refreshAllData,
    showToast,
  } = useApp();

  const isAdmin = effectiveRole === 'admin';

  // Top sub-view inside "2. Ghi nhận thi đua"
  const [activeTab, setActiveTab] = useState<'entry' | 'lesson_batch'>('entry');

  // Entry Mode: by_class (fast mobile/desktop) or school_wide (search across school)
  const [entryMode, setEntryMode] = useState<'by_class' | 'school_wide'>('by_class');
  const [batchMultiStudent, setBatchMultiStudent] = useState(true);

  // Step 1-5 Form state (persists Date, Session, Class after save)
  const [date, setDate] = useState(getTodayISO_VN());
  const [gradeSelect, setGradeSelect] = useState<'all' | GradeLevel>('all');
  const [classId, setClassId] = useState(classes[0]?.id || 'class_10A1');
  const [session, setSession] = useState<SessionTime>(() =>
    getDefaultSessionForGrade(classes[0]?.grade || '10')
  );
  const [isOffSession, setIsOffSession] = useState(false);
  const didInitDefaultSessionRef = useRef(false);
  const [classDropdownOpen, setClassDropdownOpen] = useState(false);
  const classDropdownRef = useRef<HTMLDivElement | null>(null);

  const [studentQuery, setStudentQuery] = useState('');
  const [selectedStudents, setSelectedStudents] = useState<Student[]>([]);
  const [selectedVTypeIds, setSelectedVTypeIds] = useState<string[]>([]);
  const [customPointsMap, setCustomPointsMap] = useState<Record<string, number>>({});
  const [count, setCount] = useState(1);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [syncedExistingKey, setSyncedExistingKey] = useState<string | null>(null);
  const [editingOffSessionMode, setEditingOffSessionMode] = useState(false);
  const [pendingDeleteViolationIds, setPendingDeleteViolationIds] = useState<string[]>([]);

  // Inline Lesson Book (Tiết A, B, C, D) state for the currently selected class & date
  const [inlineLesson, setInlineLesson] = useState<LessonDraft>(EMPTY_LESSON_DRAFT);
  const [noSdbChecked, setNoSdbChecked] = useState(false);

  // Batch Lesson Book (31 classes) state for Tab 2
  const [batchLessonDrafts, setBatchLessonDrafts] = useState<Record<string, LessonDraft>>({});
  const [savingBatchLesson, setSavingBatchLesson] = useState(false);

  // Duplicate warning modal & Unsaved changes navigation warning modal
  const [pendingDuplicateConfirm, setPendingDuplicateConfirm] = useState<{
    records: ViolationRecord[];
    deletes: ViolationRecord[];
    warningMessage: string;
  } | null>(null);
  const [pendingUnsavedConfirm, setPendingUnsavedConfirm] = useState<{
    description: string;
    applyAction: () => void;
  } | null>(null);

  // Filters for violation history table
  const [filterDate, setFilterDate] = useState('');
  const [filterWeekId, setFilterWeekId] = useState('all');
  const [filterMonth, setFilterMonth] = useState('');
  const [filterGrade, setFilterGrade] = useState<'all' | GradeLevel>('all');
  const [filterClassId, setFilterClassId] = useState('all');
  const [filterStudentQuery, setFilterStudentQuery] = useState('');
  const [filterVTypeId, setFilterVTypeId] = useState('all');

  // Edit & Delete violation modal
  const [editingRecord, setEditingRecord] = useState<ViolationRecord | null>(null);
  const [editSession, setEditSession] = useState<SessionTime>('morning');
  const [editIsOffSession, setEditIsOffSession] = useState(false);
  const [editCount, setEditCount] = useState(1);
  const [editPointsPerUnit, setEditPointsPerUnit] = useState(-1);
  const [editNotes, setEditNotes] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ViolationRecord | null>(null);

  const [selectedEntryWeekId, setSelectedEntryWeekId] = useState<string>('');

  const sortedWeeks = useMemo(
    () => [...weeks].sort((a, b) => a.weekNumber - b.weekNumber),
    [weeks]
  );

  const detectedWeek = useMemo(() => {
    if (selectedEntryWeekId) {
      const explicit = weeks.find((w) => w.id === selectedEntryWeekId);
      if (explicit) return explicit;
    }
    return findWeekForDate(date, weeks) || sortedWeeks[sortedWeeks.length - 1];
  }, [selectedEntryWeekId, date, weeks, sortedWeeks]);

  useEffect(() => {
    const activeId = settings.activeWeekId || 'week_15';
    const needsHistory =
      (detectedWeek && detectedWeek.id !== activeId) ||
      (filterWeekId !== 'all' && filterWeekId !== activeId) ||
      Boolean(filterDate) ||
      Boolean(filterMonth);
    if (needsHistory) {
      void ensureHistoricalLoaded();
    }
  }, [
    detectedWeek,
    settings.activeWeekId,
    filterWeekId,
    filterDate,
    filterMonth,
    ensureHistoricalLoaded,
  ]);

  const handleSelectEntryWeek = (weekId: string) => {
    setSelectedEntryWeekId(weekId);
    const target = weeks.find((w) => w.id === weekId);
    if (!target) return;
    const isAlreadyInWeek =
      target.activeDays?.includes(date) ||
      (date >= target.startDate && date <= target.endDate);
    if (!isAlreadyInWeek) {
      const nextDate = target.activeDays?.[0] || target.startDate;
      if (nextDate) setDate(nextDate);
    }
  };

  const isWeekLocked = detectedWeek?.status === 'finalized';

  const activeViolationTypes = useMemo(
    () => violationTypes.filter((v) => v.active),
    [violationTypes]
  );

  const weekQuickDays = useMemo(() => {
    let days: string[] = [];
    if (detectedWeek) {
      days =
        detectedWeek.activeDays && detectedWeek.activeDays.length > 0
          ? [...detectedWeek.activeDays]
          : buildCompetitionWeekDays(detectedWeek.startDate, detectedWeek.endDate).activeDays;
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const dow = getDayOfWeekNumber(date);
      const offsetToFri = dow >= 5 ? -(dow - 5) : -(dow + 2);
      const friISO = addDaysISO(date, offsetToFri);
      days = buildCompetitionWeekDays(friISO).activeDays;
    }
    return days.map((iso) => ({
      iso,
      dayUpper: getFullDayLabelVN(iso).toUpperCase(),
      formattedDate: formatDateDDMMYYYY(iso),
      isHoliday: Boolean(detectedWeek?.holidays?.includes(iso)),
    }));
  }, [detectedWeek, date]);

  const filteredClassesForSelect = useMemo(() => {
    const base = isAdmin ? classes : classes.filter((c) => assignedClassIds.includes(c.id));
    if (gradeSelect === 'all') return base;
    return base.filter((c) => c.grade === gradeSelect);
  }, [classes, isAdmin, assignedClassIds, gradeSelect]);

  const currentClass = classes.find((c) => c.id === classId) || filteredClassesForSelect[0];

  const visibleClasses = useMemo(
    () => (isAdmin ? classes : classes.filter((c) => assignedClassIds.includes(c.id))),
    [classes, isAdmin, assignedClassIds]
  );

  // Align initial session with first loaded class grade once classes hydrate
  useEffect(() => {
    if (!didInitDefaultSessionRef.current && currentClass) {
      didInitDefaultSessionRef.current = true;
      setSession(getDefaultSessionForGrade(currentClass.grade));
      setIsOffSession(false);
    }
  }, [currentClass]);

  useEffect(() => {
    if (!classDropdownOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (classDropdownRef.current && !classDropdownRef.current.contains(e.target as Node)) {
        setClassDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setClassDropdownOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [classDropdownOpen]);

  const applyClassDefaultSession = (grade?: GradeLevel) => {
    setSession(getDefaultSessionForGrade(grade));
    setIsOffSession(false);
    setEditingOffSessionMode(false);
  };

  const singleSelectedStudent =
    selectedStudents.length === 1 ? selectedStudents[0] : null;

  const activeSessionForSelected: SessionTime = useMemo(() => {
    if (entryMode === 'school_wide' && singleSelectedStudent) {
      const main = getDefaultSessionForGrade(singleSelectedStudent.grade);
      return isOffSession ? (main === 'morning' ? 'afternoon' : 'morning') : main;
    }
    return session;
  }, [entryMode, singleSelectedStudent, isOffSession, session]);

  const allDayViolationsForSelected = useMemo(() => {
    if (!singleSelectedStudent) return [];
    const normTargetName = removeVietnameseTones(singleSelectedStudent.fullName);
    return violations.filter(
      (v) =>
        !v.deleted &&
        v.date === date &&
        v.classId === singleSelectedStudent.classId &&
        (v.studentId === singleSelectedStudent.id ||
          removeVietnameseTones(v.studentName) === normTargetName)
    );
  }, [singleSelectedStudent, violations, date]);

  const existingViolationsForSelected = useMemo(() => {
    return allDayViolationsForSelected.filter((v) => v.session === activeSessionForSelected);
  }, [allDayViolationsForSelected, activeSessionForSelected]);

  const matchViolationTypeId = (v: ViolationRecord): string => {
    const byId = activeViolationTypes.find((t) => t.id === v.violationTypeId);
    if (byId) return byId.id;
    const norm = removeVietnameseTones(v.violationTypeName || '');
    const byName = activeViolationTypes.find((t) => removeVietnameseTones(t.name) === norm);
    return byName?.id || v.violationTypeId || '';
  };

  // Sync existing violations when selecting 1 student on a date & active session (for edit mode)
  useEffect(() => {
    if (!singleSelectedStudent) {
      if (syncedExistingKey !== null) {
        setSyncedExistingKey(null);
        if (selectedStudents.length === 0) {
          setSelectedVTypeIds([]);
          setCustomPointsMap({});
          setCount(1);
          setNotes('');
          applyClassDefaultSession(currentClass?.grade);
        }
      }
      return;
    }

    // When "Vắng Trái buổi" is checked to add/accumulate another violation, keep user's selection intact
    if (isOffSession && !editingOffSessionMode) {
      return;
    }

    const nextKey = `${date}__${singleSelectedStudent.id}__${activeSessionForSelected}`;
    if (existingViolationsForSelected.length > 0) {
      if (syncedExistingKey === nextKey) return;
      const matchedIds: string[] = [];
      const nextPoints: Record<string, number> = {};
      for (const ev of existingViolationsForSelected) {
        const vtId = matchViolationTypeId(ev);
        if (vtId && activeViolationTypes.some((t) => t.id === vtId)) {
          if (!matchedIds.includes(vtId)) matchedIds.push(vtId);
          nextPoints[vtId] = ev.pointsPerUnit;
        }
      }
      setSelectedVTypeIds(matchedIds);
      setCustomPointsMap(nextPoints);
      setCount(existingViolationsForSelected[0].count || 1);
      const userNote = existingViolationsForSelected.find(
        (ev) => ev.notes && !ev.notes.startsWith('Nguồn:')
      )?.notes;
      setNotes(userNote || '');
      setSyncedExistingKey(nextKey);
    } else if (syncedExistingKey !== null) {
      setSyncedExistingKey(null);
      setSelectedVTypeIds([]);
      setCustomPointsMap({});
      setCount(1);
      setNotes('');
    }
  }, [
    singleSelectedStudent,
    selectedStudents.length,
    date,
    activeSessionForSelected,
    existingViolationsForSelected,
    syncedExistingKey,
    activeViolationTypes,
    currentClass?.grade,
    isOffSession,
    editingOffSessionMode,
  ]);

  // Existing LessonRecord for current class & date
  const existingInlineLessonRecord = useMemo(() => {
    if (!currentClass) return undefined;
    return lessonRecords.find(
      (l) => !l.deleted && l.date === date && l.classId === currentClass.id
    );
  }, [lessonRecords, date, currentClass]);

  // Existing "Không nộp SĐB" (-10đ daily_adjustment) record for current class & date
  const existingNoSdbRecord = useMemo(() => {
    if (!currentClass) return undefined;
    const expectedId = makeSafeId(`nosdb_${date}_${currentClass.id}`);
    return bonusRecords.find(
      (b) =>
        !b.deleted &&
        b.category === 'daily_adjustment' &&
        b.date === date &&
        b.classId === currentClass.id &&
        (b.id === expectedId || removeVietnameseTones(b.reason || '').includes('khong nop sdb'))
    );
  }, [bonusRecords, date, currentClass]);

  // Sync inline lesson draft whenever date, currentClass, or saved lessonRecord changes
  useEffect(() => {
    setInlineLesson({
      countA: existingInlineLessonRecord?.countA ?? 0,
      countB: existingInlineLessonRecord?.countB ?? 0,
      countC: existingInlineLessonRecord?.countC ?? 0,
      countD: existingInlineLessonRecord?.countD ?? 0,
      notes: existingInlineLessonRecord?.notes ?? '',
    });
  }, [existingInlineLessonRecord, date, currentClass?.id]);

  // Sync "Không nộp SĐB" checkbox whenever date, currentClass, or saved record changes
  useEffect(() => {
    setNoSdbChecked(Boolean(existingNoSdbRecord));
  }, [existingNoSdbRecord, date, currentClass?.id]);

  // Sync batch 31-class lesson drafts for Tab 2
  useEffect(() => {
    const next: Record<string, LessonDraft> = {};
    for (const cls of visibleClasses) {
      const existing = lessonRecords.find(
        (l) => !l.deleted && l.date === date && l.classId === cls.id
      );
      next[cls.id] = {
        countA: existing?.countA ?? 0,
        countB: existing?.countB ?? 0,
        countC: existing?.countC ?? 0,
        countD: existing?.countD ?? 0,
        notes: existing?.notes ?? '',
      };
    }
    setBatchLessonDrafts(next);
  }, [date, visibleClasses, lessonRecords]);

  const isInlineLessonDirty = useMemo(() => {
    const baseA = existingInlineLessonRecord?.countA ?? 0;
    const baseB = existingInlineLessonRecord?.countB ?? 0;
    const baseC = existingInlineLessonRecord?.countC ?? 0;
    const baseD = existingInlineLessonRecord?.countD ?? 0;
    const baseNotes = existingInlineLessonRecord?.notes ?? '';
    return (
      inlineLesson.countA !== baseA ||
      inlineLesson.countB !== baseB ||
      inlineLesson.countC !== baseC ||
      inlineLesson.countD !== baseD ||
      inlineLesson.notes.trim() !== baseNotes.trim()
    );
  }, [inlineLesson, existingInlineLessonRecord]);

  const hasAnyInlineLessonData =
    inlineLesson.countA > 0 ||
    inlineLesson.countB > 0 ||
    inlineLesson.countC > 0 ||
    inlineLesson.countD > 0 ||
    inlineLesson.notes.trim() !== '';

  const isNoSdbDirty = noSdbChecked !== Boolean(existingNoSdbRecord);
  const inlineLessonPenalty = calcLessonPenalty(inlineLesson);
  const totalInlineSdbDisplayPenalty = inlineLessonPenalty + (noSdbChecked ? -10 : 0);

  const classIdsWithLessonA = useMemo(() => {
    const set = new Set<string>();
    for (const l of lessonRecords) {
      if (!l.deleted && l.date === date && l.countA > 0) {
        set.add(l.classId);
      }
    }
    return set;
  }, [lessonRecords, date]);

  const doesClassHaveLessonA = (cid?: string) => {
    if (!cid) return false;
    if (cid === currentClass?.id) return inlineLesson.countA > 0;
    return classIdsWithLessonA.has(cid);
  };

  const doesClassHaveLessonAOnDate = (cid?: string, isoDate?: string) => {
    if (!cid || !isoDate) return false;
    if (cid === currentClass?.id && isoDate === date) {
      return inlineLesson.countA > 0;
    }
    return lessonRecords.some(
      (l) => !l.deleted && l.classId === cid && l.date === isoDate && l.countA > 0
    );
  };

  const studentDateViolationSummary = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const v of violations) {
      if (v.deleted || v.date !== date) continue;
      const key = v.studentId
        ? v.studentId
        : `${v.classId}__${removeVietnameseTones(v.studentName)}`;
      const arr = map.get(key) || [];
      const sessionTag = v.session === 'morning' ? 'Sáng' : 'Chiều';
      arr.push(
        v.isOffSession
          ? `${v.violationTypeName} (${sessionTag} · Trái buổi)`
          : `${v.violationTypeName} (${sessionTag})`
      );
      map.set(key, arr);
    }
    return map;
  }, [violations, date]);

  // Students who already have any of the currently selected Step 4 violation(s) on the selected date
  const recordedStudentsForSelectedTypes = useMemo(() => {
    if (selectedVTypeIds.length === 0) return [];
    const selectedVtSet = new Set(selectedVTypeIds);
    const activeStudents = students.filter((s) => !s.deleted);

    const grouped = new Map<string, { student: Student; records: ViolationRecord[] }>();

    for (const v of violations) {
      if (v.deleted || v.date !== date) continue;
      if (entryMode === 'by_class' && currentClass?.id && v.classId !== currentClass.id) {
        continue;
      }
      const byId = activeViolationTypes.find((t) => t.id === v.violationTypeId);
      const norm = removeVietnameseTones(v.violationTypeName || '');
      const byName = activeViolationTypes.find((t) => removeVietnameseTones(t.name) === norm);
      const resolvedVtId = byId?.id || byName?.id || v.violationTypeId || '';
      if (!selectedVtSet.has(resolvedVtId)) continue;

      const matchedStu =
        (v.studentId && activeStudents.find((s) => s.id === v.studentId)) ||
        activeStudents.find(
          (s) =>
            s.classId === v.classId &&
            removeVietnameseTones(s.fullName) === removeVietnameseTones(v.studentName)
        );

      const resolvedStudent: Student = matchedStu || {
        id: v.studentId || `${v.classId}__${removeVietnameseTones(v.studentName)}`,
        studentCode: v.studentCode || '',
        fullName: v.studentName,
        normalizedName: removeVietnameseTones(v.studentName),
        classId: v.classId,
        className: v.className,
        grade: v.grade,
        schoolYearId: '',
        status: 'active',
        deleted: false,
      };

      const existingGroup = grouped.get(resolvedStudent.id);
      if (existingGroup) {
        existingGroup.records.push(v);
      } else {
        grouped.set(resolvedStudent.id, { student: resolvedStudent, records: [v] });
      }
    }

    return Array.from(grouped.values()).sort((a, b) =>
      a.student.fullName.localeCompare(b.student.fullName, 'vi')
    );
  }, [
    selectedVTypeIds,
    violations,
    date,
    entryMode,
    currentClass?.id,
    students,
    activeViolationTypes,
  ]);

  useEffect(() => {
    const visibleRecordIds = new Set(
      recordedStudentsForSelectedTypes.flatMap((item) => item.records.map((r) => r.id))
    );
    setPendingDeleteViolationIds((prev) => {
      const next = prev.filter((id) => visibleRecordIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [recordedStudentsForSelectedTypes]);

  const pendingDeleteRecords = useMemo(
    () =>
      violations.filter(
        (v) => !v.deleted && pendingDeleteViolationIds.includes(v.id)
      ),
    [violations, pendingDeleteViolationIds]
  );

  const togglePendingDeleteRecord = (recordId: string) => {
    setPendingDeleteViolationIds((prev) =>
      prev.includes(recordId) ? prev.filter((id) => id !== recordId) : [...prev, recordId]
    );
  };

  // Student candidates based on entryMode
  const candidateStudents = useMemo(() => {
    const activeStudents = students.filter((s) => !s.deleted && s.status === 'active');
    if (entryMode === 'by_class') {
      return activeStudents
        .filter((s) => s.classId === currentClass?.id)
        .filter((s) => matchesVietnameseSearch(`${s.fullName} ${s.studentCode}`, studentQuery))
        .sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi'));
    }
    if (!studentQuery.trim()) return [];
    return activeStudents
      .filter((s) =>
        matchesVietnameseSearch(`${s.fullName} ${s.studentCode} ${s.className}`, studentQuery)
      )
      .slice(0, 20);
  }, [students, entryMode, currentClass?.id, studentQuery]);

  // Duplicate name lookup inside candidate list
  const sameNameCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of students.filter((st) => !st.deleted)) {
      const key = `${s.classId}_${removeVietnameseTones(s.fullName)}`;
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [students]);

  const addStudentSelection = (stu: Student) => {
    if (entryMode === 'school_wide' && selectedStudents.length === 0) {
      setClassId(stu.classId);
      const mainSess = getDefaultSessionForGrade(stu.grade);
      setSession(isOffSession ? (mainSess === 'morning' ? 'afternoon' : 'morning') : mainSess);
    }
    if (!batchMultiStudent) {
      setSelectedStudents([stu]);
      return;
    }
    setSelectedStudents((prev) => (prev.some((x) => x.id === stu.id) ? prev : [...prev, stu]));
  };

  const removeStudentSelection = (studentId: string) => {
    setSelectedStudents((prev) => prev.filter((x) => x.id !== studentId));
  };

  const handleToggleOffSession = () => {
    const mainSession = getDefaultSessionForGrade(
      singleSelectedStudent?.grade || currentClass?.grade
    );
    const oppositeSession: SessionTime = mainSession === 'morning' ? 'afternoon' : 'morning';
    const nextOff = !isOffSession;
    setEditingOffSessionMode(false);
    setIsOffSession(nextOff);
    setSession(nextOff ? oppositeSession : mainSession);
  };

  const toggleViolationType = (vtId: string) => {
    setSelectedVTypeIds((prev) =>
      prev.includes(vtId) ? prev.filter((x) => x !== vtId) : [...prev, vtId]
    );
  };

  const getPointsForType = (vtId: string): number => {
    if (customPointsMap[vtId] !== undefined) return customPointsMap[vtId];
    const vt = activeViolationTypes.find((t) => t.id === vtId);
    return vt ? vt.defaultPoints : 0;
  };

  const totalPreviewPoints = useMemo(() => {
    if (selectedStudents.length === 0) return 0;
    const perStudent = selectedVTypeIds.reduce(
      (sum, vtId) => sum + getPointsForType(vtId) * count,
      0
    );
    return perStudent * selectedStudents.length;
  }, [selectedStudents.length, selectedVTypeIds, customPointsMap, count, activeViolationTypes]);

  const existingDayPointsForSelected = useMemo(() => {
    if (selectedStudents.length === 0) return 0;
    let sum = 0;
    for (const stu of selectedStudents) {
      const normName = removeVietnameseTones(stu.fullName);
      for (const v of violations) {
        if (
          !v.deleted &&
          v.date === date &&
          v.classId === stu.classId &&
          (v.studentId === stu.id || removeVietnameseTones(v.studentName) === normName)
        ) {
          sum += v.totalPoints || 0;
        }
      }
    }
    return sum;
  }, [selectedStudents, violations, date]);

  const isUpdateExistingMode = Boolean(
    singleSelectedStudent &&
      existingViolationsForSelected.length > 0 &&
      (!isOffSession || editingOffSessionMode)
  );

  const isExistingViolationModified = useMemo(() => {
    if (!isUpdateExistingMode || !singleSelectedStudent) return false;
    const savedTypeIds = Array.from(
      new Set(
        existingViolationsForSelected
          .map((ev) => matchViolationTypeId(ev))
          .filter((id) => Boolean(id && activeViolationTypes.some((t) => t.id === id)))
      )
    );
    const sameTypes =
      selectedVTypeIds.length === savedTypeIds.length &&
      selectedVTypeIds.every((id) => savedTypeIds.includes(id));
    if (!sameTypes) return true;

    const savedCount = existingViolationsForSelected[0]?.count || 1;
    if (count !== savedCount) return true;

    const savedNote = (
      existingViolationsForSelected.find((ev) => ev.notes && !ev.notes.startsWith('Nguồn:'))
        ?.notes || ''
    ).trim();
    if (notes.trim() !== savedNote) return true;

    for (const vtId of selectedVTypeIds) {
      const ev = existingViolationsForSelected.find((item) => matchViolationTypeId(item) === vtId);
      if (ev && getPointsForType(vtId) !== ev.pointsPerUnit) return true;
    }
    return false;
  }, [
    isUpdateExistingMode,
    singleSelectedStudent,
    existingViolationsForSelected,
    selectedVTypeIds,
    count,
    notes,
    customPointsMap,
    activeViolationTypes,
  ]);

  const hasUnsavedViolationDraft = useMemo(() => {
    if (isInlineLessonDirty || isNoSdbDirty) return true;
    if (pendingDeleteRecords.length > 0) return true;
    if (selectedStudents.length === 0 && selectedVTypeIds.length === 0) return false;
    if (isUpdateExistingMode) {
      return isExistingViolationModified;
    }
    return selectedStudents.length > 0;
  }, [
    isInlineLessonDirty,
    isNoSdbDirty,
    pendingDeleteRecords.length,
    selectedStudents.length,
    selectedVTypeIds.length,
    isUpdateExistingMode,
    isExistingViolationModified,
  ]);

  const isBatchLessonDirty = useMemo(() => {
    for (const cls of visibleClasses) {
      const d = batchLessonDrafts[cls.id];
      if (!d) continue;
      const existing = lessonRecords.find(
        (l) => !l.deleted && l.date === date && l.classId === cls.id
      );
      if (
        d.countA !== (existing?.countA ?? 0) ||
        d.countB !== (existing?.countB ?? 0) ||
        d.countC !== (existing?.countC ?? 0) ||
        d.countD !== (existing?.countD ?? 0) ||
        d.notes.trim() !== (existing?.notes ?? '').trim()
      ) {
        return true;
      }
    }
    return false;
  }, [visibleClasses, batchLessonDrafts, lessonRecords, date]);

  const guardUnsavedNavigation = (targetLabel: string, action: () => void) => {
    const isDirty = activeTab === 'entry' ? hasUnsavedViolationDraft : isBatchLessonDirty;
    if (!isDirty) {
      action();
      return;
    }
    const parts: string[] = [];
    if (activeTab === 'lesson_batch') {
      parts.push(`Bảng Sổ đầu bài ngày ${formatDateDDMMYYYY(date)} đang có thay đổi chưa lưu`);
    } else {
      if (pendingDeleteRecords.length > 0) {
        parts.push(`đã đánh dấu xóa ${pendingDeleteRecords.length} lỗi vi phạm`);
      }
      if (selectedStudents.length > 0 && (!isUpdateExistingMode || isExistingViolationModified)) {
        parts.push(`đã chọn ${selectedStudents.length} học sinh`);
      }
      if (selectedVTypeIds.length > 0 && (!isUpdateExistingMode || isExistingViolationModified)) {
        parts.push(`đã chọn ${selectedVTypeIds.length} nội dung vi phạm`);
      }
      if (isInlineLessonDirty) {
        parts.push(
          `đã nhập Sổ đầu bài lớp ${currentClass?.name || ''} (Tiết A:${inlineLesson.countA}, B:${inlineLesson.countB}, C:${inlineLesson.countC}, D:${inlineLesson.countD})`
        );
      }
      if (isNoSdbDirty) {
        parts.push(noSdbChecked ? 'đã tích KHÔNG NỘP SĐB' : 'đã bỏ tích KHÔNG NỘP SĐB');
      }
    }
    setPendingUnsavedConfirm({
      description: `Bạn chưa lưu thay đổi (${parts.join(', ')}). Vui lòng bấm Lưu dữ liệu trước khi ${targetLabel}.`,
      applyAction: action,
    });
  };

  const discardAndApplyNavigation = () => {
    if (!pendingUnsavedConfirm) return;
    const act = pendingUnsavedConfirm.applyAction;
    setPendingUnsavedConfirm(null);
    setSelectedStudents([]);
    setPendingDeleteViolationIds([]);
    setStudentQuery('');
    setSelectedVTypeIds([]);
    setCustomPointsMap({});
    setCount(1);
    setNotes('');
    setSyncedExistingKey(null);
    setEditingOffSessionMode(false);
    setIsOffSession(false);
    setInlineLesson({
      countA: existingInlineLessonRecord?.countA ?? 0,
      countB: existingInlineLessonRecord?.countB ?? 0,
      countC: existingInlineLessonRecord?.countC ?? 0,
      countD: existingInlineLessonRecord?.countD ?? 0,
      notes: existingInlineLessonRecord?.notes ?? '',
    });
    setNoSdbChecked(Boolean(existingNoSdbRecord));
    const resetBatch: Record<string, LessonDraft> = {};
    for (const cls of visibleClasses) {
      const existing = lessonRecords.find(
        (l) => !l.deleted && l.date === date && l.classId === cls.id
      );
      resetBatch[cls.id] = {
        countA: existing?.countA ?? 0,
        countB: existing?.countB ?? 0,
        countC: existing?.countC ?? 0,
        countD: existing?.countD ?? 0,
        notes: existing?.notes ?? '',
      };
    }
    setBatchLessonDrafts(resetBatch);
    act();
  };

  const saveInlineLessonIfNeeded = async (force = false): Promise<boolean> => {
    if (!isAdmin || !firebaseUser || !detectedWeek || !currentClass) return false;
    if (!force && !isInlineLessonDirty) return false;
    if (!hasAnyInlineLessonData && !existingInlineLessonRecord) return false;

    const recId =
      existingInlineLessonRecord?.id || makeSafeId(`lb_${date}_${currentClass.id}`);
    const payload: LessonRecord = {
      id: recId,
      date,
      weekId: detectedWeek.id,
      classId: currentClass.id,
      className: currentClass.name,
      grade: currentClass.grade,
      countA: Math.max(0, Number(inlineLesson.countA) || 0),
      countB: Math.max(0, Number(inlineLesson.countB) || 0),
      countC: Math.max(0, Number(inlineLesson.countC) || 0),
      countD: Math.max(0, Number(inlineLesson.countD) || 0),
      totalPenalty: calcLessonPenalty(inlineLesson),
      notes: inlineLesson.notes.trim(),
      recordedByUid: firebaseUser.uid,
      deleted: false,
    };
    await upsertDocument(
      'lesson_records',
      payload,
      `Lưu sổ đầu bài lớp ${currentClass.name} ngày ${formatDateDDMMYYYY(date)} (A:${payload.countA}, B:${payload.countB}, C:${payload.countC}, D:${payload.countD})`,
      !existingInlineLessonRecord,
      existingInlineLessonRecord as unknown as Record<string, unknown> | undefined
    );
    return true;
  };

  const saveInlineNoSdbIfNeeded = async (force = false): Promise<boolean> => {
    if (!isAdmin || !firebaseUser || !detectedWeek || !currentClass) return false;
    if (!force && !isNoSdbDirty) return false;

    if (noSdbChecked) {
      const recId = existingNoSdbRecord?.id || makeSafeId(`nosdb_${date}_${currentClass.id}`);
      const payload: BonusRecord = {
        id: recId,
        weekId: detectedWeek.id,
        classId: currentClass.id,
        className: currentClass.name,
        grade: currentClass.grade,
        category: 'daily_adjustment',
        date,
        points: -10,
        reason: 'Không nộp SĐB',
        recordedByUid: firebaseUser.uid,
        deleted: false,
      };
      await upsertDocument(
        'bonus_records',
        payload,
        `Ghi nhận Không nộp SĐB lớp ${currentClass.name} ngày ${formatDateDDMMYYYY(date)} (-10đ)`,
        !existingNoSdbRecord,
        existingNoSdbRecord as unknown as Record<string, unknown> | undefined
      );
      return true;
    } else if (existingNoSdbRecord) {
      await softDeleteDocument(
        'bonus_records',
        existingNoSdbRecord.id,
        `Bỏ ghi nhận Không nộp SĐB lớp ${currentClass.name} ngày ${formatDateDDMMYYYY(date)}`,
        existingNoSdbRecord as unknown as Record<string, unknown>
      );
      return true;
    }
    return false;
  };

  const handleSaveBatchLessonAll = async () => {
    if (!isAdmin || !firebaseUser || !detectedWeek) return;
    if (isWeekLocked) {
      showToast(`${detectedWeek.name} đã khóa. Vui lòng mở khóa trước khi chỉnh sửa.`, 'error');
      return;
    }

    setSavingBatchLesson(true);
    try {
      let savedCount = 0;
      for (const cls of visibleClasses) {
        const d = batchLessonDrafts[cls.id];
        if (!d) continue;
        const hasAnyData =
          d.countA > 0 || d.countB > 0 || d.countC > 0 || d.countD > 0 || d.notes.trim() !== '';
        const existing = lessonRecords.find(
          (l) => !l.deleted && l.date === date && l.classId === cls.id
        );
        if (!hasAnyData && !existing) continue;

        const recId = existing?.id || makeSafeId(`lb_${date}_${cls.id}`);
        const payload: LessonRecord = {
          id: recId,
          date,
          weekId: detectedWeek.id,
          classId: cls.id,
          className: cls.name,
          grade: cls.grade,
          countA: Math.max(0, Number(d.countA) || 0),
          countB: Math.max(0, Number(d.countB) || 0),
          countC: Math.max(0, Number(d.countC) || 0),
          countD: Math.max(0, Number(d.countD) || 0),
          totalPenalty: calcLessonPenalty(d),
          notes: d.notes.trim(),
          recordedByUid: firebaseUser.uid,
          deleted: false,
        };
        await upsertDocument('lesson_records', payload, undefined, !existing);
        savedCount += 1;
      }
      showToast(`Đã lưu sổ đầu bài ngày ${formatDateDDMMYYYY(date)} (${savedCount} lớp).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khi lưu sổ đầu bài.', 'error');
    } finally {
      setSavingBatchLesson(false);
    }
  };

  const executeSaveRecords = async (
    records: ViolationRecord[],
    deletes: ViolationRecord[] = pendingDeleteRecords
  ) => {
    setSaving(true);
    try {
      let deletedCount = 0;
      for (const delRec of deletes) {
        await softDeleteDocument(
          'violations',
          delRec.id,
          `Xóa vi phạm "${delRec.violationTypeName}" của ${delRec.studentName} (${delRec.className}) ngày ${formatDateDDMMYYYY(delRec.date)}`,
          delRec as unknown as Record<string, unknown>
        );
        deletedCount += 1;
      }
      for (const rec of records) {
        await upsertDocument(
          'violations',
          rec,
          `Ghi nhận vi phạm: ${rec.studentName} (${rec.className}) - ${rec.violationTypeName} (${rec.totalPoints}đ)`,
          true
        );
      }
      const lessonSaved = await saveInlineLessonIfNeeded(false);
      const noSdbSaved = await saveInlineNoSdbIfNeeded(false);
      if (detectedWeek && detectedWeek.id !== (settings.activeWeekId || 'week_15')) {
        await refreshAllData();
      }
      const summaryParts: string[] = [];
      if (records.length > 0) summaryParts.push(`lưu ${records.length} lỗi mới`);
      if (deletedCount > 0) summaryParts.push(`xóa ${deletedCount} lỗi`);
      if (lessonSaved || noSdbSaved) summaryParts.push(`lưu Sổ đầu bài lớp ${currentClass?.name || ''}`);
      showToast(
        summaryParts.length > 0
          ? `Đã ${summaryParts.join(', ')} thành công!`
          : 'Đã lưu thay đổi thành công!'
      );
      setSelectedStudents([]);
      setPendingDeleteViolationIds([]);
      setStudentQuery('');
      setCount(1);
      setNotes('');
      setCustomPointsMap({});
      setSyncedExistingKey(null);
      setSelectedVTypeIds([]);
      applyClassDefaultSession(currentClass?.grade);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khi lưu vi phạm.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitViolation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !firebaseUser) return;
    if (isWeekLocked) {
      showToast(
        `${detectedWeek?.name} đang ở trạng thái Đã tổng kết và khóa. Vui lòng mở khóa tuần trong Cài đặt nếu cần điều chỉnh.`,
        'error'
      );
      return;
    }
    if (!detectedWeek) {
      showToast('Chưa xác định được tuần thi đua cho ngày đã chọn.', 'error');
      return;
    }
    if (selectedStudents.length === 0) {
      if (pendingDeleteRecords.length > 0) {
        await executeSaveRecords([], pendingDeleteRecords);
        return;
      }
      if ((isInlineLessonDirty || isNoSdbDirty) && currentClass) {
        setSaving(true);
        try {
          const savedLesson = await saveInlineLessonIfNeeded(false);
          const savedNoSdb = await saveInlineNoSdbIfNeeded(false);
          if (detectedWeek.id !== (settings.activeWeekId || 'week_15')) {
            await refreshAllData();
          }
          if (savedLesson || savedNoSdb) {
            showToast(
              `Đã lưu Sổ đầu bài lớp ${currentClass.name} ngày ${formatDateDDMMYYYY(date)}${
                noSdbChecked ? ' (Không nộp SĐB -10đ)' : ''
              }.`
            );
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Lỗi khi lưu sổ đầu bài.', 'error');
        } finally {
          setSaving(false);
        }
        return;
      }
      showToast('Vui lòng chọn ít nhất một học sinh hoặc nhập Sổ đầu bài.', 'error');
      return;
    }

    // If editing/removing existing violations for a single student on this date
    if (isUpdateExistingMode && singleSelectedStudent) {
      setSaving(true);
      try {
        const selectedSet = new Set(selectedVTypeIds);
        const existingByTypeId = new Map<string, ViolationRecord[]>();
        const recordsToSoftDelete: ViolationRecord[] = [];

        for (const ev of existingViolationsForSelected) {
          const matchedId = matchViolationTypeId(ev);
          const isRenderedType = Boolean(
            matchedId && activeViolationTypes.some((t) => t.id === matchedId)
          );
          if (isRenderedType && !selectedSet.has(matchedId)) {
            recordsToSoftDelete.push(ev);
          } else if (isRenderedType) {
            const arr = existingByTypeId.get(matchedId) || [];
            arr.push(ev);
            existingByTypeId.set(matchedId, arr);
          }
        }

        let deletedCount = 0;
        let updatedCount = 0;
        let createdCount = 0;
        const deletedIdSet = new Set<string>();

        for (const ev of recordsToSoftDelete) {
          await softDeleteDocument(
            'violations',
            ev.id,
            `Xóa vi phạm cũ "${ev.violationTypeName}" của ${ev.studentName} (${ev.className}) ngày ${formatDateDDMMYYYY(ev.date)}`,
            ev as unknown as Record<string, unknown>
          );
          deletedIdSet.add(ev.id);
          deletedCount += 1;
        }
        for (const delRec of pendingDeleteRecords) {
          if (deletedIdSet.has(delRec.id)) continue;
          await softDeleteDocument(
            'violations',
            delRec.id,
            `Xóa vi phạm "${delRec.violationTypeName}" của ${delRec.studentName} (${delRec.className}) ngày ${formatDateDDMMYYYY(delRec.date)}`,
            delRec as unknown as Record<string, unknown>
          );
          deletedIdSet.add(delRec.id);
          deletedCount += 1;
        }

        const trimmedNote = notes.trim();
        for (const vtId of selectedVTypeIds) {
          const vt = activeViolationTypes.find((t) => t.id === vtId);
          if (!vt) continue;
          const ptsPerUnit = getPointsForType(vtId);
          const totalPts = ptsPerUnit * count;
          const existingList = existingByTypeId.get(vtId) || [];

          if (existingList.length > 0) {
            const primary = existingList[0];
            const cleanExistingNote = (primary.notes || '').startsWith('Nguồn:')
              ? ''
              : primary.notes || '';
            if (
              primary.count !== count ||
              primary.pointsPerUnit !== ptsPerUnit ||
              cleanExistingNote !== trimmedNote ||
              primary.session !== session ||
              Boolean(primary.isOffSession) !== isOffSession
            ) {
              const updatedRec: ViolationRecord = {
                ...primary,
                session,
                isOffSession,
                count,
                pointsPerUnit: ptsPerUnit,
                totalPoints: totalPts,
                notes: trimmedNote,
              };
              await upsertDocument(
                'violations',
                updatedRec,
                `Cập nhật vi phạm: ${updatedRec.studentName} (${updatedRec.className}) - ${updatedRec.violationTypeName} (${updatedRec.totalPoints}đ)`,
                false,
                primary as unknown as Record<string, unknown>
              );
              updatedCount += 1;
            }
          } else {
            const newRec: ViolationRecord = {
              id: makeSafeId(`viol_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
              date,
              weekId: detectedWeek.id,
              session,
              isOffSession,
              grade: singleSelectedStudent.grade,
              classId: singleSelectedStudent.classId,
              className: singleSelectedStudent.className,
              studentId: singleSelectedStudent.id,
              studentCode: singleSelectedStudent.studentCode,
              studentName: singleSelectedStudent.fullName,
              violationTypeId: vt.id,
              violationTypeName: vt.name,
              count,
              pointsPerUnit: ptsPerUnit,
              totalPoints: totalPts,
              notes: trimmedNote,
              recordedByUid: firebaseUser.uid,
              recordedByName: userAccount?.displayName || firebaseUser.displayName || 'Admin',
              source: 'manual',
              needsConfirmation: false,
              includedInDayTotal: true,
              deleted: false,
              createdAt: getNowISO(),
            };
            await upsertDocument(
              'violations',
              newRec,
              `Ghi nhận vi phạm: ${newRec.studentName} (${newRec.className}) - ${newRec.violationTypeName} (${newRec.totalPoints}đ)`,
              true
            );
            createdCount += 1;
          }
        }

        const lessonSaved = await saveInlineLessonIfNeeded(false);
        const noSdbSaved = await saveInlineNoSdbIfNeeded(false);
        const anySdbSaved = lessonSaved || noSdbSaved;
        if (detectedWeek.id !== (settings.activeWeekId || 'week_15')) {
          await refreshAllData();
        }

        if (deletedCount > 0 && createdCount === 0 && updatedCount === 0 && !anySdbSaved) {
          showToast(`Đã bỏ ${deletedCount} vi phạm cũ.`);
        } else if (deletedCount > 0 || updatedCount > 0 || createdCount > 0 || anySdbSaved) {
          const parts: string[] = [];
          if (createdCount > 0) parts.push(`thêm ${createdCount}`);
          if (updatedCount > 0) parts.push(`sửa ${updatedCount}`);
          if (deletedCount > 0) parts.push(`bỏ ${deletedCount}`);
          if (anySdbSaved) parts.push('lưu sổ đầu bài');
          showToast(
            `Đã cập nhật dữ liệu cho ${singleSelectedStudent.fullName} (${parts.join(', ')}).`
          );
        } else {
          showToast('Không có thay đổi nào so với dữ liệu đã ghi.', 'info');
        }

        setSelectedStudents([]);
        setPendingDeleteViolationIds([]);
        setStudentQuery('');
        setCount(1);
        setNotes('');
        setCustomPointsMap({});
        setSyncedExistingKey(null);
        setSelectedVTypeIds([]);
        applyClassDefaultSession(currentClass?.grade);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Lỗi khi cập nhật vi phạm.', 'error');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (selectedVTypeIds.length === 0) {
      if (pendingDeleteRecords.length > 0) {
        await executeSaveRecords([], pendingDeleteRecords);
        return;
      }
      if ((isInlineLessonDirty || isNoSdbDirty) && currentClass) {
        setSaving(true);
        try {
          const savedLesson = await saveInlineLessonIfNeeded(false);
          const savedNoSdb = await saveInlineNoSdbIfNeeded(false);
          if (detectedWeek.id !== (settings.activeWeekId || 'week_15')) {
            await refreshAllData();
          }
          if (savedLesson || savedNoSdb) {
            showToast(
              `Đã lưu Sổ đầu bài lớp ${currentClass.name} ngày ${formatDateDDMMYYYY(date)}${
                noSdbChecked ? ' (Không nộp SĐB -10đ)' : ''
              }.`
            );
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Lỗi khi lưu sổ đầu bài.', 'error');
        } finally {
          setSaving(false);
        }
        return;
      }
      showToast('Vui lòng chọn ít nhất một nội dung vi phạm hoặc nhập Sổ đầu bài.', 'error');
      return;
    }

    const recordsToSave: ViolationRecord[] = [];
    const duplicateWarnings: string[] = [];

    for (const stu of selectedStudents) {
      for (const vtId of selectedVTypeIds) {
        const vt = activeViolationTypes.find((t) => t.id === vtId);
        if (!vt) continue;
        const ptsPerUnit = getPointsForType(vtId);
        const totalPts = ptsPerUnit * count;

        const studentMainSession = getDefaultSessionForGrade(stu.grade);
        const resolvedSession: SessionTime =
          entryMode === 'school_wide'
            ? isOffSession
              ? studentMainSession === 'morning'
                ? 'afternoon'
                : 'morning'
              : studentMainSession
            : session;

        const isDup =
          !(isOffSession && !editingOffSessionMode) &&
          violations.some(
            (v) =>
              !v.deleted &&
              v.date === date &&
              v.session === resolvedSession &&
              (v.studentId === stu.id || v.studentName === stu.fullName) &&
              v.classId === stu.classId &&
              v.violationTypeName === vt.name
          );
        if (isDup) {
          duplicateWarnings.push(
            `${stu.fullName} (${stu.className}) — ${vt.name} (${resolvedSession === 'morning' ? 'Sáng' : 'Chiều'})`
          );
        }

        recordsToSave.push({
          id: makeSafeId(`viol_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
          date,
          weekId: detectedWeek.id,
          session: resolvedSession,
          isOffSession,
          grade: stu.grade,
          classId: stu.classId,
          className: stu.className,
          studentId: stu.id,
          studentCode: stu.studentCode,
          studentName: stu.fullName,
          violationTypeId: vt.id,
          violationTypeName: vt.name,
          count,
          pointsPerUnit: ptsPerUnit,
          totalPoints: totalPts,
          notes: notes.trim(),
          recordedByUid: firebaseUser.uid,
          recordedByName: userAccount?.displayName || firebaseUser.displayName || 'Admin',
          source: 'manual',
          needsConfirmation: false,
          includedInDayTotal: true,
          deleted: false,
          createdAt: getNowISO(),
        });
      }
    }

    if (duplicateWarnings.length > 0) {
      setPendingDuplicateConfirm({
        records: recordsToSave,
        deletes: pendingDeleteRecords,
        warningMessage: `Phát hiện bản ghi có khả năng trùng lặp trong ngày ${formatDateDDMMYYYY(date)}: ${duplicateWarnings.join(', ')}. Bạn có chắc chắn đây là lần vi phạm khác và muốn tiếp tục lưu không?`,
      });
      return;
    }

    await executeSaveRecords(recordsToSave, pendingDeleteRecords);
  };

  // Filtered violations table
  const filteredViolations = useMemo(() => {
    return violations
      .filter((v) => !v.deleted)
      .filter((v) => isAdmin || assignedClassIds.includes(v.classId))
      .filter((v) => !filterDate || v.date === filterDate)
      .filter((v) => filterWeekId === 'all' || v.weekId === filterWeekId)
      .filter((v) => !filterMonth || v.date.startsWith(filterMonth))
      .filter((v) => filterGrade === 'all' || v.grade === filterGrade)
      .filter((v) => filterClassId === 'all' || v.classId === filterClassId)
      .filter((v) => filterVTypeId === 'all' || v.violationTypeId === filterVTypeId)
      .filter((v) =>
        matchesVietnameseSearch(
          `${v.studentName} ${v.studentCode || ''} ${v.className}`,
          filterStudentQuery
        )
      )
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || '')
      );
  }, [
    violations,
    isAdmin,
    assignedClassIds,
    filterDate,
    filterWeekId,
    filterMonth,
    filterGrade,
    filterClassId,
    filterVTypeId,
    filterStudentQuery,
  ]);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;
    const updated: ViolationRecord = {
      ...editingRecord,
      session: editSession,
      isOffSession: editIsOffSession,
      count: editCount,
      pointsPerUnit: editPointsPerUnit,
      totalPoints: editCount * editPointsPerUnit,
      notes: editNotes.trim(),
    };
    try {
      await upsertDocument(
        'violations',
        updated,
        `Chỉnh sửa vi phạm của ${updated.studentName} (${updated.className})`,
        false,
        editingRecord as unknown as Record<string, unknown>
      );
      if (updated.weekId !== (settings.activeWeekId || 'week_15')) {
        await refreshAllData();
      }
      showToast('Đã cập nhật bản ghi vi phạm.');
      setEditingRecord(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi cập nhật.', 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await softDeleteDocument(
        'violations',
        deleteTarget.id,
        `Xóa vi phạm của ${deleteTarget.studentName} (${deleteTarget.className}) ngày ${formatDateDDMMYYYY(deleteTarget.date)}`,
        deleteTarget as unknown as Record<string, unknown>
      );
      if (deleteTarget.weekId !== (settings.activeWeekId || 'week_15')) {
        await refreshAllData();
      }
      showToast('Đã xóa bản ghi vi phạm (có thể khôi phục trong Cài đặt).');
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xóa bản ghi.', 'error');
    }
  };

  if (effectiveRole === 'public') {
    return (
      <AccessGate
        title="Ghi nhận thi đua là dữ liệu nội bộ"
        description="Vui lòng đăng nhập bằng tài khoản Quản trị viên Đoàn trường để ghi nhận điểm danh, vi phạm và sổ đầu bài, hoặc tài khoản Giáo viên chủ nhiệm để theo dõi lớp phụ trách."
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Unified Header & View Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 mb-1">
            <ClipboardCheck className="w-4 h-4" />
            <span>
              {detectedWeek
                ? `${detectedWeek.name} (${formatDateDDMMYYYY(detectedWeek.startDate)} – ${formatDateDDMMYYYY(detectedWeek.endDate)})`
                : 'Chưa có tuần thi đua khớp ngày đã chọn'}
            </span>
          </div>
          <h2 className="text-lg font-bold text-slate-900">Ghi nhận thi đua hằng ngày</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Điểm danh vắng (có phép, không phép, trái buổi), vi phạm nội quy và ghi nhận Sổ đầu bài (Tiết A, B, C, D)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg border border-slate-200 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (activeTab === 'entry') return;
              guardUnsavedNavigation('chuyển sang tab Điểm danh & Vi phạm', () => setActiveTab('entry'));
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'entry'
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            Điểm danh, Vi phạm &amp; Sổ đầu bài lớp
          </button>
          <button
            type="button"
            onClick={() => {
              if (activeTab === 'lesson_batch') return;
              guardUnsavedNavigation('chuyển sang tab Bảng Sổ đầu bài toàn trường', () =>
                setActiveTab('lesson_batch')
              );
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'lesson_batch'
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Bảng Sổ đầu bài toàn trường ({visibleClasses.length} lớp)
          </button>
        </div>
      </div>

      {/* TAB 2: Full-School Sticky Lesson Book Batch Table */}
      {activeTab === 'lesson_batch' ? (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-blue-700 font-semibold text-xs mb-1">
                <BookOpen className="w-4 h-4" />
                <span>Quy định điểm: Tiết A (0đ) · Tiết B (-5đ) · Tiết C (-10đ) · Tiết D (-15đ)</span>
              </div>
              <h3 className="text-base font-bold text-slate-900">
                Bảng Sổ đầu bài {isAdmin ? 'toàn trường' : 'lớp phụ trách'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {detectedWeek ? `Tuần áp dụng: ${detectedWeek.name}` : 'Chưa xác định tuần thi đua'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {sortedWeeks.length > 0 && (
                <select
                  value={detectedWeek?.id || ''}
                  onChange={(e) => {
                    const wid = e.target.value;
                    if (wid === (detectedWeek?.id || '')) return;
                    guardUnsavedNavigation('chuyển sang tuần khác', () => handleSelectEntryWeek(wid));
                  }}
                  aria-label="Chọn tuần thi đua"
                  className="px-3 py-2 text-xs font-bold text-blue-800 bg-white border border-blue-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {sortedWeeks.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({formatDateDDMMYYYY(w.startDate)} – {formatDateDDMMYYYY(w.endDate)})
                      {w.status === 'finalized' ? ' · Đã khóa' : ''}
                    </option>
                  ))}
                </select>
              )}
              <DateInputWithDay
                value={date}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  if (nextDate === date) return;
                  guardUnsavedNavigation(`chuyển sang ngày ${formatDateDDMMYYYY(nextDate)}`, () => {
                    setDate(nextDate);
                    const matched = findWeekForDate(nextDate, weeks);
                    if (matched) setSelectedEntryWeekId(matched.id);
                  });
                }}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              {isAdmin && (
                <button
                  type="button"
                  onClick={handleSaveBatchLessonAll}
                  disabled={savingBatchLesson || isWeekLocked}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-bold rounded-lg whitespace-nowrap"
                >
                  <Save className="w-4 h-4" />
                  {savingBatchLesson ? 'Đang lưu...' : 'Lưu bảng sổ đầu bài'}
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-auto max-h-[calc(100vh-250px)] min-h-[380px]">
              <table className="w-full text-sm text-left">
                <thead className="sticky top-0 z-20 bg-slate-50 shadow-[inset_0_-1px_0_0_#e2e8f0] text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-3 w-12 text-center bg-slate-50">STT</th>
                    <th className="px-3 py-3 bg-slate-50">Lớp</th>
                    {LESSON_FIELDS.map((lf) => (
                      <th key={lf.field} className={`px-3 py-3 text-center bg-slate-50 ${lf.badgeColor}`}>
                        {lf.label}
                      </th>
                    ))}
                    <th className="px-3 py-3 text-right bg-slate-50">Điểm trừ</th>
                    <th className="px-3 py-3 bg-slate-50">Ghi chú</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleClasses.map((cls, idx) => {
                    const d = batchLessonDrafts[cls.id] || EMPTY_LESSON_DRAFT;
                    const penalty = calcLessonPenalty(d);
                    return (
                      <tr key={cls.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 text-center text-slate-500 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2 font-bold text-slate-900">
                          <div>{cls.name}</div>
                          <div className="text-[11px] font-normal text-slate-400">
                            {cls.grade === '10' ? 'Buổi Chiều' : 'Buổi Sáng'}
                          </div>
                        </td>
                        {LESSON_FIELDS.map(({ field }) => {
                          const val = d[field];
                          return (
                            <td key={field} className="px-2 py-2 text-center">
                              <input
                                type="number"
                                min={0}
                                max={30}
                                disabled={!isAdmin}
                                value={val}
                                onFocus={(e) => e.currentTarget.select()}
                                onChange={(e) => {
                                  const nextVal = Math.max(0, Number(e.target.value) || 0);
                                  setBatchLessonDrafts((prev) => ({
                                    ...prev,
                                    [cls.id]: {
                                      ...(prev[cls.id] || EMPTY_LESSON_DRAFT),
                                      [field]: nextVal,
                                    },
                                  }));
                                }}
                                className={`w-16 px-2 py-1.5 text-center text-sm font-mono border rounded-md disabled:opacity-60 tabular-nums transition-colors ${getLessonInputColorClass(field, val)}`}
                              />
                            </td>
                          );
                        })}
                        <td
                          className={`px-3 py-2 text-right font-mono font-bold tabular-nums ${
                            penalty < 0 ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {penalty}
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            disabled={!isAdmin}
                            value={d.notes}
                            onChange={(e) =>
                              setBatchLessonDrafts((prev) => ({
                                ...prev,
                                [cls.id]: {
                                  ...(prev[cls.id] || EMPTY_LESSON_DRAFT),
                                  notes: e.target.value,
                                },
                              }))
                            }
                            placeholder="Ghi chú tiết..."
                            className="w-full min-w-[160px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-md disabled:bg-slate-100"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* TAB 1: Admin Fast Entry Panel (Attendance, Violations & Inline Lesson Book) */}
          {isAdmin ? (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Ghi nhận điểm danh, vi phạm &amp; Sổ đầu bài
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Mặc định tự chọn buổi học theo khối (Khối 10: Chiều · Khối 11, 12: Sáng)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        if (entryMode === 'by_class') return;
                        guardUnsavedNavigation('chuyển sang chế độ Nhập theo lớp', () => {
                          setEntryMode('by_class');
                          setSelectedStudents([]);
                        });
                      }}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                        entryMode === 'by_class' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Nhập theo lớp
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (entryMode === 'school_wide') return;
                        guardUnsavedNavigation('chuyển sang chế độ Tìm nhanh toàn trường', () => {
                          setEntryMode('school_wide');
                          setSelectedStudents([]);
                        });
                      }}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                        entryMode === 'school_wide'
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Tìm nhanh toàn trường
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setBatchMultiStudent((v) => !v);
                      setSelectedStudents([]);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border ${
                      batchMultiStudent
                        ? 'bg-blue-50 border-blue-300 text-blue-800'
                        : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    {batchMultiStudent ? 'Đang chọn nhiều HS' : 'Chọn 1 HS'}
                  </button>
                </div>
              </div>

              {isWeekLocked && (
                <div className="mx-5 mt-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {detectedWeek?.name} đang ở trạng thái Đã tổng kết (khóa). Để nhập thêm hoặc sửa
                    dữ liệu tuần này, vui lòng mở khóa tuần trong Cài đặt hệ thống.
                  </span>
                </div>
              )}

              {hasUnsavedViolationDraft && !isWeekLocked && (
                <div className="mx-5 mt-4 px-3.5 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-center gap-2 font-medium">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    Đang có dữ liệu chưa lưu ({currentClass?.name || ''} · {formatDateDDMMYYYY(date)}). Vui lòng bấm Lưu bên dưới trước khi chọn lớp khác hoặc thứ khác.
                  </span>
                </div>
              )}

              <form onSubmit={handleSubmitViolation} className="p-5 space-y-5">
                {/* Step 1: Dedicated Date Picker, Week Selector & Fri -> Thu Quick Day Row */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <label
                        htmlFor="entry-week-select"
                        className="text-xs font-bold text-slate-800 whitespace-nowrap"
                      >
                        1. Ngày ghi nhận
                      </label>
                      {sortedWeeks.length > 0 && (
                        <select
                          id="entry-week-select"
                          value={detectedWeek?.id || ''}
                          onChange={(e) => {
                            const wid = e.target.value;
                            if (wid === (detectedWeek?.id || '')) return;
                            guardUnsavedNavigation('chuyển sang tuần khác', () =>
                              handleSelectEntryWeek(wid)
                            );
                          }}
                          className="px-2.5 py-1.5 text-xs font-bold text-blue-800 bg-white border border-blue-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        >
                          {sortedWeeks.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name} ({formatDateDDMMYYYY(w.startDate)} –{' '}
                              {formatDateDDMMYYYY(w.endDate)})
                              {w.status === 'finalized' ? ' · Đã khóa' : ''}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    <DateInputWithDay
                      value={date}
                      dayLabelClassName={`shrink-0 whitespace-nowrap text-xs font-bold ${
                        doesClassHaveLessonAOnDate(currentClass?.id, date)
                          ? 'text-red-600'
                          : 'text-slate-700'
                      }`}
                      onChange={(e) => {
                        const nextDate = e.target.value;
                        if (nextDate === date) return;
                        guardUnsavedNavigation(
                          `chuyển sang ngày ${formatDateDDMMYYYY(nextDate)}`,
                          () => {
                            setDate(nextDate);
                            const matched = findWeekForDate(nextDate, weeks);
                            if (matched) setSelectedEntryWeekId(matched.id);
                          }
                        );
                      }}
                      className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  </div>

                  {weekQuickDays.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                      {weekQuickDays.map((d) => {
                        const isSelected = date === d.iso;
                        const hasLessonAOnDay = doesClassHaveLessonAOnDate(
                          currentClass?.id,
                          d.iso
                        );
                        return (
                          <button
                            key={d.iso}
                            type="button"
                            onClick={() => {
                              if (d.iso === date) return;
                              guardUnsavedNavigation(
                                `chuyển sang ${d.dayUpper} (${d.formattedDate})`,
                                () => setDate(d.iso)
                              );
                            }}
                            title={
                              hasLessonAOnDay
                                ? `Lớp ${currentClass?.name || ''} đã nhập tiết A ngày ${d.formattedDate}`
                                : `Lớp ${currentClass?.name || ''} chưa nhập tiết A ngày ${d.formattedDate}`
                            }
                            className={`px-2.5 py-2 rounded-lg border text-center transition-colors tabular-nums ${
                              isSelected
                                ? hasLessonAOnDay
                                  ? 'bg-blue-100 text-red-600 border-2 border-blue-700 shadow-xs'
                                  : 'bg-blue-700 text-white border-blue-700 shadow-xs'
                                : hasLessonAOnDay
                                ? 'bg-red-50/70 text-red-600 border-red-300 hover:bg-red-100/70'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-blue-50 hover:border-blue-300'
                            }`}
                          >
                            <div className="text-[11px] font-bold tracking-tight whitespace-nowrap">
                              {d.dayUpper} ({d.formattedDate})
                            </div>
                            {d.isHoliday && (
                              <div
                                className={`text-[10px] mt-0.5 ${
                                  isSelected && !hasLessonAOnDay
                                    ? 'text-blue-100'
                                    : 'text-amber-600'
                                }`}
                              >
                                Ngày nghỉ
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Step 2: Grade, Class, Session + Vắng Trái buổi */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3.5 items-end">
                  {entryMode === 'by_class' && (
                    <>
                      <div className="lg:col-span-3">
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          2. Khối lớp
                        </label>
                        <select
                          value={gradeSelect}
                          onChange={(e) => {
                            const g = e.target.value as 'all' | GradeLevel;
                            if (g === gradeSelect) return;
                            guardUnsavedNavigation(
                              `chuyển sang ${g === 'all' ? 'Tất cả khối' : `Khối ${g}`}`,
                              () => {
                                setGradeSelect(g);
                                const firstMatch = classes.find((c) => g === 'all' || c.grade === g);
                                if (firstMatch) {
                                  setClassId(firstMatch.id);
                                  applyClassDefaultSession(firstMatch.grade);
                                }
                                setSelectedStudents([]);
                              }
                            );
                          }}
                          className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="all">Tất cả khối</option>
                          <option value="10">Khối 10 (Chiều)</option>
                          <option value="11">Khối 11 (Sáng)</option>
                          <option value="12">Khối 12 (Sáng)</option>
                        </select>
                      </div>

                      <div className="lg:col-span-3 relative" ref={classDropdownRef}>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Chọn lớp
                        </label>
                        <button
                          type="button"
                          onClick={() => setClassDropdownOpen((o) => !o)}
                          aria-expanded={classDropdownOpen}
                          aria-haspopup="listbox"
                          className={`w-full px-3 py-2.5 text-sm border rounded-lg bg-white flex items-center justify-between transition-colors ${
                            classDropdownOpen
                              ? 'border-blue-500 ring-1 ring-blue-500/30'
                              : 'border-slate-300 hover:border-slate-400'
                          }`}
                        >
                          <span
                            className={
                              doesClassHaveLessonA(currentClass?.id)
                                ? 'font-bold text-red-600'
                                : 'font-semibold text-slate-900'
                            }
                          >
                            {currentClass?.name || 'Chọn lớp'}
                          </span>
                          <ChevronDown
                            className={`w-4 h-4 text-slate-500 transition-transform ${
                              classDropdownOpen ? 'rotate-180' : ''
                            }`}
                          />
                        </button>
                        {classDropdownOpen && (
                          <div
                            role="listbox"
                            className="absolute left-0 right-0 z-30 mt-1 max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg py-1 divide-y divide-slate-100"
                          >
                            {filteredClassesForSelect.map((c) => {
                              const hasLessonA = doesClassHaveLessonA(c.id);
                              const isSelected = c.id === currentClass?.id;
                              return (
                                <button
                                  key={c.id}
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  onClick={() => {
                                    setClassDropdownOpen(false);
                                    if (c.id === currentClass?.id) return;
                                    guardUnsavedNavigation(`chuyển sang lớp ${c.name}`, () => {
                                      setClassId(c.id);
                                      applyClassDefaultSession(c.grade);
                                      setSelectedStudents([]);
                                    });
                                  }}
                                  className={`w-full px-3 py-2 text-left text-sm flex items-center justify-between transition-colors ${
                                    isSelected ? 'bg-blue-50' : 'hover:bg-slate-50'
                                  }`}
                                >
                                  <span
                                    className={
                                      hasLessonA
                                        ? 'font-bold text-red-600'
                                        : 'font-medium text-slate-900'
                                    }
                                  >
                                    {c.name}
                                  </span>
                                  {isSelected && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  <div className={entryMode === 'by_class' ? 'lg:col-span-3' : 'lg:col-span-6'}>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        Buổi học {currentClass ? `(Lớp ${currentClass.name})` : ''}
                      </label>
                      {currentClass && (
                        <span className="text-[11px] font-medium text-slate-500">
                          Mặc định: {(singleSelectedStudent?.grade || currentClass.grade) === '10' ? 'Chiều' : 'Sáng'}
                        </span>
                      )}
                    </div>
                    {(() => {
                      const mainSession = getDefaultSessionForGrade(
                        singleSelectedStudent?.grade || currentClass?.grade
                      );
                      const mainLabel = mainSession === 'afternoon' ? 'Chiều' : 'Sáng';
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            setIsOffSession(false);
                            setSession(mainSession);
                          }}
                          className={`w-full py-2.5 px-3 text-xs font-semibold rounded-lg border transition-colors ${
                            !isOffSession
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-slate-100 text-slate-500 border-slate-300 hover:bg-slate-200'
                          }`}
                        >
                          {mainLabel}
                        </button>
                      );
                    })()}
                  </div>

                  {/* Dedicated Vắng Trái buổi toggle box */}
                  <div className={entryMode === 'by_class' ? 'lg:col-span-3' : 'lg:col-span-6'}>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Trường hợp đặc biệt
                    </label>
                    <button
                      type="button"
                      onClick={handleToggleOffSession}
                      aria-pressed={isOffSession}
                      className={`w-full py-2.5 px-3 text-xs font-semibold rounded-lg border flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                        isOffSession
                          ? 'bg-amber-50 border-amber-500 text-amber-900 ring-1 ring-amber-400/40'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                      title="Đánh dấu nếu học sinh vắng trái buổi học chính khóa của khối"
                    >
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          isOffSession
                            ? 'bg-amber-600 border-amber-600 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {isOffSession && <Check className="w-3 h-3" />}
                      </span>
                      <span>
                        Vắng Trái buổi
                        {isOffSession
                          ? ` (${(singleSelectedStudent?.grade || currentClass?.grade) === '10' ? 'Sáng' : 'Chiều'})`
                          : ''}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Step 3: Search and Select Student (2 Columns: Left = To Select, Right = Selected) */}
                <div className="space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700">
                      3.{' '}
                      {entryMode === 'by_class'
                        ? `Tìm & chọn học sinh lớp ${currentClass?.name || ''} (nhấn tên ở cột trái để chuyển sang cột phải)`
                        : 'Tìm tên học sinh toàn trường (nhấn tên ở cột trái để chuyển sang cột phải)'}
                    </label>
                    {recordedStudentsForSelectedTypes.length > 0 && (
                      <span className="text-xs font-semibold text-amber-700 tabular-nums">
                        Đang hiện {recordedStudentsForSelectedTypes.length} HS đã ghi lỗi ở Cột 2
                        {pendingDeleteRecords.length > 0
                          ? ` · Chờ xóa ${pendingDeleteRecords.length} lỗi`
                          : ''}
                      </span>
                    )}
                  </div>

                  {(() => {
                    const selectedIdSet = new Set(selectedStudents.map((s) => s.id));
                    const recordedIdSet = new Set(
                      recordedStudentsForSelectedTypes.map((item) => item.student.id)
                    );
                    const unselectedCandidates = candidateStudents.filter(
                      (stu) =>
                        !selectedIdSet.has(stu.id) &&
                        (isOffSession || !recordedIdSet.has(stu.id))
                    );
                    const pendingDeleteIdSet = new Set(pendingDeleteViolationIds);

                    return (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                        {/* Column 1: Search & Available Students */}
                        <div className="border border-slate-200 rounded-lg bg-white overflow-hidden flex flex-col">
                          <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-700 tabular-nums">
                              Cột 1: Chọn học sinh ({unselectedCandidates.length} HS)
                            </span>
                            <span className="text-[11px] text-slate-500">
                              Nhấn tên để chuyển sang Cột 2
                            </span>
                          </div>

                          <div className="p-2 border-b border-slate-100 bg-white">
                            <div className="relative">
                              <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                              <input
                                type="text"
                                value={studentQuery}
                                onChange={(e) => setStudentQuery(e.target.value)}
                                placeholder="Gõ tên có dấu/không dấu, họ đệm hoặc mã HS..."
                                className="w-full pl-8 pr-8 py-1.5 text-xs sm:text-sm border border-slate-300 rounded-md"
                              />
                              {studentQuery && (
                                <button
                                  type="button"
                                  onClick={() => setStudentQuery('')}
                                  title="Xóa từ khóa tìm kiếm"
                                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="h-44 overflow-y-auto divide-y divide-slate-100">
                            {candidateStudents.length === 0 ? (
                              <div className="p-4 text-xs text-slate-500 text-center">
                                {entryMode === 'school_wide' && !studentQuery.trim()
                                  ? 'Nhập tên học sinh để tìm trên toàn trường (hoặc chọn lỗi ở mục 4 để xem HS đã ghi ở Cột 2).'
                                  : 'Không tìm thấy học sinh phù hợp (hãy kiểm tra lại danh sách học sinh của lớp).'}
                              </div>
                            ) : unselectedCandidates.length === 0 ? (
                              <div className="p-4 text-xs text-slate-500 text-center">
                                Tất cả học sinh phù hợp đã có ở Cột 2.
                              </div>
                            ) : (
                              unselectedCandidates.map((stu) => {
                                const isDupName =
                                  (sameNameCounts.get(
                                    `${stu.classId}_${removeVietnameseTones(stu.fullName)}`
                                  ) || 0) > 1;
                                const existingOnDate =
                                  studentDateViolationSummary.get(stu.id) ||
                                  studentDateViolationSummary.get(
                                    `${stu.classId}__${removeVietnameseTones(stu.fullName)}`
                                  ) ||
                                  [];
                                return (
                                  <button
                                    key={stu.id}
                                    type="button"
                                    onClick={() => addStudentSelection(stu)}
                                    title="Nhấn để chuyển sang cột Học sinh đã chọn"
                                    className="w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs sm:text-sm hover:bg-blue-50/60 transition-colors"
                                  >
                                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                      <span className="w-4 h-4 rounded border border-slate-300 bg-white shrink-0" />
                                      <span className="truncate font-medium text-slate-900">
                                        {stu.fullName}
                                      </span>
                                      {isDupName && (
                                        <span className="text-[11px] text-amber-700 font-normal shrink-0">
                                          (Trùng tên)
                                        </span>
                                      )}
                                      {existingOnDate.length > 0 && (
                                        <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 rounded shrink-0">
                                          Đã ghi: {existingOnDate.join(', ')}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 shrink-0 font-mono tabular-nums">
                                      {stu.dateOfBirth && (
                                        <>
                                          <span>{formatDateDDMMYYYY(stu.dateOfBirth)}</span>
                                          <span>·</span>
                                        </>
                                      )}
                                      <span>{stu.className}</span>
                                      <span>·</span>
                                      <span>{stu.studentCode}</span>
                                    </div>
                                  </button>
                                );
                              })
                            )}
                          </div>
                        </div>

                        {/* Column 2: Selected Students & Recorded Students for Selected Violations */}
                        <div className="border border-blue-200 rounded-lg bg-white overflow-hidden flex flex-col">
                          <div className="px-3.5 py-2 bg-blue-50 border-b border-blue-200 flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-blue-900 tabular-nums">
                              Cột 2: Học sinh đã chọn (
                              {recordedStudentsForSelectedTypes.length > 0 &&
                              selectedStudents.length > 0
                                ? `${recordedStudentsForSelectedTypes.length} đã ghi · ${selectedStudents.length} mới`
                                : recordedStudentsForSelectedTypes.length > 0
                                ? `${recordedStudentsForSelectedTypes.length} đã ghi`
                                : `${selectedStudents.length} HS`}
                              )
                            </span>
                            <div className="flex items-center gap-2.5">
                              {pendingDeleteRecords.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteViolationIds([])}
                                  className="text-xs font-semibold text-red-700 hover:text-red-900 underline"
                                >
                                  Hoàn tác xóa ({pendingDeleteRecords.length})
                                </button>
                              )}
                              {selectedStudents.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setSelectedStudents([])}
                                  className="text-xs font-semibold text-blue-700 hover:text-blue-900 underline"
                                >
                                  Bỏ chọn tất cả
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="flex-1 min-h-[11rem] max-h-[15rem] overflow-y-auto divide-y divide-blue-100">
                            {recordedStudentsForSelectedTypes.length === 0 &&
                            selectedStudents.length === 0 ? (
                              <div className="h-full min-h-[11rem] flex items-center justify-center p-4 text-center text-xs text-slate-400">
                                Chưa chọn học sinh nào. Nhấn tên ở Cột 1 để chuyển sang đây, hoặc chọn lỗi ở mục 4 để xem học sinh đã bị ghi nhận.
                              </div>
                            ) : (
                              <>
                                {recordedStudentsForSelectedTypes.length > 0 && (
                                  <div className="bg-amber-50/70">
                                    <div className="px-3 py-1.5 bg-amber-100/80 border-b border-amber-200 flex items-center justify-between gap-2 text-[11px] font-bold text-amber-900">
                                      <span>
                                        Đã ghi nhận lỗi đang chọn ngày {formatDateDDMMYYYY(date)} (
                                        {recordedStudentsForSelectedTypes.length} HS)
                                      </span>
                                      <span className="font-normal text-amber-800">
                                        Bấm Xóa lỗi rồi bấm Lưu
                                      </span>
                                    </div>
                                    <div className="divide-y divide-amber-100">
                                      {recordedStudentsForSelectedTypes.map(
                                        ({ student: stu, records }, idx) => {
                                          const isDupName =
                                            (sameNameCounts.get(
                                              `${stu.classId}_${removeVietnameseTones(stu.fullName)}`
                                            ) || 0) > 1;
                                          const allMarkedDelete = records.every((r) =>
                                            pendingDeleteIdSet.has(r.id)
                                          );
                                          return (
                                            <div
                                              key={`col2_recorded_${stu.id}`}
                                              className={`px-3 py-2 transition-colors space-y-1.5 ${
                                                allMarkedDelete
                                                  ? 'bg-red-50/90'
                                                  : 'hover:bg-amber-100/50'
                                              }`}
                                            >
                                              <div className="flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-2 min-w-0 flex-wrap text-xs sm:text-sm">
                                                  <span
                                                    className={`w-5 h-5 rounded text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
                                                      allMarkedDelete
                                                        ? 'bg-red-600 text-white'
                                                        : 'bg-amber-600 text-white'
                                                    }`}
                                                  >
                                                    {idx + 1}
                                                  </span>
                                                  <span
                                                    className={`truncate font-semibold ${
                                                      allMarkedDelete
                                                        ? 'line-through text-red-700'
                                                        : 'text-amber-950'
                                                    }`}
                                                  >
                                                    {stu.fullName}
                                                  </span>
                                                  {isDupName && (
                                                    <span className="text-[11px] text-amber-700 font-normal shrink-0">
                                                      (Trùng tên)
                                                    </span>
                                                  )}
                                                </div>
                                                <div className="flex items-center gap-1.5 text-[11px] text-amber-800 shrink-0 font-mono tabular-nums">
                                                  <span>{stu.className}</span>
                                                  {stu.studentCode && (
                                                    <span>· {stu.studentCode}</span>
                                                  )}
                                                </div>
                                              </div>

                                              <div className="pl-7 flex flex-col gap-1">
                                                {records.map((rec) => {
                                                  const isMarked = pendingDeleteIdSet.has(rec.id);
                                                  const sessLabel =
                                                    rec.session === 'morning' ? 'Sáng' : 'Chiều';
                                                  return (
                                                    <div
                                                      key={rec.id}
                                                      className="flex items-center justify-between gap-2"
                                                    >
                                                      <span
                                                        className={`px-2 py-0.5 text-[11px] font-semibold rounded tabular-nums ${
                                                          isMarked
                                                            ? 'bg-red-100 text-red-700 line-through'
                                                            : 'bg-amber-200/80 text-amber-950'
                                                        }`}
                                                      >
                                                        {rec.violationTypeName} ({sessLabel}
                                                        {rec.isOffSession ? ' · Trái buổi' : ''} ·{' '}
                                                        {rec.totalPoints}đ)
                                                        {isMarked ? ' — Sẽ xóa khi lưu' : ''}
                                                      </span>

                                                      {isAdmin && !isWeekLocked && (
                                                        <button
                                                          type="button"
                                                          onClick={() =>
                                                            togglePendingDeleteRecord(rec.id)
                                                          }
                                                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded border transition-colors shrink-0 ${
                                                            isMarked
                                                              ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                                                              : 'bg-white border-red-300 text-red-700 hover:bg-red-50'
                                                          }`}
                                                        >
                                                          {isMarked ? (
                                                            <>
                                                              <RotateCcw className="w-3 h-3" />
                                                              <span>Hoàn tác</span>
                                                            </>
                                                          ) : (
                                                            <>
                                                              <Trash2 className="w-3 h-3" />
                                                              <span>Xóa lỗi</span>
                                                            </>
                                                          )}
                                                        </button>
                                                      )}
                                                    </div>
                                                  );
                                                })}
                                              </div>
                                            </div>
                                          );
                                        }
                                      )}
                                    </div>
                                  </div>
                                )}

                                {selectedStudents.length > 0 && (
                                  <div>
                                    {recordedStudentsForSelectedTypes.length > 0 && (
                                      <div className="px-3 py-1 bg-blue-50 border-y border-blue-200 text-[11px] font-bold text-blue-900">
                                        Học sinh mới chọn chờ lưu ({selectedStudents.length} HS)
                                      </div>
                                    )}
                                    {selectedStudents.map((stu, idx) => {
                                      const isDupName =
                                        (sameNameCounts.get(
                                          `${stu.classId}_${removeVietnameseTones(stu.fullName)}`
                                        ) || 0) > 1;
                                      const existingOnDate =
                                        studentDateViolationSummary.get(stu.id) ||
                                        studentDateViolationSummary.get(
                                          `${stu.classId}__${removeVietnameseTones(stu.fullName)}`
                                        ) ||
                                        [];
                                      return (
                                        <button
                                          key={`selected_col_${stu.id}`}
                                          type="button"
                                          onClick={() => removeStudentSelection(stu.id)}
                                          title="Nhấn để trả học sinh về Cột 1"
                                          className="w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs sm:text-sm bg-blue-50/40 hover:bg-red-50/60 text-blue-950 font-semibold transition-colors border-b border-blue-100 last:border-b-0"
                                        >
                                          <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                            <span className="w-5 h-5 rounded bg-blue-700 text-white text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                                              {idx + 1}
                                            </span>
                                            <span className="truncate">{stu.fullName}</span>
                                            {isDupName && (
                                              <span className="text-[11px] text-amber-700 font-normal shrink-0">
                                                (Trùng tên)
                                              </span>
                                            )}
                                            {existingOnDate.length > 0 && (
                                              <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 rounded shrink-0">
                                                Đã ghi: {existingOnDate.join(', ')}
                                              </span>
                                            )}
                                          </div>
                                          <div className="flex items-center gap-1.5 text-[11px] text-blue-800 shrink-0 font-mono tabular-nums">
                                            <span>{stu.className}</span>
                                            <span>·</span>
                                            <span>{stu.studentCode}</span>
                                            <X className="w-3.5 h-3.5 text-red-600 ml-1 shrink-0" />
                                          </div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Step 4: Violation Type(s) */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      4. Chọn nội dung vi phạm (có thể chọn hoặc bỏ nhiều lỗi)
                    </label>
                    {isUpdateExistingMode && (
                      <span className="text-xs font-semibold text-amber-700">
                        Đang hiển thị {existingViolationsForSelected.length} vi phạm đã ghi ngày{' '}
                        {formatDateDDMMYYYY(date)}
                      </span>
                    )}
                  </div>

                  {isUpdateExistingMode && existingViolationsForSelected.length > 0 && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                      <span className="font-bold">{singleSelectedStudent?.fullName}</span> đã có vi
                      phạm buổi{' '}
                      <span className="font-semibold">
                        {activeSessionForSelected === 'morning' ? 'Sáng' : 'Chiều'}
                      </span>{' '}
                      ngày <span className="font-semibold">{formatDateDDMMYYYY(date)}</span>:{' '}
                      <span className="font-semibold">
                        {existingViolationsForSelected
                          .map(
                            (ev) =>
                              `${ev.violationTypeName}${ev.isOffSession ? ' - Trái buổi' : ''} (${ev.totalPoints}đ)`
                          )
                          .join(', ')}
                      </span>
                      . Nhấn vào vi phạm đang chọn để bỏ vi phạm cũ (hoặc chọn thêm vi phạm đúng)
                      rồi bấm Cập nhật.
                    </div>
                  )}

                  {isOffSession &&
                    !editingOffSessionMode &&
                    singleSelectedStudent &&
                    existingViolationsForSelected.length > 0 && (
                      <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                        <span className="font-bold">{singleSelectedStudent.fullName}</span> đã có{' '}
                        {existingViolationsForSelected
                          .map((ev) => `${ev.violationTypeName} (${ev.totalPoints}đ)`)
                          .join(', ')}{' '}
                        ở buổi này. Đang tích <span className="font-bold">Vắng Trái buổi</span> — khi
                        bấm Lưu hệ thống sẽ <span className="font-bold">cộng dồn thêm</span> điểm trừ mới.
                      </div>
                    )}

                  {(() => {
                    const otherSessionViols = allDayViolationsForSelected.filter(
                      (v) => v.session !== activeSessionForSelected
                    );
                    if (otherSessionViols.length === 0 || !singleSelectedStudent) return null;
                    const otherSess = otherSessionViols[0].session;
                    const totalDayPts = allDayViolationsForSelected.reduce(
                      (s, v) => s + (v.totalPoints || 0),
                      0
                    );
                    const totalDaySessions = new Set(
                      allDayViolationsForSelected.map((v) => v.session)
                    ).size;
                    const mainSess = getDefaultSessionForGrade(singleSelectedStudent.grade);
                    return (
                      <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-bold">{singleSelectedStudent.fullName}</span> đã có
                          vi phạm buổi{' '}
                          <span className="font-semibold">
                            {otherSess === 'morning' ? 'Sáng' : 'Chiều'}
                          </span>
                          :{' '}
                          <span className="font-semibold">
                            {otherSessionViols
                              .map((ev) => `${ev.violationTypeName} (${ev.totalPoints}đ)`)
                              .join(', ')}
                          </span>
                          . Tổng đã ghi trong ngày:{' '}
                          <span className="font-bold text-red-700 tabular-nums">
                            {totalDaySessions} buổi · {totalDayPts}đ
                          </span>
                          {existingViolationsForSelected.length === 0 &&
                            ' — lưu ở buổi hiện tại sẽ cộng dồn thêm điểm trừ mới.'}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSession(otherSess);
                            setIsOffSession(otherSess !== mainSess);
                            setEditingOffSessionMode(otherSess !== mainSess);
                          }}
                          className="px-2.5 py-1 bg-white border border-blue-300 rounded font-semibold text-blue-800 hover:bg-blue-100 shrink-0"
                        >
                          Chuyển sang buổi {otherSess === 'morning' ? 'Sáng' : 'Chiều'} để sửa
                        </button>
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                    {activeViolationTypes.map((vt) => {
                      const active = selectedVTypeIds.includes(vt.id);
                      const wasRecorded =
                        isUpdateExistingMode &&
                        existingViolationsForSelected.some(
                          (ev) => matchViolationTypeId(ev) === vt.id
                        );
                      const currentPts = getPointsForType(vt.id);
                      return (
                        <div
                          key={vt.id}
                          className={`border rounded-lg p-2.5 transition-colors ${
                            active
                              ? 'border-red-400 bg-red-50/70'
                              : wasRecorded
                              ? 'border-amber-300 bg-amber-50/60'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleViolationType(vt.id)}
                            className="w-full text-left"
                          >
                            <div className="flex items-start justify-between gap-1">
                              <div className="text-xs font-semibold text-slate-900 leading-snug">
                                {vt.name}
                              </div>
                              {wasRecorded && (
                                <span
                                  className={`px-1.5 py-0.5 text-[10px] font-bold rounded shrink-0 ${
                                    active
                                      ? 'bg-red-100 text-red-700'
                                      : 'bg-amber-200 text-amber-900'
                                  }`}
                                >
                                  {active ? 'Đã ghi' : 'Sẽ bỏ'}
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-mono font-bold text-red-600 mt-1 tabular-nums">
                              {currentPts} điểm
                            </div>
                          </button>
                          {active && vt.pointsOptions && vt.pointsOptions.length > 1 && (
                            <div className="mt-2 pt-2 border-t border-red-200 flex items-center gap-1.5">
                              <span className="text-[11px] text-slate-600">Mức:</span>
                              {vt.pointsOptions.map((opt) => (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() =>
                                    setCustomPointsMap((prev) => ({ ...prev, [vt.id]: opt }))
                                  }
                                  className={`px-2 py-0.5 text-[11px] font-mono font-bold rounded ${
                                    currentPts === opt
                                      ? 'bg-red-600 text-white'
                                      : 'bg-white border border-red-200 text-red-700'
                                  }`}
                                >
                                  {opt}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Step 5: Integrated Lesson Book (Tiết A, B, C, D) for Current Class & Date */}
                {currentClass && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <BookOpen className="w-4 h-4 text-blue-700 shrink-0" />
                        <span className="text-xs font-bold text-slate-900">
                          5. Sổ đầu bài lớp {currentClass.name} ({formatDateDDMMYYYY(date)})
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-mono font-bold rounded tabular-nums ${
                            totalInlineSdbDisplayPenalty < 0
                              ? 'bg-red-100 text-red-700'
                              : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          Điểm SĐB: {totalInlineSdbDisplayPenalty}đ
                        </span>
                        {(isInlineLessonDirty || isNoSdbDirty) && (
                          <span className="text-[11px] font-semibold text-amber-700">
                            · Đã thay đổi (sẽ lưu khi bấm nút bên dưới)
                          </span>
                        )}
                      </div>

                      <label
                        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer select-none transition-colors ${
                          noSdbChecked
                            ? 'bg-red-600 text-white border-red-700 shadow-xs'
                            : 'bg-white text-red-700 border-red-300 hover:bg-red-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={noSdbChecked}
                          onChange={(e) => setNoSdbChecked(e.target.checked)}
                          className="w-4 h-4 accent-red-700 rounded cursor-pointer"
                        />
                        <span>KHÔNG NỘP SĐB (-10đ)</span>
                      </label>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 items-end">
                      {LESSON_FIELDS.map(({ field, shortLabel, badgeColor }) => {
                        const val = inlineLesson[field];
                        return (
                          <div key={field}>
                            <label className={`block text-xs font-semibold mb-1 ${badgeColor}`}>
                              {shortLabel}
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={30}
                              value={val}
                              onFocus={(e) => e.currentTarget.select()}
                              onChange={(e) => {
                                const nextVal = Math.max(0, Number(e.target.value) || 0);
                                setInlineLesson((prev) => ({ ...prev, [field]: nextVal }));
                              }}
                              className={`w-full px-3 py-2 text-center text-sm font-mono border rounded-lg tabular-nums transition-colors ${getLessonInputColorClass(field, val)}`}
                            />
                          </div>
                        );
                      })}

                      <div className="col-span-2">
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Ghi chú sổ đầu bài (lớp {currentClass.name})
                        </label>
                        <input
                          type="text"
                          value={inlineLesson.notes}
                          onChange={(e) =>
                            setInlineLesson((prev) => ({ ...prev, notes: e.target.value }))
                          }
                          placeholder="Ghi chú tiết học A/B/C/D..."
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Step 6: Count, Notes, Auto Score & Unified Submit */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-end pt-1">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Số lượt vi phạm
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={count}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setCount(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                    />
                  </div>

                  <div className="sm:col-span-4">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Ghi chú vi phạm (nếu có)
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Ghi chú thêm về lý do hoặc tiết học..."
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div className="sm:col-span-6 space-y-1.5">
                    {isOffSession &&
                      !editingOffSessionMode &&
                      existingDayPointsForSelected !== 0 &&
                      totalPreviewPoints !== 0 && (
                        <div className="px-3 py-1.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px] font-semibold text-amber-900 tabular-nums">
                          Cộng dồn Vắng Trái buổi: Đã có {existingDayPointsForSelected}đ + Mới{' '}
                          {totalPreviewPoints}đ ={' '}
                          <span className="font-bold text-red-700">
                            {existingDayPointsForSelected + totalPreviewPoints}đ
                          </span>
                        </div>
                      )}
                    <button
                      type="submit"
                      disabled={
                        saving ||
                        isWeekLocked ||
                        (selectedStudents.length === 0 &&
                          pendingDeleteRecords.length === 0 &&
                          !isInlineLessonDirty &&
                          !isNoSdbDirty) ||
                        (selectedStudents.length > 0 &&
                          selectedVTypeIds.length === 0 &&
                          !isUpdateExistingMode &&
                          pendingDeleteRecords.length === 0 &&
                          !isInlineLessonDirty &&
                          !isNoSdbDirty)
                      }
                      className={`w-full py-2.5 px-4 disabled:opacity-50 text-white text-xs sm:text-sm font-bold rounded-lg flex items-center justify-center gap-1.5 transition-colors tabular-nums text-center ${
                        (isUpdateExistingMode && selectedVTypeIds.length === 0) ||
                        (pendingDeleteRecords.length > 0 && selectedStudents.length === 0)
                          ? 'bg-red-600 hover:bg-red-700'
                          : 'bg-blue-700 hover:bg-blue-800'
                      }`}
                    >
                      {pendingDeleteRecords.length > 0 && selectedStudents.length === 0 ? (
                        <>
                          <Save className="w-4 h-4 shrink-0" />
                          <span>
                            LƯU THAY ĐỔI (XÓA {pendingDeleteRecords.length} LỖI) + SỔ ĐẦU BÀI (
                            {totalInlineSdbDisplayPenalty}đ)
                          </span>
                        </>
                      ) : isUpdateExistingMode && selectedVTypeIds.length === 0 ? (
                        <>
                          <Trash2 className="w-4 h-4 shrink-0" />
                          <span>
                            XÓA VI PHẠM ĐÃ BỎ ({existingViolationsForSelected.length}) + SỔ ĐẦU BÀI (
                            {totalInlineSdbDisplayPenalty}đ)
                          </span>
                        </>
                      ) : isUpdateExistingMode ? (
                        <>
                          <Check className="w-4 h-4 shrink-0" />
                          <span>
                            CẬP NHẬT VI PHẠM ({totalPreviewPoints}đ
                            {pendingDeleteRecords.length > 0
                              ? ` · XÓA ${pendingDeleteRecords.length} LỖI`
                              : ''}
                            ) + SỔ ĐẦU BÀI ({totalInlineSdbDisplayPenalty}đ)
                          </span>
                        </>
                      ) : (
                        <>
                          <Save className="w-4 h-4 shrink-0" />
                          <span>
                            LƯU VI PHẠM (
                            {totalPreviewPoints}đ
                            {isOffSession &&
                            !editingOffSessionMode &&
                            existingDayPointsForSelected !== 0 &&
                            totalPreviewPoints !== 0
                              ? ` · Cộng dồn ${existingDayPointsForSelected + totalPreviewPoints}đ`
                              : ''}
                            {pendingDeleteRecords.length > 0
                              ? ` · XÓA ${pendingDeleteRecords.length} LỖI`
                              : ''}
                            ) + SỔ ĐẦU BÀI ({totalInlineSdbDisplayPenalty}đ)
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          ) : (
            /* Read-only Class Lesson Book Overview for GVCN in Tab 1 */
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-blue-700" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Sổ đầu bài lớp phụ trách ngày {formatDateDDMMYYYY(date)}
                  </h3>
                </div>
                <DateInputWithDay
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {visibleClasses.map((cls) => {
                  const rec = lessonRecords.find(
                    (l) => !l.deleted && l.date === date && l.classId === cls.id
                  );
                  return (
                    <div
                      key={cls.id}
                      className="p-3 border border-slate-200 rounded-lg bg-slate-50 flex items-center justify-between text-xs"
                    >
                      <div>
                        <div className="font-bold text-slate-900">Lớp {cls.name}</div>
                        <div className="mt-1 flex items-center gap-2 font-mono tabular-nums">
                          <span className={rec?.countA ? 'text-emerald-700 font-bold' : 'text-slate-400'}>
                            A:{rec?.countA ?? 0}
                          </span>
                          <span className={rec?.countB ? 'text-amber-700 font-bold' : 'text-slate-400'}>
                            B:{rec?.countB ?? 0}
                          </span>
                          <span className={rec?.countC ? 'text-red-600 font-bold' : 'text-slate-400'}>
                            C:{rec?.countC ?? 0}
                          </span>
                          <span className={rec?.countD ? 'text-purple-700 font-bold' : 'text-slate-400'}>
                            D:{rec?.countD ?? 0}
                          </span>
                        </div>
                      </div>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          (rec?.totalPenalty ?? 0) < 0 ? 'text-red-600' : 'text-emerald-700'
                        }`}
                      >
                        {rec?.totalPenalty ?? 0}đ
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Filter Bar & Violation Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  Danh sách vi phạm ({filteredViolations.length} bản ghi)
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setFilterDate('');
                    setFilterWeekId('all');
                    setFilterMonth('');
                    setFilterGrade('all');
                    setFilterClassId('all');
                    setFilterVTypeId('all');
                    setFilterStudentQuery('');
                  }}
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  Xóa bộ lọc
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                <DateInputWithDay
                  value={filterDate}
                  onChange={(e) => setFilterDate(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                  title="Lọc theo ngày"
                />
                <select
                  value={filterWeekId}
                  onChange={(e) => setFilterWeekId(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="all">Tất cả tuần</option>
                  {weeks.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <input
                  type="month"
                  value={filterMonth}
                  onChange={(e) => setFilterMonth(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                  title="Lọc theo tháng"
                />
                <select
                  value={filterGrade}
                  onChange={(e) => setFilterGrade(e.target.value as 'all' | GradeLevel)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="all">Tất cả khối</option>
                  <option value="10">Khối 10</option>
                  <option value="11">Khối 11</option>
                  <option value="12">Khối 12</option>
                </select>
                <select
                  value={filterClassId}
                  onChange={(e) => setFilterClassId(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="all">Tất cả lớp</option>
                  {(isAdmin ? classes : classes.filter((c) => assignedClassIds.includes(c.id))).map(
                    (c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    )
                  )}
                </select>
                <select
                  value={filterVTypeId}
                  onChange={(e) => setFilterVTypeId(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="all">Tất cả loại lỗi</option>
                  {violationTypes.map((vt) => (
                    <option key={vt.id} value={vt.id}>
                      {vt.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={filterStudentQuery}
                  onChange={(e) => setFilterStudentQuery(e.target.value)}
                  placeholder="Tìm nhanh theo tên học sinh (có dấu hoặc không dấu)..."
                  className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-3 text-center">STT</th>
                    <th className="px-3 py-3">Ngày</th>
                    <th className="px-3 py-3">Buổi</th>
                    <th className="px-3 py-3">Tuần</th>
                    <th className="px-3 py-3">Lớp</th>
                    <th className="px-3 py-3">Họ và tên</th>
                    <th className="px-3 py-3">Vi phạm</th>
                    <th className="px-3 py-3 text-right">Số lượt</th>
                    <th className="px-3 py-3 text-right">Điểm trừ</th>
                    <th className="px-3 py-3">Ghi chú</th>
                    {isAdmin && <th className="px-3 py-3 text-right">Thao tác</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredViolations.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 11 : 10} className="px-4 py-10 text-center text-slate-500">
                        Không có bản ghi vi phạm nào khớp bộ lọc.
                      </td>
                    </tr>
                  ) : (
                    filteredViolations.slice(0, 200).map((v, idx) => {
                      const wk = weeks.find((w) => w.id === v.weekId);
                      return (
                        <tr key={v.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2.5 text-center text-slate-500 tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-xs tabular-nums">
                            {formatDateDDMMYYYY(v.date)}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span>{v.session === 'morning' ? 'Sáng' : 'Chiều'}</span>
                            {v.isOffSession && (
                              <span className="ml-1.5 px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 rounded">
                                Trái buổi
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-xs">{wk ? wk.name : v.weekId}</td>
                          <td className="px-3 py-2.5 font-bold text-slate-900">{v.className}</td>
                          <td className="px-3 py-2.5 font-medium text-slate-900">
                            <div>{v.studentName}</div>
                            {v.studentCode && (
                              <div className="text-[11px] text-slate-400 font-mono">
                                {v.studentCode}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-slate-800">{v.violationTypeName}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{v.count}</td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold text-red-600 tabular-nums">
                            {v.totalPoints}
                          </td>
                          <td
                            className="px-3 py-2.5 text-xs text-slate-600 max-w-[180px] truncate"
                            title={v.notes}
                          >
                            {v.notes || '—'}
                          </td>
                          {isAdmin && (
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingRecord(v);
                                  setEditSession(v.session || getDefaultSessionForGrade(v.grade));
                                  setEditIsOffSession(Boolean(v.isOffSession));
                                  setEditCount(v.count);
                                  setEditPointsPerUnit(v.pointsPerUnit);
                                  setEditNotes(v.notes || '');
                                }}
                                className="p-1.5 text-blue-700 hover:bg-blue-50 rounded"
                                title="Sửa"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(v)}
                                className="p-1.5 text-red-600 hover:bg-red-50 rounded"
                                title="Xóa"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Unsaved Changes Warning Modal */}
      {pendingUnsavedConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2.5 bg-amber-50">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900">Bạn chưa lưu thay đổi</h3>
            </div>
            <div className="p-5 space-y-3 text-xs sm:text-sm text-slate-700 leading-relaxed">
              <p>{pendingUnsavedConfirm.description}</p>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={discardAndApplyNavigation}
                className="px-3.5 py-2 text-xs font-semibold text-red-700 bg-white border border-red-300 hover:bg-red-50 rounded-lg"
              >
                Bỏ thay đổi &amp; chuyển
              </button>
              <button
                type="button"
                onClick={() => setPendingUnsavedConfirm(null)}
                className="px-4 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                Quay lại để lưu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Duplicate Warning Confirmation Modal */}
      <ConfirmDialog
        open={Boolean(pendingDuplicateConfirm)}
        title="Cảnh báo khả năng trùng lặp"
        message={pendingDuplicateConfirm?.warningMessage || ''}
        confirmLabel="Xác nhận vẫn lưu"
        danger={false}
        onConfirm={async () => {
          if (pendingDuplicateConfirm) {
            const { records: recs, deletes: dels } = pendingDuplicateConfirm;
            setPendingDuplicateConfirm(null);
            await executeSaveRecords(recs, dels);
          }
        }}
        onCancel={() => setPendingDuplicateConfirm(null)}
      />

      {/* Edit Violation Modal */}
      {editingRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-blue-700" />
                <h3 className="text-sm font-bold text-slate-900">Chỉnh sửa vi phạm</h3>
              </div>
              <button
                onClick={() => setEditingRecord(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="p-5 space-y-3.5">
              <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded-lg border border-slate-200">
                <div className="font-bold text-slate-900">
                  {editingRecord.studentName} — Lớp {editingRecord.className}
                </div>
                <div className="mt-0.5">
                  {editingRecord.violationTypeName} · Ngày {formatDateDDMMYYYY(editingRecord.date)}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Buổi học (Mặc định: {editingRecord.grade === '10' ? 'Chiều' : 'Sáng'})
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const mainSession = getDefaultSessionForGrade(editingRecord.grade);
                      setEditIsOffSession(false);
                      setEditSession(mainSession);
                    }}
                    className={`w-full py-2 text-xs font-semibold rounded-lg border ${
                      !editIsOffSession
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-slate-100 text-slate-500 border-slate-300 hover:bg-slate-200'
                    }`}
                  >
                    {editingRecord.grade === '10' ? 'Chiều' : 'Sáng'}
                  </button>
                </div>
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      const mainSession = getDefaultSessionForGrade(editingRecord.grade);
                      const oppositeSession: SessionTime =
                        mainSession === 'morning' ? 'afternoon' : 'morning';
                      const nextOff = !editIsOffSession;
                      setEditIsOffSession(nextOff);
                      setEditSession(nextOff ? oppositeSession : mainSession);
                    }}
                    className={`w-full py-2 px-3 text-xs font-semibold rounded-lg border flex items-center justify-center gap-1.5 ${
                      editIsOffSession
                        ? 'bg-amber-50 border-amber-500 text-amber-900'
                        : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded border flex items-center justify-center ${
                        editIsOffSession
                          ? 'bg-amber-600 border-amber-600 text-white'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {editIsOffSession && <Check className="w-2.5 h-2.5" />}
                    </span>
                    Vắng Trái buổi
                    {editIsOffSession ? ` (${editSession === 'morning' ? 'Sáng' : 'Chiều'})` : ''}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Số lượt</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={editCount}
                    onChange={(e) => setEditCount(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Điểm mỗi lượt
                  </label>
                  <input
                    type="number"
                    value={editPointsPerUnit}
                    onChange={(e) => setEditPointsPerUnit(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Ghi chú</label>
                <input
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingRecord(null)}
                  className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white rounded-lg"
                >
                  Cập nhật ({editCount * editPointsPerUnit}đ)
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Xác nhận xóa vi phạm"
        message={`Bạn có chắc muốn xóa bản ghi vi phạm "${deleteTarget?.violationTypeName}" của học sinh ${deleteTarget?.studentName} (${deleteTarget?.className}) ngày ${formatDateDDMMYYYY(deleteTarget?.date)}?`}
        confirmLabel="Xóa bản ghi"
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
