import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Edit3,
  Plus,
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
import { GradeLevel, SessionTime, Student, ViolationRecord } from '../types';
import {
  findWeekForDate,
  formatDateDDMMYYYY,
  getNowISO,
  getTodayISO_VN,
  makeSafeId,
  matchesVietnameseSearch,
  removeVietnameseTones,
} from '../utils/vietnamese';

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
    showToast,
  } = useApp();

  const isAdmin = effectiveRole === 'admin';

  // Entry Mode: by_class (fast mobile/desktop) or school_wide (search across school)
  const [entryMode, setEntryMode] = useState<'by_class' | 'school_wide'>('by_class');
  const [batchMultiStudent, setBatchMultiStudent] = useState(false);

  // Step 1-5 Form state (persists Date, Session, Class after save!)
  const [date, setDate] = useState(getTodayISO_VN());
  const [session, setSession] = useState<SessionTime>('morning');
  const [gradeSelect, setGradeSelect] = useState<'all' | GradeLevel>('all');
  const [classId, setClassId] = useState(classes[0]?.id || 'class_10A1');

  const [studentQuery, setStudentQuery] = useState('');
  const [selectedStudents, setSelectedStudents] = useState<Student[]>([]);
  const [selectedVTypeIds, setSelectedVTypeIds] = useState<string[]>(['vt_vang_p']);
  const [customPointsMap, setCustomPointsMap] = useState<Record<string, number>>({});
  const [count, setCount] = useState(1);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [syncedExistingKey, setSyncedExistingKey] = useState<string | null>(null);

  // Duplicate warning modal
  const [pendingDuplicateConfirm, setPendingDuplicateConfirm] = useState<{
    records: ViolationRecord[];
    warningMessage: string;
  } | null>(null);

  // Filters for table
  const [filterDate, setFilterDate] = useState('');
  const [filterWeekId, setFilterWeekId] = useState('all');
  const [filterMonth, setFilterMonth] = useState('');
  const [filterGrade, setFilterGrade] = useState<'all' | GradeLevel>('all');
  const [filterClassId, setFilterClassId] = useState('all');
  const [filterStudentQuery, setFilterStudentQuery] = useState('');
  const [filterVTypeId, setFilterVTypeId] = useState('all');

  // Edit & Delete
  const [editingRecord, setEditingRecord] = useState<ViolationRecord | null>(null);
  const [editCount, setEditCount] = useState(1);
  const [editPointsPerUnit, setEditPointsPerUnit] = useState(-1);
  const [editNotes, setEditNotes] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ViolationRecord | null>(null);

  if (effectiveRole === 'public') {
    return (
      <AccessGate
        title="Điểm danh và vi phạm là dữ liệu nội bộ"
        description="Vui lòng đăng nhập bằng tài khoản Quản trị viên Đoàn trường để ghi nhận vi phạm, hoặc tài khoản Giáo viên chủ nhiệm để theo dõi tình hình lớp mình."
      />
    );
  }

  const detectedWeek = useMemo(
    () => findWeekForDate(date, weeks) || weeks[weeks.length - 1],
    [date, weeks]
  );

  const isWeekLocked = detectedWeek?.status === 'finalized';

  const activeViolationTypes = useMemo(
    () => violationTypes.filter((v) => v.active),
    [violationTypes]
  );

  const defaultExcusedTypeId = useMemo(() => {
    const match =
      activeViolationTypes.find(
        (v) =>
          v.isAbsenceExcused ||
          v.id === 'vt_vang_p' ||
          removeVietnameseTones(v.name).includes('vang co phep')
      ) || activeViolationTypes[0];
    return match?.id || 'vt_vang_p';
  }, [activeViolationTypes]);

  const singleSelectedStudent =
    !batchMultiStudent && selectedStudents.length === 1 ? selectedStudents[0] : null;

  const existingViolationsForSelected = useMemo(() => {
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

  const matchViolationTypeId = (v: ViolationRecord): string => {
    const byId = activeViolationTypes.find((t) => t.id === v.violationTypeId);
    if (byId) return byId.id;
    const norm = removeVietnameseTones(v.violationTypeName || '');
    const byName = activeViolationTypes.find((t) => removeVietnameseTones(t.name) === norm);
    return byName?.id || v.violationTypeId || '';
  };

  useEffect(() => {
    if (!singleSelectedStudent) {
      if (syncedExistingKey !== null) {
        setSyncedExistingKey(null);
        setSelectedVTypeIds([defaultExcusedTypeId]);
        setCustomPointsMap({});
        setCount(1);
        setNotes('');
      }
      return;
    }

    const nextKey = `${date}__${singleSelectedStudent.id}`;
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
      setSelectedVTypeIds([defaultExcusedTypeId]);
      setCustomPointsMap({});
      setCount(1);
      setNotes('');
    }
  }, [
    singleSelectedStudent,
    date,
    existingViolationsForSelected,
    syncedExistingKey,
    defaultExcusedTypeId,
    activeViolationTypes,
  ]);

  // Keep initial default aligned if violationTypes loaded with custom ID for Vắng có phép
  useEffect(() => {
    if (
      syncedExistingKey === null &&
      selectedStudents.length === 0 &&
      selectedVTypeIds.length === 1 &&
      selectedVTypeIds[0] === 'vt_vang_p' &&
      defaultExcusedTypeId !== 'vt_vang_p'
    ) {
      setSelectedVTypeIds([defaultExcusedTypeId]);
    }
  }, [defaultExcusedTypeId, syncedExistingKey, selectedStudents.length, selectedVTypeIds]);

  const studentDateViolationSummary = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const v of violations) {
      if (v.deleted || v.date !== date) continue;
      const key = v.studentId
        ? v.studentId
        : `${v.classId}__${removeVietnameseTones(v.studentName)}`;
      const arr = map.get(key) || [];
      arr.push(v.violationTypeName);
      map.set(key, arr);
    }
    return map;
  }, [violations, date]);

  const filteredClassesForSelect = useMemo(() => {
    const base = isAdmin ? classes : classes.filter((c) => assignedClassIds.includes(c.id));
    if (gradeSelect === 'all') return base;
    return base.filter((c) => c.grade === gradeSelect);
  }, [classes, isAdmin, assignedClassIds, gradeSelect]);

  const currentClass = classes.find((c) => c.id === classId) || filteredClassesForSelect[0];

  // Student candidates based on entryMode
  const candidateStudents = useMemo(() => {
    const activeStudents = students.filter((s) => !s.deleted && s.status === 'active');
    if (entryMode === 'by_class') {
      return activeStudents
        .filter((s) => s.classId === currentClass?.id)
        .filter((s) => matchesVietnameseSearch(`${s.fullName} ${s.studentCode}`, studentQuery))
        .sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi'));
    }
    // school_wide quick search
    if (!studentQuery.trim()) return [];
    return activeStudents
      .filter((s) => matchesVietnameseSearch(`${s.fullName} ${s.studentCode} ${s.className}`, studentQuery))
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

  const toggleStudentSelection = (stu: Student) => {
    if (entryMode === 'school_wide') {
      setClassId(stu.classId);
    }
    if (!batchMultiStudent) {
      setSelectedStudents([stu]);
      return;
    }
    setSelectedStudents((prev) =>
      prev.some((x) => x.id === stu.id) ? prev.filter((x) => x.id !== stu.id) : [...prev, stu]
    );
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
    return selectedVTypeIds.reduce((sum, vtId) => sum + getPointsForType(vtId) * count, 0);
  }, [selectedVTypeIds, customPointsMap, count, activeViolationTypes]);

  const executeSaveRecords = async (records: ViolationRecord[]) => {
    setSaving(true);
    try {
      for (const rec of records) {
        await upsertDocument(
          'violations',
          rec,
          `Ghi nhận vi phạm: ${rec.studentName} (${rec.className}) - ${rec.violationTypeName} (${rec.totalPoints}đ)`,
          true
        );
      }
      showToast(`Đã lưu ${records.length} bản ghi vi phạm thành công!`);
      // Keep date, session, and classId; clear student selection & reset default to Vắng có phép
      setSelectedStudents([]);
      setStudentQuery('');
      setCount(1);
      setNotes('');
      setCustomPointsMap({});
      setSyncedExistingKey(null);
      setSelectedVTypeIds([defaultExcusedTypeId]);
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
    if (selectedStudents.length === 0) {
      showToast('Vui lòng chọn ít nhất một học sinh.', 'error');
      return;
    }
    if (!detectedWeek) {
      showToast('Chưa xác định được tuần thi đua cho ngày đã chọn.', 'error');
      return;
    }

    // If editing/removing existing violations for a single student on this date
    if (singleSelectedStudent && existingViolationsForSelected.length > 0) {
      setSaving(true);
      try {
        const selectedSet = new Set(selectedVTypeIds);
        const existingByTypeId = new Map<string, ViolationRecord[]>();
        const recordsToSoftDelete: ViolationRecord[] = [];

        for (const ev of existingViolationsForSelected) {
          const matchedId = matchViolationTypeId(ev);
          const isRenderedType = Boolean(matchedId && activeViolationTypes.some((t) => t.id === matchedId));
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

        for (const ev of recordsToSoftDelete) {
          await softDeleteDocument(
            'violations',
            ev.id,
            `Xóa vi phạm cũ "${ev.violationTypeName}" của ${ev.studentName} (${ev.className}) ngày ${formatDateDDMMYYYY(ev.date)}`,
            ev as unknown as Record<string, unknown>
          );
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
            const cleanExistingNote = (primary.notes || '').startsWith('Nguồn:') ? '' : (primary.notes || '');
            if (
              primary.count !== count ||
              primary.pointsPerUnit !== ptsPerUnit ||
              cleanExistingNote !== trimmedNote
            ) {
              const updatedRec: ViolationRecord = {
                ...primary,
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

        if (deletedCount > 0 && createdCount === 0 && updatedCount === 0) {
          showToast(`Đã bỏ ${deletedCount} vi phạm cũ của ${singleSelectedStudent.fullName}.`);
        } else if (deletedCount > 0 || updatedCount > 0 || createdCount > 0) {
          const parts: string[] = [];
          if (createdCount > 0) parts.push(`thêm ${createdCount}`);
          if (updatedCount > 0) parts.push(`sửa ${updatedCount}`);
          if (deletedCount > 0) parts.push(`bỏ ${deletedCount}`);
          showToast(`Đã cập nhật vi phạm cho ${singleSelectedStudent.fullName} (${parts.join(', ')}).`);
        } else {
          showToast('Không có thay đổi nào so với vi phạm đã ghi.', 'info');
        }

        setSelectedStudents([]);
        setStudentQuery('');
        setCount(1);
        setNotes('');
        setCustomPointsMap({});
        setSyncedExistingKey(null);
        setSelectedVTypeIds([defaultExcusedTypeId]);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Lỗi khi cập nhật vi phạm.', 'error');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (selectedVTypeIds.length === 0) {
      showToast('Vui lòng chọn ít nhất một nội dung vi phạm.', 'error');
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

        const isDup = violations.some(
          (v) =>
            !v.deleted &&
            v.date === date &&
            (v.studentId === stu.id || v.studentName === stu.fullName) &&
            v.classId === stu.classId &&
            v.violationTypeName === vt.name
        );
        if (isDup) {
          duplicateWarnings.push(`${stu.fullName} (${stu.className}) — ${vt.name}`);
        }

        recordsToSave.push({
          id: makeSafeId(`viol_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
          date,
          weekId: detectedWeek.id,
          session,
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
        warningMessage: `Phát hiện bản ghi có khả năng trùng lặp trong ngày ${formatDateDDMMYYYY(date)}: ${duplicateWarnings.join(', ')}. Bạn có chắc chắn đây là lần vi phạm khác và muốn tiếp tục lưu không?`,
      });
      return;
    }

    await executeSaveRecords(recordsToSave);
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
      .filter((v) => matchesVietnameseSearch(`${v.studentName} ${v.studentCode || ''} ${v.className}`, filterStudentQuery))
      .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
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
      showToast('Đã xóa bản ghi vi phạm (có thể khôi phục trong Cài đặt).');
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xóa bản ghi.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Admin Fast Entry Panel */}
      {isAdmin && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Ghi nhận điểm danh và vi phạm hằng ngày</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {detectedWeek
                  ? `Tự động xác định: ${detectedWeek.name} (${formatDateDDMMYYYY(detectedWeek.startDate)} – ${formatDateDDMMYYYY(detectedWeek.endDate)})`
                  : 'Chưa có tuần thi đua khớp ngày đã chọn'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setEntryMode('by_class');
                    setSelectedStudents([]);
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
                    setEntryMode('school_wide');
                    setBatchMultiStudent(false);
                    setSelectedStudents([]);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    entryMode === 'school_wide' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Tìm nhanh toàn trường
                </button>
              </div>

              {entryMode === 'by_class' && (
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
                  {batchMultiStudent ? 'Đang chọn nhiều HS' : 'Chọn nhiều HS cùng lớp'}
                </button>
              )}
            </div>
          </div>

          {isWeekLocked && (
            <div className="mx-5 mt-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {detectedWeek?.name} đang ở trạng thái Đã tổng kết (khóa). Để nhập thêm hoặc sửa vi phạm tuần này, vui lòng mở khóa tuần trong Cài đặt hệ thống.
              </span>
            </div>
          )}

          <form onSubmit={handleSubmitViolation} className="p-5 space-y-5">
            {/* Step 1 & 2: Date, Session, Grade, Class */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">1. Ngày ghi nhận</label>
                <DateInputWithDay
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Buổi học</label>
                <div className="grid grid-cols-2 gap-2">
                  {(['morning', 'afternoon'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSession(s)}
                      className={`py-2.5 text-xs font-semibold rounded-lg border transition-colors ${
                        session === s
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {s === 'morning' ? 'Sáng' : 'Chiều'}
                    </button>
                  ))}
                </div>
              </div>

              {entryMode === 'by_class' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">2. Khối lớp</label>
                    <select
                      value={gradeSelect}
                      onChange={(e) => {
                        const g = e.target.value as 'all' | GradeLevel;
                        setGradeSelect(g);
                        const firstMatch = classes.find((c) => g === 'all' || c.grade === g);
                        if (firstMatch) setClassId(firstMatch.id);
                        setSelectedStudents([]);
                      }}
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="all">Tất cả khối</option>
                      <option value="10">Khối 10</option>
                      <option value="11">Khối 11</option>
                      <option value="12">Khối 12</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Chọn lớp</label>
                    <select
                      value={currentClass?.id || ''}
                      onChange={(e) => {
                        setClassId(e.target.value);
                        setSelectedStudents([]);
                      }}
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white font-bold text-blue-800"
                    >
                      {filteredClassesForSelect.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}
            </div>

            {/* Step 3: Search and Select Student */}
            <div className="space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700">
                  3. {entryMode === 'by_class' ? `Tìm & chọn học sinh lớp ${currentClass?.name}` : 'Tìm tên học sinh toàn trường (tự động nhận lớp)'}
                </label>
                {selectedStudents.length > 0 && (
                  <span className="text-xs font-semibold text-blue-700">
                    Đã chọn: {selectedStudents.map((s) => `${s.fullName} (${s.className})`).join(', ')}
                  </span>
                )}
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={studentQuery}
                  onChange={(e) => setStudentQuery(e.target.value)}
                  placeholder="Gõ tên có dấu hoặc không dấu, họ đệm, hoặc mã HS..."
                  className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                {candidateStudents.length === 0 ? (
                  <div className="p-3 text-xs text-slate-500 text-center">
                    {entryMode === 'school_wide' && !studentQuery.trim()
                      ? 'Nhập tên học sinh để tìm trên toàn trường.'
                      : 'Không tìm thấy học sinh phù hợp (hãy kiểm tra lại danh sách học sinh của lớp).'}
                  </div>
                ) : (
                  candidateStudents.map((stu) => {
                    const isSelected = selectedStudents.some((x) => x.id === stu.id);
                    const isDupName =
                      (sameNameCounts.get(`${stu.classId}_${removeVietnameseTones(stu.fullName)}`) || 0) > 1;
                    const existingOnDate =
                      studentDateViolationSummary.get(stu.id) ||
                      studentDateViolationSummary.get(`${stu.classId}__${removeVietnameseTones(stu.fullName)}`) ||
                      [];
                    return (
                      <button
                        key={stu.id}
                        type="button"
                        onClick={() => toggleStudentSelection(stu)}
                        className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between text-sm transition-colors ${
                          isSelected ? 'bg-blue-50 text-blue-900 font-semibold' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              isSelected ? 'bg-blue-700 border-blue-700 text-white' : 'border-slate-300 bg-white'
                            }`}
                          >
                            {isSelected && <Check className="w-3 h-3" />}
                          </span>
                          <span className="truncate">{stu.fullName}</span>
                          {isDupName && (
                            <span className="text-xs text-amber-700 font-normal shrink-0">
                              (Trùng tên)
                            </span>
                          )}
                          {existingOnDate.length > 0 && (
                            <span className="px-1.5 py-0.5 text-[11px] font-semibold bg-amber-100 text-amber-800 rounded shrink-0">
                              Đã ghi: {existingOnDate.join(', ')}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-xs text-slate-500 shrink-0 font-mono">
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

            {/* Step 4: Violation Type(s) */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-slate-700">
                  4. Chọn nội dung vi phạm (mặc định: Vắng có phép; có thể chọn hoặc bỏ nhiều lỗi)
                </label>
                {existingViolationsForSelected.length > 0 && (
                  <span className="text-xs font-semibold text-amber-700">
                    Đang hiển thị {existingViolationsForSelected.length} vi phạm đã ghi ngày {formatDateDDMMYYYY(date)}
                  </span>
                )}
              </div>

              {existingViolationsForSelected.length > 0 && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className="font-bold">{singleSelectedStudent?.fullName}</span> đã có vi phạm ngày{' '}
                    <span className="font-semibold">{formatDateDDMMYYYY(date)}</span>:{' '}
                    <span className="font-semibold">
                      {existingViolationsForSelected
                        .map((ev) => `${ev.violationTypeName} (${ev.totalPoints}đ)`)
                        .join(', ')}
                    </span>
                    . Nhấn vào vi phạm đang chọn để bỏ vi phạm cũ (hoặc chọn thêm vi phạm đúng) rồi bấm Lưu.
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                {activeViolationTypes.map((vt) => {
                  const active = selectedVTypeIds.includes(vt.id);
                  const wasRecorded = existingViolationsForSelected.some(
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
                          <div className="text-xs font-semibold text-slate-900 leading-snug">{vt.name}</div>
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

            {/* Step 5 & 6: Count, Notes, Auto Score & Submit */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5 items-end pt-1">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Số lượt vi phạm</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={count}
                  onChange={(e) => setCount(Math.max(1, Number(e.target.value)))}
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Ghi chú (nếu có)</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ghi chú thêm về lý do hoặc tiết học..."
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={
                  saving ||
                  selectedStudents.length === 0 ||
                  isWeekLocked ||
                  (selectedVTypeIds.length === 0 && existingViolationsForSelected.length === 0)
                }
                className={`w-full py-2.5 px-4 disabled:opacity-50 text-white text-sm font-bold rounded-lg flex items-center justify-center gap-2 transition-colors ${
                  existingViolationsForSelected.length > 0 && selectedVTypeIds.length === 0
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-blue-700 hover:bg-blue-800'
                }`}
              >
                {existingViolationsForSelected.length > 0 && selectedVTypeIds.length === 0 ? (
                  <>
                    <Trash2 className="w-4 h-4" />
                    XÓA VI PHẠM ĐÃ BỎ ({existingViolationsForSelected.length} lỗi)
                  </>
                ) : existingViolationsForSelected.length > 0 ? (
                  <>
                    <Check className="w-4 h-4" />
                    CẬP NHẬT VI PHẠM ({totalPreviewPoints}đ)
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    LƯU VI PHẠM ({totalPreviewPoints}đ)
                  </>
                )}
              </button>
            </div>
          </form>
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
              {(isAdmin ? classes : classes.filter((c) => assignedClassIds.includes(c.id))).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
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
                      <td className="px-3 py-2.5 text-center text-slate-500 tabular-nums">{idx + 1}</td>
                      <td className="px-3 py-2.5 font-mono text-xs tabular-nums">{formatDateDDMMYYYY(v.date)}</td>
                      <td className="px-3 py-2.5">{v.session === 'morning' ? 'Sáng' : 'Chiều'}</td>
                      <td className="px-3 py-2.5 text-xs">{wk ? wk.name : v.weekId}</td>
                      <td className="px-3 py-2.5 font-bold text-slate-900">{v.className}</td>
                      <td className="px-3 py-2.5 font-medium text-slate-900">
                        <div>{v.studentName}</div>
                        {v.studentCode && (
                          <div className="text-[11px] text-slate-400 font-mono">{v.studentCode}</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-800">{v.violationTypeName}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{v.count}</td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-red-600 tabular-nums">
                        {v.totalPoints}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600 max-w-[180px] truncate" title={v.notes}>
                        {v.notes || '—'}
                      </td>
                      {isAdmin && (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRecord(v);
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

      {/* Duplicate Warning Confirmation Modal */}
      <ConfirmDialog
        open={Boolean(pendingDuplicateConfirm)}
        title="Cảnh báo khả năng trùng lặp"
        message={pendingDuplicateConfirm?.warningMessage || ''}
        confirmLabel="Xác nhận vẫn lưu"
        danger={false}
        onConfirm={async () => {
          if (pendingDuplicateConfirm) {
            const recs = pendingDuplicateConfirm.records;
            setPendingDuplicateConfirm(null);
            await executeSaveRecords(recs);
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
              <button onClick={() => setEditingRecord(null)} className="p-1 text-slate-400 hover:text-slate-700">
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
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Số lượt</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={editCount}
                    onChange={(e) => setEditCount(Math.max(1, Number(e.target.value)))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Điểm mỗi lượt</label>
                  <input
                    type="number"
                    value={editPointsPerUnit}
                    onChange={(e) => setEditPointsPerUnit(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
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
