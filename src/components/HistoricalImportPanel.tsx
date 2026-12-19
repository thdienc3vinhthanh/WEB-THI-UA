import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  DatabaseBackup,
  Download,
  Eye,
  FileSpreadsheet,
  GitCompare,
  History,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { PRESET_SCHOOL_YEARS } from '../constants/schoolData';
import { DateInputWithDay } from './DateInputWithDay';
import { useApp } from '../contexts/AppContext';
import { exportHistoricalTemplateExcel } from '../services/excelExport';
import {
  analyzeHistoricalExcelWorkbook,
  applyConfirmedDateOverrides,
  DateIssueItem,
  exportConfirmationListExcel,
  HistoricalImportPreview,
} from '../services/excelImport';
import {
  commitHistoricalImportInChunks,
  exportFullDatabaseBackup,
  HistoricalImportProgress,
  HistoricalWriteOp,
  rollbackHistoricalImportBatch,
  upsertDocument,
} from '../services/firestoreService';
import {
  countSnapshotFormulas,
  extractHistoricalSheetSnapshots,
} from '../services/historicalSheetSnapshot';
import { ImportLog, ViolationRecord } from '../types';
import { formatDateDDMMYYYY, formatDateTimeVN, getTodayISO_VN } from '../utils/vietnamese';

type PanelView = 'analysis' | 'preview' | 'duplicates' | 'confirmations' | 'logs';
type ConflictMode = 'keep_existing' | 'overwrite_historical';

