import React, { useEffect, useMemo, useRef, useState } from 'react';
import ExcelJS from 'exceljs';
import { Download, Eye, Info, Search, X } from 'lucide-react';
import { DateInputWithDay } from '../components/DateInputWithDay';
import { ExcelWorkbookPreview } from '../components/ExcelWorkbookPreview';
import { HistoricalImportPanel } from '../components/HistoricalImportPanel';
import { useApp } from '../contexts/AppContext';
import {
  buildActivitiesWorkbook,
  buildCleaningWorkbook,
  buildSemesterSummaryWorkbook,
  buildViolationsWorkbook,
  buildWeeklySummaryWorkbook,
  downloadWorkbook,
} from '../services/excelExport';
import {
  buildEmptyLegacyTemplateWorkbook,
  buildLegacyWeeklyViolationsWorkbook,
  weekHasExportableData,
} from '../services/legacyExcelExport';
import { computeClassWeeklyResult, rankWeeklyResultsByGrade } from '../services/scoring';
import { GradeLevel } from '../types';
import { formatDateDDMMYYYY, getTodayISO_VN, matchesVietnameseSearch } from '../utils/vietnamese';

type ExportType =
  | 'daily_violations'
  | 'weekly_violations'
  | 'weekly_violations_legacy'
  | 'monthly_violations'
  | 'class_violations'
  | 'student_violations'
  | 'weekly_summary'
  | 'semester_summary'
  | 'cleaning_summary'
  | 'activities_summary'
  | 'school_comprehensive';

type LegacyWeekSelectMode = 'single' | 'multi' | 'range' | 'all';

