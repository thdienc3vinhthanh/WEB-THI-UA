import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckSquare, Trash2, X } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { clearClassesDataBatch, syncClassStudentCounts } from '../services/firestoreService';

interface ClearClassDataModalProps {
  open: boolean;
  initialSelectedClassIds?: string[];
  onClose: () => void;
}

export function ClearClassDataModal({
  open,
  initialSelectedClassIds = [],
  onClose,
}: ClearClassDataModalProps) {
  const {
    classes,
    students,
    violations,
    lessonRecords,
    cleaningRecords,
    participations,
    bonusRecords,
    weeklyResults,
    refreshStudents,
    refreshAllData,
    showToast,
  } = useApp();

  const [selectedClassIds, setSelectedClassIds] = useState<string[]>(initialSelectedClassIds);
  const [clearStudents, setClearStudents] = useState(true);
  const [clearCompetitionData, setClearCompetitionData] = useState(false);
  const [deleteClassRows, setDeleteClassRows] = useState(false);
  const [confirmStep, setConfirmStep] = useState(false);
  const [processing, setProcessing] = useState(false);
  const prevOpenRef = useRef(false);

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setSelectedClassIds(initialSelectedClassIds);
      setClearStudents(true);
      setClearCompetitionData(false);
      setDeleteClassRows(false);
      setConfirmStep(false);
    }
    prevOpenRef.current = open;
  }, [open, initialSelectedClassIds]);

  const classStudentCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of students) {
      if (!s.deleted) {
        map.set(s.classId, (map.get(s.classId) || 0) + 1);
      }
    }
    return map;
  }, [students]);

  const targetSummary = useMemo(() => {
    const selectedSet = new Set(selectedClassIds);
    const stuIds = students.filter((s) => selectedSet.has(s.classId)).map((s) => s.id);
    const violIds = violations.filter((v) => selectedSet.has(v.classId)).map((v) => v.id);
    const lessonIds = lessonRecords.filter((l) => selectedSet.has(l.classId)).map((l) => l.id);
    const cleanIds = cleaningRecords.filter((c) => selectedSet.has(c.classId)).map((c) => c.id);
    const partIds = participations.filter((p) => selectedSet.has(p.classId)).map((p) => p.id);
    const bonusIds = bonusRecords.filter((b) => selectedSet.has(b.classId)).map((b) => b.id);
    const weekResIds = weeklyResults.filter((w) => selectedSet.has(w.classId)).map((w) => w.id);

    const competitionCount =
      violIds.length +
      lessonIds.length +
      cleanIds.length +
      partIds.length +
      bonusIds.length +
      weekResIds.length;

    return {
      stuIds,
      violIds,
      lessonIds,
      cleanIds,
      partIds,
      bonusIds,
      weekResIds,
      competitionCount,
    };
  }, [
    selectedClassIds,
    students,
    violations,
    lessonRecords,
    cleaningRecords,
    participations,
    bonusRecords,
    weeklyResults,
  ]);

  if (!open) return null;

  const toggleClass = (id: string) => {
    setConfirmStep(false);
    setSelectedClassIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const selectAllClasses = () => {
    setConfirmStep(false);
    setSelectedClassIds(classes.map((c) => c.id));
  };

  const selectByGrade = (grade: '10' | '11' | '12') => {
    setConfirmStep(false);
    const gradeIds = classes.filter((c) => c.grade === grade).map((c) => c.id);
    setSelectedClassIds((prev) => Array.from(new Set([...prev, ...gradeIds])));
  };

  const clearSelection = () => {
    setConfirmStep(false);
    setSelectedClassIds([]);
  };

  const selectedClassNames = classes
    .filter((c) => selectedClassIds.includes(c.id))
    .map((c) => c.name);

  const nothingChecked = !clearStudents && !clearCompetitionData && !deleteClassRows;

  const handleExecuteClear = async () => {
    if (selectedClassIds.length === 0 || nothingChecked) return;
    setProcessing(true);
    try {
      const groups: Array<{ collectionName: string; ids: string[] }> = [];
      if (clearStudents && targetSummary.stuIds.length > 0) {
        groups.push({ collectionName: 'students', ids: targetSummary.stuIds });
      }
      if (clearCompetitionData) {
        if (targetSummary.violIds.length > 0) {
          groups.push({ collectionName: 'violations', ids: targetSummary.violIds });
        }
        if (targetSummary.lessonIds.length > 0) {
          groups.push({ collectionName: 'lesson_records', ids: targetSummary.lessonIds });
        }
        if (targetSummary.cleanIds.length > 0) {
          groups.push({ collectionName: 'cleaning_records', ids: targetSummary.cleanIds });
        }
        if (targetSummary.partIds.length > 0) {
          groups.push({ collectionName: 'activity_participation', ids: targetSummary.partIds });
        }
        if (targetSummary.bonusIds.length > 0) {
          groups.push({ collectionName: 'bonus_records', ids: targetSummary.bonusIds });
        }
        if (targetSummary.weekResIds.length > 0) {
          groups.push({ collectionName: 'weekly_results', ids: targetSummary.weekResIds });
        }
      }
      if (deleteClassRows && selectedClassIds.length > 0) {
        groups.push({ collectionName: 'classes', ids: selectedClassIds });
      }

      const resetCountClassIds =
        clearStudents && !deleteClassRows ? selectedClassIds : [];

      const deletedTotal = await clearClassesDataBatch({
        groups,
        resetCountClassIds,
        summary: `Xóa dữ liệu ${selectedClassNames.length} lớp (${selectedClassNames.slice(0, 8).join(', ')}${selectedClassNames.length > 8 ? '...' : ''}) — ${clearStudents ? 'Học sinh' : ''}${clearCompetitionData ? ', Thi đua/Nề nếp' : ''}${deleteClassRows ? ', Xóa lớp' : ''}`,
      });

      if (clearStudents && !deleteClassRows) {
        const selectedSet = new Set(selectedClassIds);
        const remainingStudents = students.filter((s) => !selectedSet.has(s.classId));
        await syncClassStudentCounts(classes, remainingStudents);
      }
      if (clearStudents) {
        await refreshStudents();
      }
      if (clearCompetitionData) {
        await refreshAllData();
      }

      showToast(
        `Đã xóa dữ liệu của ${selectedClassNames.length} lớp (${deletedTotal} bản ghi).`
      );
      setConfirmStep(false);
      onClose();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Lỗi khi xóa dữ liệu các lớp.',
        'error'
      );
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <Trash2 className="w-5 h-5 text-red-600" />
            <h3 className="text-sm font-bold text-slate-900">
              Xóa dữ liệu các lớp
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* Step 1: Select Classes */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">
                1. Chọn các lớp cần xóa dữ liệu ({selectedClassIds.length}/{classes.length} lớp)
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={selectAllClasses}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 rounded border border-blue-200"
                >
                  Chọn tất cả ({classes.length})
                </button>
                <button
                  type="button"
                  onClick={() => selectByGrade('10')}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded"
                >
                  + Khối 10
                </button>
                <button
                  type="button"
                  onClick={() => selectByGrade('11')}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded"
                >
                  + Khối 11
                </button>
                <button
                  type="button"
                  onClick={() => selectByGrade('12')}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded"
                >
                  + Khối 12
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-white hover:bg-slate-50 text-slate-600 rounded border border-slate-300"
                >
                  Bỏ chọn
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 max-h-56 overflow-y-auto p-3 border border-slate-200 rounded-lg bg-slate-50">
              {classes.map((cls) => {
                const checked = selectedClassIds.includes(cls.id);
                const stuCount = classStudentCounts.get(cls.id) || 0;
                return (
                  <label
                    key={cls.id}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'bg-red-50 border-red-400 text-red-900 font-semibold'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleClass(cls.id)}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-red-600 focus:ring-red-500"
                    />
                    <div className="min-w-0">
                      <div className="truncate">{cls.name}</div>
                      <div className="text-[10px] text-slate-500 font-normal">
                        {stuCount} HS
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Step 2: Data scopes */}
          <div className="space-y-2.5">
            <span className="block text-xs font-bold text-slate-800">
              2. Chọn loại dữ liệu muốn xóa ở các lớp đã chọn
            </span>

            <label className="flex items-start gap-3 p-3 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={clearStudents}
                onChange={(e) => {
                  setClearStudents(e.target.checked);
                  setConfirmStep(false);
                }}
                className="mt-0.5 w-4 h-4 rounded border-slate-300 text-red-600 focus:ring-red-500"
              />
              <div className="text-xs">
                <div className="font-bold text-slate-900">
                  Danh sách học sinh ({targetSummary.stuIds.length} học sinh)
                </div>
                <div className="text-slate-500 mt-0.5">
                  Xóa toàn bộ học sinh của các lớp đã chọn và đưa sĩ số lớp về 0 để nhập lại danh sách mới.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={clearCompetitionData}
                onChange={(e) => {
                  setClearCompetitionData(e.target.checked);
                  setConfirmStep(false);
                }}
                className="mt-0.5 w-4 h-4 rounded border-slate-300 text-red-600 focus:ring-red-500"
              />
              <div className="text-xs">
                <div className="font-bold text-slate-900">
                  Dữ liệu nề nếp & thi đua ({targetSummary.competitionCount} bản ghi)
                </div>
                <div className="text-slate-500 mt-0.5">
                  Bao gồm vi phạm ({targetSummary.violIds.length}), sổ đầu bài ({targetSummary.lessonIds.length}), vệ sinh ({targetSummary.cleanIds.length}), phong trào ({targetSummary.partIds.length}), điểm cộng ({targetSummary.bonusIds.length}) và kết quả tuần ({targetSummary.weekResIds.length}).
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3 border border-red-200 bg-red-50/40 rounded-lg hover:bg-red-50/70 cursor-pointer">
              <input
                type="checkbox"
                checked={deleteClassRows}
                onChange={(e) => {
                  setDeleteClassRows(e.target.checked);
                  setConfirmStep(false);
                }}
                className="mt-0.5 w-4 h-4 rounded border-red-300 text-red-600 focus:ring-red-500"
              />
              <div className="text-xs">
                <div className="font-bold text-red-800">
                  Xóa luôn tên lớp khỏi danh sách lớp học ({selectedClassIds.length} lớp)
                </div>
                <div className="text-red-700 mt-0.5">
                  Chỉ chọn mục này nếu bạn muốn xóa hẳn lớp đó khỏi hệ thống (không giữ lại vỏ lớp trống).
                </div>
              </div>
            </label>
          </div>

          {confirmStep && (
            <div className="p-4 bg-red-50 border border-red-300 rounded-lg space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-red-800">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Xác nhận xóa vĩnh viễn dữ liệu của {selectedClassNames.length} lớp?
                </span>
              </div>
              <p className="text-xs text-red-700">
                Các lớp đã chọn: <strong>{selectedClassNames.join(', ')}</strong>. Thao tác này sẽ xóa vĩnh viễn dữ liệu đã đánh dấu và không thể hoàn tác.
              </p>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <CheckSquare className="w-3.5 h-3.5 text-slate-400" />
            <span>Đã chọn {selectedClassIds.length} lớp</span>
          </div>

          <div className="flex items-center gap-2">
            {confirmStep ? (
              <>
                <button
                  type="button"
                  disabled={processing}
                  onClick={() => setConfirmStep(false)}
                  className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 bg-white"
                >
                  Quay lại
                </button>
                <button
                  type="button"
                  disabled={processing}
                  onClick={handleExecuteClear}
                  className="px-4 py-2 text-xs font-bold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg"
                >
                  {processing ? 'Đang xóa dữ liệu...' : 'Xác nhận xóa vĩnh viễn'}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 bg-white"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  disabled={selectedClassIds.length === 0 || nothingChecked}
                  onClick={() => setConfirmStep(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa dữ liệu đã chọn
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