export function HistoricalImportPanel() {
  const {
    effectiveRole,
    firebaseUser,
    userAccount,
    settings,
    schoolYears,
    classes,
    students,
    weeks,
    violations,
    lessonRecords,
    cleaningRecords,
    bonusRecords,
    weeklyResults,
    importLogs,
    historicalSheetSnapshots,
    ensureHistoricalLoaded,
    refreshAllData,
    showToast,
  } = useApp();

  useEffect(() => {
    void ensureHistoricalLoaded();
  }, [ensureHistoricalLoaded]);

  const [selectedSchoolYearId, setSelectedSchoolYearId] = useState<string>(
    settings.currentSchoolYearId || 'sy_2026_2027'
  );
  const [startWeek, setStartWeek] = useState<number>(1);
  const [endWeek, setEndWeek] = useState<number>(14);
  const [fileName, setFileName] = useState<string>('');
  const [rawBuffer, setRawBuffer] = useState<ArrayBuffer | null>(null);

  const [preview, setPreview] = useState<HistoricalImportPreview | null>(null);
  const [selectedSheets, setSelectedSheets] = useState<Record<string, boolean>>({});
  const [dateIssues, setDateIssues] = useState<DateIssueItem[]>([]);
  const [conflictMode, setConflictMode] = useState<ConflictMode>('keep_existing');
  const [activeView, setActiveView] = useState<PanelView>('analysis');
  const [previewWeekFilter, setPreviewWeekFilter] = useState<string>('all');
  const [reconciliationOnlyDiffs, setReconciliationOnlyDiffs] = useState<boolean>(false);

  // Import progress & resumable state
  const [importing, setImporting] = useState<boolean>(false);
  const [progress, setProgress] = useState<HistoricalImportProgress | null>(null);
  const resumeOpsRef = useRef<HistoricalWriteOp[]>([]);
  const completedChunksRef = useRef<Set<number>>(new Set());

  // Rollback modal state (never window.confirm)
  const [rollbackTarget, setRollbackTarget] = useState<ImportLog | null>(null);
  const [rollingBack, setRollingBack] = useState<boolean>(false);
  const [backingUp, setBackingUp] = useState<boolean>(false);

  const availableYears = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const y of schoolYears) map.set(y.id, { id: y.id, name: y.name });
    for (const y of PRESET_SCHOOL_YEARS) {
      if (!map.has(y.id)) map.set(y.id, { id: y.id, name: y.name });
    }
    return Array.from(map.values());
  }, [schoolYears]);

  if (effectiveRole !== 'admin') {
    return null;
  }

  const runAnalysis = (buf: ArrayBuffer, fName: string, yearId: string, wFrom: number, wTo: number) => {
    const parsed = analyzeHistoricalExcelWorkbook(
      buf,
      fName,
      classes,
      students,
      yearId,
      weeklyResults,
      firebaseUser?.uid || 'admin',
      weeks,
      violations
    );

    const lo = Math.min(wFrom, wTo);
    const hi = Math.max(wFrom, wTo);
    const selMap: Record<string, boolean> = {};
    for (const s of parsed.sheets) {
      if (s.type === 'week' && s.weekNumber !== undefined) {
        selMap[s.sheetName] = s.weekNumber >= lo && s.weekNumber <= hi && s.weekNumber <= 14;
      } else {
        selMap[s.sheetName] = s.selected;
      }
    }

    setPreview(parsed);
    setSelectedSheets(selMap);
    setDateIssues(parsed.dateIssues);
    setProgress(null);
    completedChunksRef.current = new Set();
    resumeOpsRef.current = [];
    setPreviewWeekFilter('all');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      setFileName(file.name);
      setRawBuffer(buf);
      runAnalysis(buf, file.name, selectedSchoolYearId, startWeek, endWeek);
      setActiveView('analysis');
      showToast(`Đã đọc và phân tích file "${file.name}".`);
    } catch (err) {
      showToast(`Lỗi đọc file Excel: ${err instanceof Error ? err.message : ''}`, 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleReAnalyze = () => {
    if (!rawBuffer || !fileName) {
      showToast('Vui lòng chọn file Excel trước khi phân tích.', 'error');
      return;
    }
    runAnalysis(rawBuffer, fileName, selectedSchoolYearId, startWeek, endWeek);
    setActiveView('analysis');
    showToast('Đã phân tích lại dữ liệu theo phạm vi tuần & năm học đã chọn.');
  };

  const handleApplyWeekRangeToSheets = (wFrom: number, wTo: number) => {
    setStartWeek(wFrom);
    setEndWeek(wTo);
    if (!preview) return;
    const lo = Math.min(wFrom, wTo);
    const hi = Math.max(wFrom, wTo);
    setSelectedSheets((prev) => {
      const next = { ...prev };
      for (const s of preview.sheets) {
        if (s.type === 'week' && s.weekNumber !== undefined) {
          next[s.sheetName] = s.weekNumber >= lo && s.weekNumber <= hi && s.weekNumber <= 14;
        }
      }
      return next;
    });
  };

  const handleSelectAllSheets = (val: boolean) => {
    if (!preview) return;
    const next: Record<string, boolean> = {};
    for (const s of preview.sheets) {
      if (s.type === 'duplicate_ignored' || s.type === 'live_protected' || s.type === 'unknown') {
        next[s.sheetName] = false;
      } else {
        next[s.sheetName] = val;
      }
    }
    setSelectedSheets(next);
  };

  const handleBackupBeforeImport = async () => {
    setBackingUp(true);
    try {
      const data = await exportFullDatabaseBackup();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `SaoLuu_TruocImport_${getTodayISO_VN()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Đã tải file sao lưu JSON an toàn trước khi nhập Excel!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể sao lưu.', 'error');
    } finally {
      setBackingUp(false);
    }
  };

  const selectedWeekNumbers = useMemo(() => {
    if (!preview) return new Set<number>();
    return new Set(
      preview.sheets
        .filter((s) => s.type === 'week' && selectedSheets[s.sheetName] && s.weekNumber && s.weekNumber <= 14)
        .map((s) => s.weekNumber!)
    );
  }, [preview, selectedSheets]);

  const effectivePreview = useMemo(() => {
    if (!preview) return null;
    return applyConfirmedDateOverrides(preview, dateIssues);
  }, [preview, dateIssues]);

  const selectedWeekResults = useMemo(() => {
    if (!effectivePreview) return [];
    return effectivePreview.weeklyResults.filter((r) => selectedWeekNumbers.has(r.weekNumber));
  }, [effectivePreview, selectedWeekNumbers]);

  const selectedReconciliation = useMemo(() => {
    if (!effectivePreview) return [];
    const list = effectivePreview.reconciliation.filter((r) => selectedWeekNumbers.has(r.weekNumber));
    return reconciliationOnlyDiffs ? list.filter((r) => r.hasDiscrepancy) : list;
  }, [effectivePreview, selectedWeekNumbers, reconciliationOnlyDiffs]);

  const selectedDateIssues = useMemo(
    () => dateIssues.filter((d) => selectedWeekNumbers.has(d.weekNumber)),
    [dateIssues, selectedWeekNumbers]
  );

  const selectedPendingStudents = useMemo(() => {
    if (!effectivePreview) return [];
    return effectivePreview.pendingStudentConfirmations.filter((p) =>
      selectedWeekNumbers.has(p.weekNumber)
    );
  }, [effectivePreview, selectedWeekNumbers]);

  const pendingConfirmViolationsLive = useMemo(
    () => violations.filter((v) => !v.deleted && v.needsConfirmation),
    [violations]
  );

  const buildWriteOperations = (): { ops: HistoricalWriteOp[]; skippedCount: number } => {
    if (!effectivePreview) return { ops: [], skippedCount: 0 };

    const existingWeekIds = new Set(weeks.map((w) => w.id));
    const existingResultIds = new Set(weeklyResults.map((r) => r.id));
    const existingViolIds = new Set(violations.map((v) => v.id));
    const existingLessonIds = new Set(lessonRecords.map((l) => l.id));
    const existingCleanIds = new Set(cleaningRecords.map((c) => c.id));
    const existingBonusIds = new Set(bonusRecords.map((b) => b.id));

    const keepExisting = conflictMode === 'keep_existing';
    const ops: HistoricalWriteOp[] = [];
    let skippedCount = 0;

    // 1. Weeks (never Week >= 15)
    const weeksToWrite = effectivePreview.weeks.filter(
      (w) => selectedWeekNumbers.has(w.weekNumber) && w.weekNumber < 15
    );
    const weekIdSet = new Set(weeksToWrite.map((w) => w.id));

    for (const wk of weeksToWrite) {
      if (keepExisting && existingWeekIds.has(wk.id)) {
        skippedCount += 1;
        continue;
      }
      ops.push({
        collectionName: 'weeks',
        id: wk.id,
        data: wk as unknown as Record<string, unknown>,
      });
    }

    // 2. Weekly results
    for (const res of effectivePreview.weeklyResults) {
      if (!weekIdSet.has(res.weekId) || res.weekNumber >= 15) continue;
      if (keepExisting && existingResultIds.has(res.id)) {
        skippedCount += 1;
        continue;
      }
      ops.push({
        collectionName: 'weekly_results',
        id: res.id,
        data: res as unknown as Record<string, unknown>,
      });
    }

    // 3. Violations (includedInDayTotal: false)
    for (const v of effectivePreview.extractedViolations) {
      if (!weekIdSet.has(v.weekId)) continue;
      if (keepExisting && existingViolIds.has(v.id)) {
        skippedCount += 1;
        continue;
      }
      ops.push({
        collectionName: 'violations',
        id: v.id,
        data: v as unknown as Record<string, unknown>,
      });
    }

    // 4. Lesson records
    for (const les of effectivePreview.extractedLessons) {
      if (!weekIdSet.has(les.weekId)) continue;
      if (keepExisting && existingLessonIds.has(les.id)) {
        skippedCount += 1;
        continue;
      }
      ops.push({
        collectionName: 'lesson_records',
        id: les.id,
        data: les as unknown as Record<string, unknown>,
      });
    }

    // 5. Cleaning records
    for (const cln of effectivePreview.extractedCleaning) {
      if (!weekIdSet.has(cln.weekId)) continue;
      if (keepExisting && existingCleanIds.has(cln.id)) {
        skippedCount += 1;
        continue;
      }
      ops.push({
        collectionName: 'cleaning_records',
        id: cln.id,
        data: cln as unknown as Record<string, unknown>,
      });
    }

    // 6. Bonus records (volunteer + theme)
    for (const bon of effectivePreview.extractedBonuses) {
      if (!weekIdSet.has(bon.weekId)) continue;
      if (keepExisting && existingBonusIds.has(bon.id)) {
        skippedCount += 1;
        continue;
      }
      ops.push({
        collectionName: 'bonus_records',
        id: bon.id,
        data: bon as unknown as Record<string, unknown>,
      });
    }

    // 7. GVCN cross-ref updates if sheet GVCN selected
    const gvcnSelected = effectivePreview.sheets.some(
      (s) => s.type === 'gvcn' && selectedSheets[s.sheetName]
    );
    if (gvcnSelected) {
      for (const t of effectivePreview.teachers) {
        ops.push({
          collectionName: 'teachers',
          id: t.id,
          data: t as unknown as Record<string, unknown>,
        });
        for (const cid of t.assignedClassIds) {
          const cls = classes.find((c) => c.id === cid);
          if (cls && (!keepExisting || !cls.homeroomTeacherName)) {
            ops.push({
              collectionName: 'classes',
              id: cls.id,
              data: { ...cls, homeroomTeacherName: t.fullName } as unknown as Record<string, unknown>,
            });
          }
        }
      }
    }

    return { ops, skippedCount };
  };

  const handleStartCommitImport = async (isResume = false) => {
    if (!effectivePreview || !firebaseUser) return;
    if (selectedWeekNumbers.size === 0) {
      showToast('Vui lòng chọn ít nhất một tuần hợp lệ (Tuần 01–14) để nhập.', 'error');
      return;
    }

    setImporting(true);
    try {
      let ops: HistoricalWriteOp[];
      let skippedCount = 0;

      if (isResume && resumeOpsRef.current.length > 0 && progress) {
        ops = resumeOpsRef.current;
        skippedCount = progress.skippedCount;
      } else {
        const built = buildWriteOperations();
        ops = built.ops;
        skippedCount = built.skippedCount;

        // Also capture exact verbatim ExcelJS sheet snapshots (including all regular & shared formulas) for Weeks 1-14
        if (rawBuffer) {
          const existingSnapById = new Map(historicalSheetSnapshots.map((s) => [s.id, s]));
          const keepExisting = conflictMode === 'keep_existing';
          const targetSnapSheets = effectivePreview.sheets
            .filter(
              (s) =>
                s.type === 'week' &&
                selectedSheets[s.sheetName] &&
                s.weekNumber !== undefined &&
                s.weekNumber >= 1 &&
                s.weekNumber <= 14
            )
            .map((s) => ({
              weekId: `week_${s.weekNumber!}`,
              weekNumber: s.weekNumber!,
              sheetName: s.sheetName,
            }));

          if (targetSnapSheets.length > 0) {
            try {
              const snapshots = await extractHistoricalSheetSnapshots(
                rawBuffer,
                targetSnapSheets,
                selectedSchoolYearId,
                firebaseUser.uid
              );
              for (const snap of snapshots) {
                const existingSnap = existingSnapById.get(snap.id);
                const hasMoreFormulas =
                  existingSnap !== undefined &&
                  countSnapshotFormulas(snap.snapshotJson) >
                    countSnapshotFormulas(existingSnap.snapshotJson);
                if (!keepExisting || !existingSnap || hasMoreFormulas) {
                  ops.push({
                    collectionName: 'historical_sheet_snapshots',
                    id: snap.id,
                    data: snap as unknown as Record<string, unknown>,
                  });
                }
              }
            } catch (snapErr) {
              console.warn('Không thể trích xuất bản chụp Excel gốc (Tuần 1-14):', snapErr);
            }
          }
        }

        resumeOpsRef.current = ops;
        completedChunksRef.current = new Set();
      }

      if (ops.length === 0) {
        showToast(
          `Không có bản ghi mới nào cần ghi (${skippedCount} bản ghi đã tồn tại được giữ nguyên).`,
          'info'
        );
        setImporting(false);
        return;
      }

      const weekNumsSorted = Array.from(selectedWeekNumbers).sort((a, b) => a - b);
      const selectedSheetNames = effectivePreview.sheets
        .filter((s) => selectedSheets[s.sheetName])
        .map((s) => s.sheetName);

      const { progress: finalProgress, completedChunkSet, importLogSaved } =
        await commitHistoricalImportInChunks({
          ops,
          chunkSize: 120,
          resumeFromState:
            isResume && progress
              ? {
                  batchId: progress.batchId,
                  batchTimestamp: progress.batchTimestamp,
                  completedChunkSet: completedChunksRef.current,
                  writtenKeys: progress.writtenKeys,
                  succeededCount: progress.succeededCount,
                  skippedCount: progress.skippedCount,
                }
              : undefined,
          logMetadata: {
            fileName: effectivePreview.fileName,
            sheetNames: selectedSheetNames,
            schoolYearId: selectedSchoolYearId,
            weekNumbers: weekNumsSorted,
            skippedDuplicates: skippedCount,
            pendingConfirmationCount: selectedPendingStudents.length,
            importedByUid: firebaseUser.uid,
            importedByName: userAccount?.displayName || firebaseUser.displayName || 'Admin',
            notes: `Chế độ trùng: ${conflictMode === 'keep_existing' ? 'Giữ dữ liệu đã có' : 'Cập nhật lịch sử'} · ${weekNumsSorted.length} tuần`,
          },
          onProgress: (p) => {
            setProgress(p);
          },
        });

      completedChunksRef.current = completedChunkSet;
      setProgress(finalProgress);
      await refreshAllData();

      if (finalProgress.failedChunkIndices.length === 0) {
        showToast(
          importLogSaved
            ? `Nhập thành công ${finalProgress.succeededCount} bản ghi (${weekNumsSorted.length} tuần)!`
            : `Đã nhập ${finalProgress.succeededCount} bản ghi.`
        );
      } else {
        showToast(
          `Đã ghi ${finalProgress.succeededCount} bản ghi, còn ${finalProgress.failedChunkIndices.length} lô bị lỗi — nhấn "Tiếp tục nhập" để chạy nốt.`,
          'error'
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi trong quá trình nhập dữ liệu.', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmDateIssue = (id: string, confirmed: boolean) => {
    setDateIssues((prev) =>
      prev.map((d) =>
        d.id === id
          ? {
              ...d,
              confirmed,
              selectedDateISO: confirmed ? d.suggestedDateISO : d.selectedDateISO,
            }
          : d
      )
    );
  };

  const handleUpdateDateIssueValue = (id: string, iso: string) => {
    setDateIssues((prev) =>
      prev.map((d) => (d.id === id ? { ...d, selectedDateISO: iso, confirmed: true } : d))
    );
  };

  const handleConfirmAllSuggestedDates = () => {
    setDateIssues((prev) =>
      prev.map((d) =>
        selectedWeekNumbers.has(d.weekNumber)
          ? { ...d, selectedDateISO: d.suggestedDateISO, confirmed: true }
          : d
      )
    );
    showToast('Đã áp dụng ngày đề xuất cho tất cả các khối ngày trong phạm vi tuần đã chọn.');
  };

  const handleConfirmLiveStudentViolation = async (v: ViolationRecord, studentId: string) => {
    const stu = students.find((s) => s.id === studentId);
    if (!stu) return;
    await upsertDocument(
      'violations',
      {
        ...v,
        studentId: stu.id,
        studentCode: stu.studentCode,
        studentName: stu.fullName,
        needsConfirmation: false,
      },
      `Xác nhận học sinh ${stu.fullName} cho bản ghi lịch sử`,
      false
    );
    await refreshAllData();
    showToast(`Đã xác nhận học sinh ${stu.fullName}.`);
  };

  const handleConfirmRollback = async () => {
    if (!rollbackTarget) return;
    setRollingBack(true);
    try {
      const res = await rollbackHistoricalImportBatch(rollbackTarget);
      await refreshAllData();
      showToast(
        `Đã hoàn tác lần nhập: xóa ${res.deletedCount} bản ghi (bảo vệ ${res.skippedModifiedCount} bản ghi đã chỉnh sửa sau khi nhập).`
      );
      setRollbackTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể hoàn tác lần nhập này.', 'error');
    } finally {
      setRollingBack(false);
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      await exportHistoricalTemplateExcel({ settings, classes, maxWeek: 14 });
      showToast('Đã tải file Excel mẫu Tuần 01–14!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể tạo file mẫu.', 'error');
    }
  };

  const pct =
    progress && progress.totalChunks > 0
      ? Math.round((progress.completedChunks / progress.totalChunks) * 100)
      : 0;

  return (
    <div className="space-y-5">
      {/* Header & Top Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              NHẬP DỮ LIỆU THI ĐUA TỪ EXCEL (TUẦN 01 – TUẦN 14)
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Xử lý trực tiếp file <code>SỔ ĐIỂM DANH</code> trên trình duyệt (SheetJS) · Tự bỏ qua{' '}
              <code>điểm T14</code> trùng lặp · Không tạo giả Tuần 09 · Bảo vệ an toàn Tuần 15 đang chạy.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={backingUp}
              onClick={handleBackupBeforeImport}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 text-xs font-semibold rounded-lg"
            >
              <DatabaseBackup className="w-4 h-4 text-blue-700" />
              {backingUp ? 'Đang sao lưu...' : 'Sao lưu trước khi nhập (JSON)'}
            </button>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg"
            >
              <Download className="w-4 h-4 text-emerald-700" />
              Tải file mẫu
            </button>
            <label className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold rounded-lg cursor-pointer">
              <Upload className="w-4 h-4" />
              Chọn file Excel
              <input
                type="file"
                accept=".xlsx,.xls"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {/* School Year & Week Range Selection */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Năm học</label>
            <select
              value={selectedSchoolYearId}
              onChange={(e) => setSelectedSchoolYearId(e.target.value)}
              className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
            >
              {availableYears.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Tuần bắt đầu</label>
            <select
              value={startWeek}
              onChange={(e) => handleApplyWeekRangeToSheets(Number(e.target.value), endWeek)}
              className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white font-mono"
            >
              {Array.from({ length: 14 }, (_, i) => i + 1)
                .filter((w) => w !== 9)
                .map((w) => (
                  <option key={w} value={w}>
                    Tuần {String(w).padStart(2, '0')}
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Tuần kết thúc</label>
            <select
              value={endWeek}
              onChange={(e) => handleApplyWeekRangeToSheets(startWeek, Number(e.target.value))}
              className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white font-mono"
            >
              {Array.from({ length: 14 }, (_, i) => i + 1)
                .filter((w) => w !== 9)
                .map((w) => (
                  <option key={w} value={w}>
                    Tuần {String(w).padStart(2, '0')}
                  </option>
                ))}
            </select>
          </div>

          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={handleReAnalyze}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold rounded-lg"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Phân tích dữ liệu
            </button>
          </div>
        </div>

        {/* Action Bar Buttons per Section II */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setActiveView('analysis')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ${
              activeView === 'analysis' ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Chọn sheet & Phân tích ({preview?.sheets.length || 0})
          </button>

          <button
            type="button"
            disabled={!preview}
            onClick={() => setActiveView('preview')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg disabled:opacity-40 ${
              activeView === 'preview' ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            Xem trước dữ liệu ({selectedWeekResults.length})
          </button>

          <button
            type="button"
            disabled={!preview}
            onClick={() => setActiveView('duplicates')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg disabled:opacity-40 ${
              activeView === 'duplicates' ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" />
            Kiểm tra trùng lặp & Đối chiếu
          </button>

          <button
            type="button"
            disabled={!preview}
            onClick={() => setActiveView('confirmations')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg disabled:opacity-40 ${
              activeView === 'confirmations' ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <CalendarCheck className="w-3.5 h-3.5" />
            Cần xác nhận ({selectedDateIssues.filter((d) => !d.confirmed).length + selectedPendingStudents.length})
          </button>

          {preview && (
            <button
              type="button"
              onClick={() => exportConfirmationListExcel(preview, settings.schoolName)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100"
            >
              <Download className="w-3.5 h-3.5" />
              Tải danh sách dữ liệu cần xác nhận
            </button>
          )}

          <button
            type="button"
            onClick={() => setActiveView('logs')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ${
              activeView === 'logs' ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Nhật ký các lần nhập ({importLogs.length})
          </button>
        </div>

        {/* Commit Action Bar + Progress */}
        {preview && (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="text-xs text-slate-700 space-y-0.5">
                <div className="font-bold text-slate-900">
                  File: {preview.fileName} · Đã chọn {selectedWeekNumbers.size} tuần ({selectedWeekResults.length} kết quả lớp-tuần)
                </div>
                <div>
                  Chi tiết đính kèm:{' '}
                  <strong>{effectivePreview?.extractedViolations.filter((v) => selectedWeekNumbers.has(Number(v.weekId.replace('week_', '')))).length || 0}</strong>{' '}
                  vi phạm ·{' '}
                  <strong>{effectivePreview?.extractedLessons.filter((l) => selectedWeekNumbers.has(Number(l.weekId.replace('week_', '')))).length || 0}</strong>{' '}
                  sổ đầu bài ·{' '}
                  <strong>{effectivePreview?.extractedCleaning.filter((c) => selectedWeekNumbers.has(Number(c.weekId.replace('week_', '')))).length || 0}</strong>{' '}
                  vệ sinh/bồn hoa
                  {preview.missingWeek9Notice && ' · Không có Tuần 09 (không tự tạo số liệu).'}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {progress && progress.failedChunkIndices.length > 0 && !importing && (
                  <button
                    type="button"
                    onClick={() => handleStartCommitImport(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-lg"
                  >
                    <Play className="w-4 h-4" />
                    Tiếp tục nhập ({progress.failedChunkIndices.length} lô lỗi)
                  </button>
                )}

                <button
                  type="button"
                  disabled={importing || selectedWeekNumbers.size === 0}
                  onClick={() => handleStartCommitImport(false)}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {importing ? 'Đang nhập theo lô Spark...' : 'Xác nhận nhập dữ liệu'}
                </button>
              </div>
            </div>

            {/* Progress Bar & Import Stats Table */}
            {progress && (
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                  <span>
                    Tiến độ ghi lô: {progress.completedChunks}/{progress.totalChunks} lô ({pct}%)
                  </span>
                  <span className="font-mono">Mã lô: {progress.batchId}</span>
                </div>
                <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      progress.failedChunkIndices.length > 0 ? 'bg-amber-500' : 'bg-emerald-600'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                {/* Result Stats Table (Thành công, Bỏ qua, Lỗi) */}
                <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                      <tr>
                        <th className="px-3 py-2">Trạng thái nhập dữ liệu</th>
                        <th className="px-3 py-2 text-right">Thành công</th>
                        <th className="px-3 py-2 text-right">Bỏ qua (trùng)</th>
                        <th className="px-3 py-2 text-right">Lỗi</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="px-3 py-2 font-semibold text-slate-900">
                          {progress.failedChunkIndices.length === 0 ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700">
                              <CheckCircle2 className="w-4 h-4" /> Hoàn tất nhập dữ liệu lịch sử
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-700">
                              <AlertTriangle className="w-4 h-4" /> Gián đoạn một số lô — nhấn Tiếp tục nhập
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700">
                          {progress.succeededCount}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-slate-600">
                          {progress.skippedCount}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-red-600">
                          {progress.errorCount}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {progress.errors.length > 0 && (
                  <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 space-y-1">
                    {progress.errors.map((err, idx) => (
                      <div key={idx}>{err}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* VIEW 1: Sheet Analysis */}
      {activeView === 'analysis' && preview && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-slate-900">
              Phân tích cấu trúc các sheet ({preview.sheets.length} sheet)
            </h4>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleSelectAllSheets(true)}
                className="px-3 py-1.5 text-xs font-semibold bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg"
              >
                Chọn tất cả sheet hợp lệ
              </button>
              <button
                type="button"
                onClick={() => handleSelectAllSheets(false)}
                className="px-3 py-1.5 text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-lg"
              >
                Bỏ chọn tất cả
              </button>
            </div>
          </div>

          {preview.warnings.length > 0 && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 space-y-1">
              {preview.warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          <div className="border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 text-center">Nhập</th>
                  <th className="px-3 py-2.5">Tên sheet</th>
                  <th className="px-3 py-2.5">Tuần</th>
                  <th className="px-3 py-2.5">Số lớp</th>
                  <th className="px-3 py-2.5">Cấu trúc cột</th>
                  <th className="px-3 py-2.5">Ghi chú</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview.sheets.map((s) => {
                  const locked =
                    s.type === 'duplicate_ignored' ||
                    s.type === 'live_protected' ||
                    s.type === 'unknown';
                  return (
                    <tr
                      key={s.sheetName}
                      className={
                        s.type === 'duplicate_ignored' || s.type === 'live_protected'
                          ? 'bg-amber-50/50'
                          : ''
                      }
                    >
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          disabled={locked}
                          checked={Boolean(selectedSheets[s.sheetName])}
                          onChange={(e) =>
                            setSelectedSheets((prev) => ({
                              ...prev,
                              [s.sheetName]: e.target.checked,
                            }))
                          }
                        />
                      </td>
                      <td className="px-3 py-2 font-bold text-slate-900">{s.sheetName}</td>
                      <td className="px-3 py-2 font-mono">
                        {s.weekNumber ? `T${String(s.weekNumber).padStart(2, '0')}` : '—'}
                      </td>
                      <td className="px-3 py-2 font-mono">{s.classRowsCount}</td>
                      <td className="px-3 py-2 font-mono text-slate-600">{s.detectedColumns}</td>
                      <td className="px-3 py-2 text-slate-700">{s.statusNote}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 2: Preview Data */}
      {activeView === 'preview' && effectivePreview && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-slate-900">
                Xem trước bảng điểm thi đua ({selectedWeekResults.length} bản ghi lớp-tuần)
              </h4>
              <select
                value={previewWeekFilter}
                onChange={(e) => setPreviewWeekFilter(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">Tất cả tuần đã chọn ({selectedWeekNumbers.size} tuần)</option>
                {Array.from(selectedWeekNumbers)
                  .sort((a, b) => a - b)
                  .map((wn) => (
                    <option key={wn} value={String(wn)}>
                      Tuần {String(wn).padStart(2, '0')}
                    </option>
                  ))}
              </select>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 font-semibold sticky top-0">
                  <tr>
                    <th className="px-3 py-2">Tuần</th>
                    <th className="px-3 py-2">Lớp</th>
                    <th className="px-3 py-2 text-right">Sĩ số</th>
                    <th className="px-3 py-2 text-right">Điểm ngày</th>
                    <th className="px-3 py-2 text-right">SĐB (T1-2)</th>
                    <th className="px-3 py-2 text-right">VS cuối tuần</th>
                    <th className="px-3 py-2 text-right">Bồn hoa</th>
                    <th className="px-3 py-2 text-right">LĐTN</th>
                    <th className="px-3 py-2 text-right">Chủ điểm</th>
                    <th className="px-3 py-2 text-right">Tổng điểm</th>
                    <th className="px-3 py-2 text-center">Hạng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedWeekResults
                    .filter((r) => previewWeekFilter === 'all' || String(r.weekNumber) === previewWeekFilter)
                    .slice(0, 150)
                    .map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="px-3 py-1.5 font-mono">T{String(r.weekNumber).padStart(2, '0')}</td>
                        <td className="px-3 py-1.5 font-bold">{r.className}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{r.studentCount ?? '—'}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{r.dailyViolationTotal ?? 0}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{r.lessonPenalty ?? 0}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{r.weekendCleaningScore ?? 0}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{r.flowerbedScore ?? 0}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{r.volunteerScore ?? 0}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{r.themeScore ?? 0}</td>
                        <td className="px-3 py-1.5 text-right font-mono font-bold text-blue-700">
                          {r.totalScore}
                        </td>
                        <td className="px-3 py-1.5 text-center font-mono font-bold">{r.rank}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>

          {effectivePreview.gvcnCrossRef.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">
                Đối chiếu danh sách Giáo viên chủ nhiệm (Sheet GVCN)
              </h4>
              <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Lớp</th>
                      <th className="px-3 py-2">GVCN trên Website</th>
                      <th className="px-3 py-2">GVCN trong Excel</th>
                      <th className="px-3 py-2">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {effectivePreview.gvcnCrossRef.map((g) => (
                      <tr key={g.classId}>
                        <td className="px-3 py-1.5 font-bold">{g.className}</td>
                        <td className="px-3 py-1.5">{g.existingTeacherName || '—'}</td>
                        <td className="px-3 py-1.5">{g.excelTeacherName || '—'}</td>
                        <td className="px-3 py-1.5">
                          {g.status === 'matched' && <span className="text-emerald-700 font-semibold">Khớp</span>}
                          {g.status === 'new_from_excel' && (
                            <span className="text-blue-700 font-semibold">Bổ sung mới từ Excel</span>
                          )}
                          {g.status === 'differs' && (
                            <span className="text-amber-700 font-semibold">Khác tên hiện tại</span>
                          )}
                          {g.status === 'missing_in_excel' && (
                            <span className="text-slate-400">Không có trong sheet GVCN</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: Duplicates & Reconciliation */}
      {activeView === 'duplicates' && effectivePreview && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h4 className="text-sm font-bold text-slate-900">
              Kiểm tra trùng lặp & Phương án xử lý dữ liệu đã tồn tại
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <label
                className={`p-3 border rounded-lg cursor-pointer flex items-start gap-2.5 ${
                  conflictMode === 'keep_existing'
                    ? 'border-blue-700 bg-blue-50/50'
                    : 'border-slate-200'
                }`}
              >
                <input
                  type="radio"
                  name="conflictMode"
                  checked={conflictMode === 'keep_existing'}
                  onChange={() => setConflictMode('keep_existing')}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-bold text-slate-900">Giữ dữ liệu đang có, chỉ thêm dữ liệu mới (Khuyên dùng)</div>
                  <div className="text-slate-600 mt-0.5">
                    Không ghi đè các bản ghi đã lưu trên Firestore; những bản ghi trùng mã định danh sẽ được bỏ qua.
                  </div>
                </div>
              </label>

              <label
                className={`p-3 border rounded-lg cursor-pointer flex items-start gap-2.5 ${
                  conflictMode === 'overwrite_historical'
                    ? 'border-blue-700 bg-blue-50/50'
                    : 'border-slate-200'
                }`}
              >
                <input
                  type="radio"
                  name="conflictMode"
                  checked={conflictMode === 'overwrite_historical'}
                  onChange={() => setConflictMode('overwrite_historical')}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-bold text-slate-900">Cập nhật khớp theo Excel (chỉ Tuần 01–14)</div>
                  <div className="text-slate-600 mt-0.5">
                    Ghi đè điểm & chi tiết các tuần lịch sử 01–14 theo file Excel; Tuần 15+ vẫn luôn được bảo vệ tuyệt đối.
                  </div>
                </div>
              </label>
            </div>

            {effectivePreview.conflicts.length === 0 ? (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
                Không phát hiện trùng lặp kết quả tuần đã lưu trên hệ thống — có thể nhập mới sạch sẽ.
              </div>
            ) : (
              <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-60 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Tuần</th>
                      <th className="px-3 py-2">Lớp</th>
                      <th className="px-3 py-2 text-right">Điểm trên Web</th>
                      <th className="px-3 py-2 text-right">Điểm trong Excel</th>
                      <th className="px-3 py-2 text-center">Hạng Web / Excel</th>
                      <th className="px-3 py-2">Kết luận</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {effectivePreview.conflicts.slice(0, 100).map((c) => (
                      <tr key={`${c.weekId}_${c.classId}`}>
                        <td className="px-3 py-1.5 font-mono">T{String(c.weekNumber).padStart(2, '0')}</td>
                        <td className="px-3 py-1.5 font-bold">{c.className}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{c.existingTotal}</td>
                        <td className="px-3 py-1.5 text-right font-mono font-bold">{c.excelTotal}</td>
                        <td className="px-3 py-1.5 text-center font-mono">
                          {c.existingRank} / {c.excelRank}
                        </td>
                        <td className="px-3 py-1.5">
                          {c.differs ? (
                            <span className="text-amber-700 font-semibold">Khác số liệu</span>
                          ) : (
                            <span className="text-emerald-700">Trùng khớp</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Excel Internal Score & Rank Reconciliation */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Đối chiếu Tổng điểm & Thứ hạng gốc trong Excel ({selectedReconciliation.length} dòng)
                </h4>
                <p className="text-xs text-slate-500">
                  Kiểm tra tổng hợp thành phần (200 + ngày + SĐB/VS/LĐ/Chủ điểm) so với cột Tổng điểm & Thứ hạng gốc.
                </p>
              </div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={reconciliationOnlyDiffs}
                  onChange={(e) => setReconciliationOnlyDiffs(e.target.checked)}
                />
                Chỉ hiện dòng có chênh lệch
              </label>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 font-semibold sticky top-0">
                  <tr>
                    <th className="px-3 py-2">Tuần</th>
                    <th className="px-3 py-2">Lớp</th>
                    <th className="px-3 py-2 text-right">Tổng cộng thành phần</th>
                    <th className="px-3 py-2 text-right">Tổng điểm Excel</th>
                    <th className="px-3 py-2 text-right">Chênh điểm</th>
                    <th className="px-3 py-2 text-center">Hạng tính / Excel</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedReconciliation.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-emerald-700 font-semibold">
                        100% bản ghi khớp hoàn toàn giữa tổng thành phần và Tổng điểm/Thứ hạng gốc trong Excel!
                      </td>
                    </tr>
                  ) : (
                    selectedReconciliation.slice(0, 150).map((r) => (
                      <tr key={`${r.weekId}_${r.classId}`} className={r.hasDiscrepancy ? 'bg-amber-50/60' : ''}>
                        <td className="px-3 py-1.5 font-mono">T{String(r.weekNumber).padStart(2, '0')}</td>
                        <td className="px-3 py-1.5 font-bold">{r.className}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{r.computedSumScore}</td>
                        <td className="px-3 py-1.5 text-right font-mono font-bold text-blue-700">
                          {r.excelTotalScore}
                        </td>
                        <td
                          className={`px-3 py-1.5 text-right font-mono font-bold ${
                            Math.abs(r.scoreDiff) > 0.01 ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {r.scoreDiff > 0 ? `+${r.scoreDiff}` : r.scoreDiff}
                        </td>
                        <td className="px-3 py-1.5 text-center font-mono">
                          {r.computedRank} / <strong className={r.rankDiff !== 0 ? 'text-amber-700' : ''}>{r.excelRank}</strong>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 4: Confirmations Queue (Invalid Dates + Ambiguous Students) */}
      {activeView === 'confirmations' && (
        <div className="space-y-4">
          {/* Date Issues */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  1. Ngày tháng bất thường hoặc cần xác nhận lịch ({selectedDateIssues.length})
                </h4>
                <p className="text-xs text-slate-500">
                  Hệ thống chỉ đề xuất ngày đúng và KHÔNG tự ý sửa khi Admin chưa bấm xác nhận.
                </p>
              </div>
              {selectedDateIssues.length > 0 && (
                <button
                  type="button"
                  onClick={handleConfirmAllSuggestedDates}
                  className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold rounded-lg"
                >
                  Xác nhận tất cả ngày đề xuất
                </button>
              )}
            </div>

            {selectedDateIssues.length === 0 ? (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
                Không có ngày tháng bất thường trong các tuần đã chọn.
              </div>
            ) : (
              <div className="border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Tuần / Khối</th>
                      <th className="px-3 py-2">Tiêu đề gốc Excel</th>
                      <th className="px-3 py-2">Vấn đề phát hiện</th>
                      <th className="px-3 py-2">Ngày chọn lưu</th>
                      <th className="px-3 py-2 text-center">Xác nhận</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedDateIssues.map((d) => (
                      <tr key={d.id} className={d.confirmed ? 'bg-emerald-50/40' : 'bg-amber-50/40'}>
                        <td className="px-3 py-2 font-bold">
                          T{String(d.weekNumber).padStart(2, '0')} · {d.blockLabel}
                        </td>
                        <td className="px-3 py-2 font-mono">{d.rawHeader}</td>
                        <td className="px-3 py-2 text-slate-700">{d.reason}</td>
                        <td className="px-3 py-2">
                          <DateInputWithDay
                            value={d.selectedDateISO}
                            onChange={(e) => handleUpdateDateIssueValue(d.id, e.target.value)}
                            className="px-2 py-1 border border-slate-300 rounded bg-white font-mono"
                          />
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Đề xuất: {formatDateDDMMYYYY(d.suggestedDateISO)}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => handleConfirmDateIssue(d.id, !d.confirmed)}
                            className={`px-2.5 py-1 rounded font-semibold ${
                              d.confirmed
                                ? 'bg-emerald-600 text-white'
                                : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                            }`}
                          >
                            {d.confirmed ? 'Đã xác nhận' : 'Chấp nhận đề xuất'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Pending Student Confirmations from Workbook + Live Firestore */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">
              2. Bản ghi học sinh chưa khớp rõ hoặc cần Admin xác nhận ({selectedPendingStudents.length} từ file · {pendingConfirmViolationsLive.length} đã lưu chờ duyệt)
            </h4>
            {pendingConfirmViolationsLive.length > 0 && (
              <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Tuần</th>
                      <th className="px-3 py-2">Lớp</th>
                      <th className="px-3 py-2">Nội dung gốc (đã lưu)</th>
                      <th className="px-3 py-2">Gán đúng học sinh trong lớp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pendingConfirmViolationsLive.slice(0, 60).map((v) => {
                      const clsStudents = students.filter((s) => !s.deleted && s.classId === v.classId);
                      return (
                        <tr key={v.id}>
                          <td className="px-3 py-2 font-mono">{v.weekId}</td>
                          <td className="px-3 py-2 font-bold">{v.className}</td>
                          <td className="px-3 py-2 text-slate-700">{v.rawText || v.studentName}</td>
                          <td className="px-3 py-2">
                            <select
                              defaultValue=""
                              onChange={(e) => {
                                if (e.target.value) handleConfirmLiveStudentViolation(v, e.target.value);
                              }}
                              className="px-2 py-1 border border-slate-300 rounded bg-white"
                            >
                              <option value="">-- Chọn HS lớp {v.className} --</option>
                              {clsStudents.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.fullName} ({s.studentCode})
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {selectedPendingStudents.length > 0 && (
              <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Tuần</th>
                      <th className="px-3 py-2">Lớp</th>
                      <th className="px-3 py-2">Ô nguồn</th>
                      <th className="px-3 py-2">Nội dung gốc</th>
                      <th className="px-3 py-2">Lý do cần xác nhận</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedPendingStudents.slice(0, 80).map((p) => (
                      <tr key={p.violationId}>
                        <td className="px-3 py-1.5 font-mono">T{String(p.weekNumber).padStart(2, '0')}</td>
                        <td className="px-3 py-1.5 font-bold">{p.className}</td>
                        <td className="px-3 py-1.5 font-mono">{p.sourceCell}</td>
                        <td className="px-3 py-1.5 text-slate-800">{p.rawText}</td>
                        <td className="px-3 py-1.5 text-amber-800">{p.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 5: Import Logs & Safe Batch Rollback */}
      {activeView === 'logs' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h4 className="text-sm font-bold text-slate-900">
            Nhật ký các lần nhập dữ liệu Excel ({importLogs.length})
          </h4>
          {importLogs.length === 0 ? (
            <p className="text-xs text-slate-500">Chưa có lịch sử nhập dữ liệu nào.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {importLogs.map((log) => (
                <div
                  key={log.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-0.5">
                    <div className="font-bold text-slate-900">
                      {log.fileName}{' '}
                      {log.rolledBack && (
                        <span className="ml-1.5 px-2 py-0.5 bg-slate-100 text-slate-600 rounded text-[11px]">
                          Đã hoàn tác
                        </span>
                      )}
                    </div>
                    <div className="text-slate-600">
                      Thành công: <strong>{log.importedCount}</strong> · Bỏ qua:{' '}
                      <strong>{log.skippedDuplicates ?? 0}</strong> · Chờ xác nhận:{' '}
                      <strong>{log.pendingConfirmationCount ?? 0}</strong> · Lỗi:{' '}
                      <strong>{log.errorCount ?? 0}</strong>
                      {log.weekNumbers && log.weekNumbers.length > 0 && (
                        <> · Tuần: {log.weekNumbers.map((w) => `T${w}`).join(', ')}</>
                      )}
                    </div>
                    <div className="text-slate-500">
                      {log.importedByName || log.importedByUid} · {formatDateTimeVN(log.createdAt)}
                      {log.notes && ` · ${log.notes}`}
                    </div>
                  </div>

                  {!log.rolledBack && log.manifestJson && (
                    <button
                      type="button"
                      onClick={() => setRollbackTarget(log)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 font-semibold rounded-lg shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Hoàn tác lần nhập này
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Rollback Confirmation Modal */}
      {rollbackTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Xác nhận hoàn tác lần nhập Excel</h3>
            <p className="text-sm text-slate-600">
              Hệ thống sẽ xóa các bản ghi được tạo từ file{' '}
              <strong className="text-slate-900">{rollbackTarget.fileName}</strong> chưa bị chỉnh sửa sau khi nhập. Tuần 15 và các dữ liệu bạn đã sửa tay sẽ được giữ nguyên an toàn.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={rollingBack}
                onClick={() => setRollbackTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={rollingBack}
                onClick={handleConfirmRollback}
                className="px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg"
              >
                {rollingBack ? 'Đang hoàn tác...' : 'Xác nhận hoàn tác'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