export function ExcelCenterPage() {
  const {
    effectiveRole,
    assignedClassIds,
    settings,
    classes,
    students,
    weeks,
    weeklyThemes,
    violations,
    lessonRecords,
    cleaningRecords,
    activities,
    participations,
    bonusRecords,
    weeklyResults,
    historicalSheetSnapshots,
    ensureHistoricalLoaded,
    showToast,
  } = useApp();

  useEffect(() => {
    void ensureHistoricalLoaded();
  }, [ensureHistoricalLoaded]);

  const isAdmin = effectiveRole === 'admin';
  const isPublic = effectiveRole === 'public';
  const [activeTab, setActiveTab] = useState<'export' | 'import_history'>('export');

  // Export state
  const [exportType, setExportType] = useState<ExportType>('weekly_violations_legacy');
  const [scopeMode, setScopeMode] = useState<'all' | 'grade' | 'multi_class'>('all');
  const [selectedGrade, setSelectedGrade] = useState<GradeLevel>('10');
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>(
    assignedClassIds.length > 0 ? assignedClassIds : [classes[0]?.id || 'class_10A1']
  );
  const [expDate, setExpDate] = useState(getTodayISO_VN());
  const [expWeekId, setExpWeekId] = useState(settings.activeWeekId || weeks[0]?.id || 'week_15');
  const [expMonth, setExpMonth] = useState(getTodayISO_VN().slice(0, 7));
  const [expStudentId, setExpStudentId] = useState('');
  const [expStudentQuery, setExpStudentQuery] = useState('');
  const [legacyWeekMode, setLegacyWeekMode] = useState<LegacyWeekSelectMode>('single');
  const [legacyMultiWeekIds, setLegacyMultiWeekIds] = useState<string[]>(() =>
    settings.activeWeekId ? [settings.activeWeekId] : weeks[0]?.id ? [weeks[0].id] : []
  );
  const [legacyRangeFrom, setLegacyRangeFrom] = useState<number>(() => weeks[0]?.weekNumber || 1);
  const [legacyRangeTo, setLegacyRangeTo] = useState<number>(
    () => weeks[weeks.length - 1]?.weekNumber || 15
  );
  const [exporting, setExporting] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewState, setPreviewState] = useState<{
    workbook: ExcelJS.Workbook;
    fileName: string;
    metaNote?: string;
    filterKey: string;
  } | null>(null);
  const previewSectionRef = useRef<HTMLDivElement | null>(null);

  const allowedClasses = useMemo(
    () => (isAdmin || isPublic ? classes : classes.filter((c) => assignedClassIds.includes(c.id))),
    [classes, isAdmin, isPublic, assignedClassIds]
  );

  const targetClasses = useMemo(() => {
    if (!isAdmin && !isPublic) return allowedClasses;
    if (scopeMode === 'all') return classes;
    if (scopeMode === 'grade') return classes.filter((c) => c.grade === selectedGrade);
    return classes.filter((c) => selectedClassIds.includes(c.id));
  }, [isAdmin, isPublic, allowedClasses, scopeMode, classes, selectedGrade, selectedClassIds]);

  const targetClassIdSet = useMemo(() => new Set(targetClasses.map((c) => c.id)), [targetClasses]);

  const sortedWeeksAsc = useMemo(
    () => [...weeks].sort((a, b) => a.weekNumber - b.weekNumber),
    [weeks]
  );

  const scopedStudentsForExport = useMemo(
    () =>
      students
        .filter((s) => !s.deleted && targetClassIdSet.has(s.classId))
        .sort(
          (a, b) =>
            a.className.localeCompare(b.className, 'vi') ||
            a.fullName.localeCompare(b.fullName, 'vi')
        ),
    [students, targetClassIdSet]
  );

  const filteredExportStudents = useMemo(() => {
    if (!expStudentQuery.trim()) return scopedStudentsForExport;
    return scopedStudentsForExport.filter((s) =>
      matchesVietnameseSearch(`${s.fullName} ${s.className} ${s.studentCode}`, expStudentQuery)
    );
  }, [scopedStudentsForExport, expStudentQuery]);

  const selectedExportStudent = useMemo(
    () => scopedStudentsForExport.find((s) => s.id === expStudentId) || null,
    [scopedStudentsForExport, expStudentId]
  );

  const weekDataPresenceMap = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const w of sortedWeeksAsc) {
      m.set(
        w.id,
        weekHasExportableData({
          week: w,
          weeklyResults,
          violations,
          lessonRecords,
          cleaningRecords,
          bonusRecords,
          participations,
        })
      );
    }
    return m;
  }, [
    sortedWeeksAsc,
    weeklyResults,
    violations,
    lessonRecords,
    cleaningRecords,
    bonusRecords,
    participations,
  ]);

  const resolvedLegacyWeeks = useMemo(() => {
    if (legacyWeekMode === 'single') {
      const w = weeks.find((x) => x.id === expWeekId) || sortedWeeksAsc[0];
      return w ? [w] : [];
    }
    if (legacyWeekMode === 'multi') {
      return sortedWeeksAsc.filter((w) => legacyMultiWeekIds.includes(w.id));
    }
    if (legacyWeekMode === 'range') {
      const minW = Math.min(legacyRangeFrom, legacyRangeTo);
      const maxW = Math.max(legacyRangeFrom, legacyRangeTo);
      return sortedWeeksAsc.filter((w) => w.weekNumber >= minW && w.weekNumber <= maxW);
    }
    return sortedWeeksAsc.filter((w) => weekDataPresenceMap.get(w.id));
  }, [
    legacyWeekMode,
    weeks,
    expWeekId,
    sortedWeeksAsc,
    legacyMultiWeekIds,
    legacyRangeFrom,
    legacyRangeTo,
    weekDataPresenceMap,
  ]);

  const currentFilterKey = useMemo(
    () =>
      JSON.stringify({
        exportType,
        scopeMode,
        selectedGrade,
        selectedClassIds,
        expDate,
        expWeekId,
        expMonth,
        expStudentId,
        legacyWeekMode,
        legacyMultiWeekIds,
        legacyRangeFrom,
        legacyRangeTo,
        vLen: violations.length,
        lLen: lessonRecords.length,
        cLen: cleaningRecords.length,
        bLen: bonusRecords.length,
        pLen: participations.length,
        rLen: weeklyResults.length,
        hSnapLen: historicalSheetSnapshots.length,
      }),
    [
      exportType,
      scopeMode,
      selectedGrade,
      selectedClassIds,
      expDate,
      expWeekId,
      expMonth,
      expStudentId,
      legacyWeekMode,
      legacyMultiWeekIds,
      legacyRangeFrom,
      legacyRangeTo,
      violations.length,
      lessonRecords.length,
      cleaningRecords.length,
      bonusRecords.length,
      participations.length,
      weeklyResults.length,
      historicalSheetSnapshots.length,
    ]
  );

  const isPreviewStale = Boolean(previewState && previewState.filterKey !== currentFilterKey);

  const buildSelectedWorkbook = (): {
    workbook: ExcelJS.Workbook;
    fileName: string;
    toastMessage?: string;
    metaNote?: string;
  } => {
    const scopedViolations = violations.filter(
      (v) => !v.deleted && targetClassIdSet.has(v.classId)
    );
    const selectedWeek = weeks.find((w) => w.id === expWeekId) || weeks[0];

    if (exportType === 'daily_violations') {
      const list = scopedViolations.filter((v) => v.date === expDate);
      return {
        workbook: buildViolationsWorkbook({
          settings,
          title: 'DANH SÁCH HỌC SINH VI PHẠM HẰNG NGÀY',
          periodLabel: `Ngày ${formatDateDDMMYYYY(expDate)}`,
          violations: list,
          weeks,
          students,
        }),
        fileName: `Vi_pham_ngay_${expDate}.xlsx`,
      };
    }

    if (exportType === 'weekly_violations') {
      const list = scopedViolations.filter((v) => v.weekId === expWeekId);
      return {
        workbook: buildViolationsWorkbook({
          settings,
          title: `DANH SÁCH VI PHẠM ${selectedWeek?.name || ''}`,
          periodLabel: selectedWeek
            ? `${formatDateDDMMYYYY(selectedWeek.startDate)} – ${formatDateDDMMYYYY(selectedWeek.endDate)}`
            : expWeekId,
          violations: list,
          weeks,
          students,
        }),
        fileName: `Vi_pham_${selectedWeek?.name.replace(/\s+/g, '_') || expWeekId}.xlsx`,
      };
    }

    if (exportType === 'weekly_violations_legacy') {
      if (resolvedLegacyWeeks.length === 0) {
        throw new Error('Vui lòng chọn ít nhất một tuần có dữ liệu để xuất Mẫu cũ.');
      }
      const res = buildLegacyWeeklyViolationsWorkbook({
        settings,
        selectedWeeks: resolvedLegacyWeeks,
        classes,
        students,
        violations,
        lessonRecords,
        cleaningRecords,
        bonusRecords,
        participations,
        weeklyResults,
        weeklyThemes,
        historicalSheetSnapshots,
        allowedClassIds: targetClassIdSet,
        isAdmin: isAdmin || isPublic,
        isPublic: false,
      });
      const skippedMsg =
        res.skippedWeekNumbers.length > 0
          ? `Bỏ qua tuần trống: ${res.skippedWeekNumbers.join(', ')}`
          : undefined;
      return {
        workbook: res.workbook,
        fileName: res.fileName,
        toastMessage: `Đã xuất ${res.exportedWeekNumbers.length} tuần: ${res.fileName}${
          skippedMsg ? ` (${skippedMsg})` : ''
        }`,
        metaNote: skippedMsg,
      };
    }

    if (exportType === 'monthly_violations') {
      const list = scopedViolations.filter((v) => v.date.startsWith(expMonth));
      return {
        workbook: buildViolationsWorkbook({
          settings,
          title: `DANH SÁCH VI PHẠM THÁNG ${expMonth}`,
          periodLabel: `Tháng ${expMonth.split('-').reverse().join('/')}`,
          violations: list,
          weeks,
          students,
        }),
        fileName: `Vi_pham_thang_${expMonth}.xlsx`,
      };
    }

    if (exportType === 'class_violations') {
      const list = scopedViolations;
      const clsNames = targetClasses.map((c) => c.name).join(', ');
      return {
        workbook: buildViolationsWorkbook({
          settings,
          title: `DANH SÁCH VI PHẠM LỚP ${clsNames.slice(0, 40)}`,
          periodLabel: `Năm học ${settings.currentSchoolYearLabel || '2026 - 2027'}`,
          violations: list,
          weeks,
          students,
        }),
        fileName: 'Vi_pham_theo_lop.xlsx',
      };
    }

    if (exportType === 'student_violations') {
      const stu = selectedExportStudent;
      const list = stu
        ? scopedViolations.filter(
            (v) =>
              v.studentId === stu.id || (v.classId === stu.classId && v.studentName === stu.fullName)
          )
        : scopedViolations;
      return {
        workbook: buildViolationsWorkbook({
          settings,
          title: stu
            ? `DANH SÁCH VI PHẠM HỌC SINH: ${stu.fullName} (${stu.className})`
            : 'DANH SÁCH VI PHẠM HỌC SINH',
          periodLabel: `Năm học ${settings.currentSchoolYearLabel || '2026 - 2027'}`,
          violations: list,
          weeks,
          students,
        }),
        fileName: stu ? `Vi_pham_${stu.studentCode}.xlsx` : 'Vi_pham_hoc_sinh.xlsx',
      };
    }

    if (exportType === 'weekly_summary') {
      if (!selectedWeek) throw new Error('Chưa chọn tuần thi đua.');
      const theme = weeklyThemes.find((t) => t.id === selectedWeek.themeId);
      const raw = targetClasses.map((cls) => {
        const existing = weeklyResults.find(
          (r) => r.weekId === selectedWeek.id && r.classId === cls.id
        );
        return computeClassWeeklyResult({
          cls,
          week: selectedWeek,
          violations,
          lessonRecords,
          cleaningRecords,
          participations,
          bonusRecords,
          theme,
          existingFrozenResult: existing,
        });
      });
      const grouped = rankWeeklyResultsByGrade(raw, selectedWeek);
      return {
        workbook: buildWeeklySummaryWorkbook({
          settings,
          week: selectedWeek,
          groupedResults: grouped,
        }),
        fileName: `Tong_ket_thi_dua_${selectedWeek.name.replace(/\s+/g, '_')}.xlsx`,
      };
    }

    if (exportType === 'semester_summary' || exportType === 'school_comprehensive') {
      const visibleResults = sortedWeeksAsc.flatMap((w) => {
        if (!weekDataPresenceMap.get(w.id)) return [];
        const theme = weeklyThemes.find((t) => t.id === w.themeId);
        const raw = targetClasses.map((cls) => {
          const existing = weeklyResults.find((r) => r.weekId === w.id && r.classId === cls.id);
          return computeClassWeeklyResult({
            cls,
            week: w,
            violations,
            lessonRecords,
            cleaningRecords,
            participations,
            bonusRecords,
            theme,
            existingFrozenResult: existing,
          });
        });
        const ranked = rankWeeklyResultsByGrade(raw, w);
        return [...ranked['10'], ...ranked['11'], ...ranked['12']];
      });
      return {
        workbook: buildSemesterSummaryWorkbook({
          settings,
          title:
            exportType === 'semester_summary'
              ? 'BẢNG TỔNG HỢP THI ĐUA HỌC KỲ'
              : 'BÁO CÁO TỔNG HỢP THI ĐUA TOÀN TRƯỜNG',
          periodLabel: `Năm học ${settings.currentSchoolYearLabel || '2026 - 2027'}`,
          classes: targetClasses,
          weeks,
          results: visibleResults,
        }),
        fileName:
          exportType === 'semester_summary'
            ? 'Tong_hop_thi_dua_hoc_ky.xlsx'
            : 'Bao_cao_tong_hop_toan_truong.xlsx',
      };
    }

    if (exportType === 'cleaning_summary') {
      const list = cleaningRecords.filter(
        (c) => !c.deleted && targetClassIdSet.has(c.classId)
      );
      return {
        workbook: buildCleaningWorkbook({
          settings,
          periodLabel: `Năm học ${settings.currentSchoolYearLabel || '2026 - 2027'}`,
          records: list,
          weeks,
        }),
        fileName: 'Thong_ke_ve_sinh_bon_hoa.xlsx',
      };
    }

    const list = participations.filter(
      (p) => !p.deleted && targetClassIdSet.has(p.classId)
    );
    return {
      workbook: buildActivitiesWorkbook({
        settings,
        periodLabel: `Năm học ${settings.currentSchoolYearLabel || '2026 - 2027'}`,
        activities: activities.filter((a) => !a.deleted),
        participations: list,
      }),
      fileName: 'Thong_ke_phong_trao_hoi_thi.xlsx',
    };
  };

  const handlePreviewFile = () => {
    setPreviewing(true);
    try {
      const built = buildSelectedWorkbook();
      setPreviewState({
        workbook: built.workbook,
        fileName: built.fileName,
        metaNote: built.metaNote,
        filterKey: currentFilterKey,
      });
      setTimeout(() => {
        previewSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể tạo bản xem trước.', 'error');
    } finally {
      setPreviewing(false);
    }
  };

  const handleRunExport = async () => {
    setExporting(true);
    try {
      const built = buildSelectedWorkbook();
      await downloadWorkbook(built.workbook, built.fileName);
      showToast(built.toastMessage || 'Đã xuất file Excel (.xlsx) thành công!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xuất file Excel.', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Trung tâm Xuất & Nhập file Excel (.xlsx)</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Xuất file Excel thực tế phông Times New Roman, kẻ khung chuẩn A4 và nhập dữ liệu lịch sử nhiều sheet.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('export')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
              activeTab === 'export' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
            }`}
          >
            Xuất file Excel (10 mẫu)
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('import_history')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                activeTab === 'import_history' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Nhập dữ liệu lịch sử (Sổ điểm danh)
            </button>
          )}
        </div>
      </div>

      {activeTab === 'export' ? (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          {isPublic && (
            <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 flex items-start gap-2.5">
              <Info className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Chế độ Bình thường (Công khai đối chiếu):</span> Học sinh và giáo viên có thể xuất tất cả các mẫu báo cáo Excel để kiểm tra, đối chiếu số liệu ghi nhận và phản ánh kịp thời nếu có sai sót.
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                1. Chọn loại báo cáo Excel muốn xuất
              </label>
              <select
                value={exportType}
                onChange={(e) => setExportType(e.target.value as ExportType)}
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white font-semibold"
              >
                <option value="daily_violations">1. Danh sách học sinh vi phạm hằng ngày</option>
                <option value="weekly_violations">2.1 Danh sách vi phạm theo tuần (Mẫu mới)</option>
                <option value="weekly_violations_legacy">2.2 Danh sách vi phạm theo tuần (Mẫu cũ)</option>
                <option value="monthly_violations">3. Danh sách vi phạm theo tháng</option>
                <option value="class_violations">4. Danh sách vi phạm riêng của từng lớp</option>
                <option value="student_violations">5. Danh sách vi phạm của từng học sinh</option>
                <option value="weekly_summary">6. Bảng tổng kết thi đua tuần</option>
                <option value="semester_summary">7. Bảng tổng hợp thi đua học kỳ</option>
                <option value="cleaning_summary">8. Bảng thống kê vệ sinh và bồn hoa</option>
                <option value="activities_summary">9. Bảng thống kê tham gia phong trào, hội thi</option>
                <option value="school_comprehensive">10. Báo cáo tổng hợp toàn trường</option>
              </select>
            </div>

            {(isAdmin || isPublic) && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  2. Phạm vi lớp xuất dữ liệu
                </label>
                <select
                  value={scopeMode}
                  onChange={(e) => setScopeMode(e.target.value as 'all' | 'grade' | 'multi_class')}
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="all">Toàn trường (31 lớp)</option>
                  <option value="grade">Theo Khối (10 / 11 / 12)</option>
                  <option value="multi_class">Chọn nhiều lớp cụ thể</option>
                </select>
              </div>
            )}
          </div>

          {(isAdmin || isPublic) && scopeMode === 'grade' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Chọn khối</label>
              <div className="flex gap-2">
                {(['10', '11', '12'] as GradeLevel[]).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setSelectedGrade(g)}
                    className={`px-4 py-2 text-xs font-semibold rounded-lg border ${
                      selectedGrade === g
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Khối {g}
                  </button>
                ))}
              </div>
            </div>
          )}

          {(isAdmin || isPublic) && scopeMode === 'multi_class' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Chọn các lớp ({selectedClassIds.length} lớp đã chọn)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {classes.map((c) => {
                  const picked = selectedClassIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setSelectedClassIds((prev) =>
                          picked ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                        )
                      }
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md border ${
                        picked
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      {c.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Contextual parameter */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {exportType === 'daily_violations' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Chọn ngày</label>
                <DateInputWithDay
                  value={expDate}
                  onChange={(e) => setExpDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            )}

            {(exportType === 'weekly_violations' || exportType === 'weekly_summary') && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Chọn tuần thi đua</label>
                <select
                  value={expWeekId}
                  onChange={(e) => setExpWeekId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {weeks.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({formatDateDDMMYYYY(w.startDate)} – {formatDateDDMMYYYY(w.endDate)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {exportType === 'monthly_violations' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Chọn tháng</label>
                <input
                  type="month"
                  value={expMonth}
                  onChange={(e) => setExpMonth(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            )}

            {exportType === 'weekly_violations_legacy' && (
              <div className="sm:col-span-2 space-y-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-800">
                      Cấu hình xuất Mẫu cũ (3. Danh sách vi phạm theo tuần)
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Tuần 04 trở đi theo mẫu chuẩn TUẦN 14 (6 nhóm ngày Thứ 6 – Thứ 5, cột CN–CT). Tuần 01–03 tự giữ bố cục lịch sử tương ứng; tuần không có dữ liệu sẽ được bỏ qua.
                    </div>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={async () => {
                        const wb = buildEmptyLegacyTemplateWorkbook(settings);
                        const buffer = await wb.xlsx.writeBuffer();
                        const blob = new Blob([buffer], {
                          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                        });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = 'Khung_mau_vi_pham_tuan_Mau_cu.xlsx';
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(url);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg"
                    >
                      Tải khung mẫu rỗng (.xlsx)
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'single', label: '1 tuần' },
                      { id: 'multi', label: 'Chọn nhiều tuần' },
                      { id: 'range', label: 'Từ tuần – đến tuần' },
                      { id: 'all', label: 'Tất cả tuần có dữ liệu' },
                    ] as Array<{ id: LegacyWeekSelectMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setLegacyWeekMode(m.id)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                        legacyWeekMode === m.id
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {legacyWeekMode === 'single' && (
                  <div className="max-w-md">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Chọn tuần thi đua
                    </label>
                    <select
                      value={expWeekId}
                      onChange={(e) => setExpWeekId(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {sortedWeeksAsc.map((w) => {
                        const hasData = weekDataPresenceMap.get(w.id);
                        return (
                          <option key={w.id} value={w.id}>
                            {w.name} ({formatDateDDMMYYYY(w.startDate)} – {formatDateDDMMYYYY(w.endDate)})
                            {hasData ? '' : ' [Chưa có dữ liệu]'}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                )}

                {legacyWeekMode === 'multi' && (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-semibold text-slate-700">
                        Chọn các tuần ({legacyMultiWeekIds.length} tuần đã chọn)
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setLegacyMultiWeekIds(
                              sortedWeeksAsc.filter((w) => weekDataPresenceMap.get(w.id)).map((w) => w.id)
                            )
                          }
                          className="text-xs font-semibold text-blue-700 hover:underline"
                        >
                          Chọn tất cả tuần có dữ liệu
                        </button>
                        <button
                          type="button"
                          onClick={() => setLegacyMultiWeekIds([])}
                          className="text-xs font-semibold text-slate-500 hover:underline"
                        >
                          Bỏ chọn
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {sortedWeeksAsc.map((w) => {
                        const hasData = weekDataPresenceMap.get(w.id);
                        const picked = legacyMultiWeekIds.includes(w.id);
                        return (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() =>
                              setLegacyMultiWeekIds((prev) =>
                                picked ? prev.filter((x) => x !== w.id) : [...prev, w.id]
                              )
                            }
                            className={`px-2.5 py-1 text-xs font-semibold rounded-md border ${
                              picked
                                ? 'bg-blue-700 text-white border-blue-700'
                                : hasData
                                ? 'bg-white text-slate-700 border-slate-300'
                                : 'bg-slate-100 text-slate-400 border-slate-200'
                            }`}
                          >
                            Tuần {String(w.weekNumber).padStart(2, '0')}
                            {!hasData ? ' (trống)' : ''}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {legacyWeekMode === 'range' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-lg">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Từ tuần</label>
                      <select
                        value={legacyRangeFrom}
                        onChange={(e) => setLegacyRangeFrom(Number(e.target.value))}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        {sortedWeeksAsc.map((w) => (
                          <option key={w.id} value={w.weekNumber}>
                            Tuần {String(w.weekNumber).padStart(2, '0')} ({formatDateDDMMYYYY(w.startDate)})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Đến tuần</label>
                      <select
                        value={legacyRangeTo}
                        onChange={(e) => setLegacyRangeTo(Number(e.target.value))}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        {sortedWeeksAsc.map((w) => (
                          <option key={w.id} value={w.weekNumber}>
                            Tuần {String(w.weekNumber).padStart(2, '0')} ({formatDateDDMMYYYY(w.endDate)})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <div className="text-xs text-slate-600">
                  Sẽ xuất:{' '}
                  <span className="font-bold text-slate-900">
                    {resolvedLegacyWeeks.filter((w) => weekDataPresenceMap.get(w.id)).length}
                  </span>{' '}
                  sheet tuần có dữ liệu
                  {!isAdmin && !isPublic
                    ? ' · Chế độ GVCN: chỉ xuất chi tiết học sinh thuộc lớp được phân công.'
                    : ''}
                </div>
              </div>
            )}

            {exportType === 'student_violations' && (
              <div className="sm:col-span-2 space-y-2.5 bg-slate-50 border border-slate-200 rounded-xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-bold text-slate-800">
                    Chọn học sinh ({filteredExportStudents.length}/{scopedStudentsForExport.length} HS)
                  </label>
                  {selectedExportStudent && (
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 border border-blue-200 rounded-md text-xs font-semibold text-blue-900">
                      <span>
                        Đang chọn: {selectedExportStudent.fullName} ({selectedExportStudent.className} -{' '}
                        {selectedExportStudent.studentCode})
                      </span>
                      <button
                        type="button"
                        onClick={() => setExpStudentId('')}
                        title="Bỏ chọn học sinh"
                        className="text-blue-700 hover:text-red-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={expStudentQuery}
                      onChange={(e) => setExpStudentQuery(e.target.value)}
                      placeholder="Đánh tên học sinh (có/không dấu), lớp hoặc mã HS để tìm nhanh..."
                      className="w-full pl-9 pr-9 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                    {expStudentQuery && (
                      <button
                        type="button"
                        onClick={() => setExpStudentQuery('')}
                        title="Xóa từ khóa tìm kiếm"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <select
                    value={selectedExportStudent ? expStudentId : ''}
                    onChange={(e) => setExpStudentId(e.target.value)}
                    aria-label="Chọn học sinh"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Tất cả học sinh trong phạm vi lớp</option>
                    {filteredExportStudents.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.fullName} ({s.className} - {s.studentCode})
                      </option>
                    ))}
                  </select>
                </div>

                {expStudentQuery.trim() && (
                  <div className="border border-slate-200 rounded-lg bg-white max-h-40 overflow-y-auto divide-y divide-slate-100">
                    {filteredExportStudents.length === 0 ? (
                      <div className="p-3 text-xs text-slate-500 text-center">
                        Không tìm thấy học sinh khớp với "{expStudentQuery}".
                      </div>
                    ) : (
                      filteredExportStudents.slice(0, 30).map((s) => {
                        const isPicked = expStudentId === s.id;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => setExpStudentId(s.id)}
                            className={`w-full px-3 py-2 text-left text-xs sm:text-sm flex items-center justify-between transition-colors ${
                              isPicked
                                ? 'bg-blue-50 text-blue-900 font-bold'
                                : 'hover:bg-slate-50 text-slate-800'
                            }`}
                          >
                            <span className="truncate">{s.fullName}</span>
                            <span className="text-xs text-slate-500 font-mono tabular-nums shrink-0 ml-2">
                              {s.className} · {s.studentCode}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-200">
            <div className="text-xs text-slate-500">
              Định dạng: .xlsx thực tế · Font Times New Roman · Kẻ khung & căn chỉnh khổ A4.
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={previewing || exporting}
                onClick={handlePreviewFile}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-bold rounded-lg transition-colors"
              >
                <Eye className="w-4 h-4" />
                {previewing ? 'Đang tạo xem trước...' : 'Xem trước file'}
              </button>
              <button
                type="button"
                disabled={exporting || previewing}
                onClick={handleRunExport}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-bold rounded-lg transition-colors"
              >
                <Download className="w-4 h-4" />
                {exporting ? 'Đang tạo file Excel...' : 'Tải file Excel (.xlsx)'}
              </button>
            </div>
          </div>

          {previewState && (
            <div ref={previewSectionRef} className="pt-2">
              <ExcelWorkbookPreview
                workbook={previewState.workbook}
                fileName={previewState.fileName}
                metaNote={previewState.metaNote}
                isStale={isPreviewStale}
                downloading={exporting}
                onRefreshPreview={handlePreviewFile}
                onDownload={handleRunExport}
                onClose={() => setPreviewState(null)}
              />
            </div>
          )}
        </div>
      ) : (
        <HistoricalImportPanel />
      )}
    </div>
  );
}
