import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import { AccessGate } from '../components/AccessGate';
import { useApp } from '../contexts/AppContext';
import {
  exportActivitiesExcel,
  exportCleaningExcel,
  exportSemesterSummaryExcel,
  exportViolationsExcel,
  exportWeeklySummaryExcel,
} from '../services/excelExport';
import { analyzeHistoricalExcelWorkbook, HistoricalImportPreview } from '../services/excelImport';
import { saveWeeklyResultsBatch, upsertDocument } from '../services/firestoreService';
import { computeClassWeeklyResult, rankWeeklyResultsByGrade } from '../services/scoring';
import { GradeLevel, ViolationRecord } from '../types';
import { formatDateDDMMYYYY, getNowISO, getTodayISO_VN, makeSafeId } from '../utils/vietnamese';

type ExportType =
  | 'daily_violations'
  | 'weekly_violations'
  | 'monthly_violations'
  | 'class_violations'
  | 'student_violations'
  | 'weekly_summary'
  | 'semester_summary'
  | 'cleaning_summary'
  | 'activities_summary'
  | 'school_comprehensive';

export function ExcelCenterPage() {
  const {
    effectiveRole,
    assignedClassIds,
    firebaseUser,
    userAccount,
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
    showToast,
  } = useApp();

  const isAdmin = effectiveRole === 'admin';
  const [activeTab, setActiveTab] = useState<'export' | 'import_history'>('export');

  // Export state
  const [exportType, setExportType] = useState<ExportType>('weekly_summary');
  const [scopeMode, setScopeMode] = useState<'all' | 'grade' | 'multi_class'>('all');
  const [selectedGrade, setSelectedGrade] = useState<GradeLevel>('10');
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>(
    assignedClassIds.length > 0 ? assignedClassIds : [classes[0]?.id || 'class_10A1']
  );
  const [expDate, setExpDate] = useState(getTodayISO_VN());
  const [expWeekId, setExpWeekId] = useState(settings.activeWeekId || weeks[0]?.id || 'week_15');
  const [expMonth, setExpMonth] = useState(getTodayISO_VN().slice(0, 7));
  const [expStudentId, setExpStudentId] = useState('');
  const [exporting, setExporting] = useState(false);

  // Historical Import Wizard state (Steps 1 -> 7)
  const [importStep, setImportStep] = useState<number>(1);
  const [preview, setPreview] = useState<HistoricalImportPreview | null>(null);
  const [selectedSheets, setSelectedSheets] = useState<Record<string, boolean>>({});
  const [importing, setImporting] = useState(false);
  const [importDoneSummary, setImportDoneSummary] = useState<{
    weeksImported: number;
    resultsImported: number;
    pendingViolations: number;
    teachersImported: number;
  } | null>(null);

  if (effectiveRole === 'public') {
    return (
      <AccessGate
        title="Xuất & Nhập Excel yêu cầu đăng nhập"
        description="Vui lòng đăng nhập bằng tài khoản Quản trị viên hoặc Giáo viên chủ nhiệm để xuất báo cáo Excel hoặc nhập dữ liệu lịch sử."
      />
    );
  }

  const allowedClasses = useMemo(
    () => (isAdmin ? classes : classes.filter((c) => assignedClassIds.includes(c.id))),
    [classes, isAdmin, assignedClassIds]
  );

  const targetClasses = useMemo(() => {
    if (!isAdmin) return allowedClasses;
    if (scopeMode === 'all') return classes;
    if (scopeMode === 'grade') return classes.filter((c) => c.grade === selectedGrade);
    return classes.filter((c) => selectedClassIds.includes(c.id));
  }, [isAdmin, allowedClasses, scopeMode, classes, selectedGrade, selectedClassIds]);

  const targetClassIdSet = useMemo(() => new Set(targetClasses.map((c) => c.id)), [targetClasses]);

  const pendingConfirmViolations = useMemo(
    () => violations.filter((v) => !v.deleted && v.needsConfirmation),
    [violations]
  );

  const handleRunExport = async () => {
    setExporting(true);
    try {
      const scopedViolations = violations.filter(
        (v) => !v.deleted && targetClassIdSet.has(v.classId)
      );
      const selectedWeek = weeks.find((w) => w.id === expWeekId) || weeks[0];

      if (exportType === 'daily_violations') {
        const list = scopedViolations.filter((v) => v.date === expDate);
        await exportViolationsExcel({
          settings,
          title: 'DANH SÁCH HỌC SINH VI PHẠM HẰNG NGÀY',
          periodLabel: `Ngày ${formatDateDDMMYYYY(expDate)}`,
          violations: list,
          weeks,
          fileName: `Vi_pham_ngay_${expDate}.xlsx`,
        });
      } else if (exportType === 'weekly_violations') {
        const list = scopedViolations.filter((v) => v.weekId === expWeekId);
        await exportViolationsExcel({
          settings,
          title: `DANH SÁCH VI PHẠM ${selectedWeek?.name || ''}`,
          periodLabel: selectedWeek
            ? `${formatDateDDMMYYYY(selectedWeek.startDate)} – ${formatDateDDMMYYYY(selectedWeek.endDate)}`
            : expWeekId,
          violations: list,
          weeks,
          fileName: `Vi_pham_${selectedWeek?.name.replace(/\s+/g, '_') || expWeekId}.xlsx`,
        });
      } else if (exportType === 'monthly_violations') {
        const list = scopedViolations.filter((v) => v.date.startsWith(expMonth));
        await exportViolationsExcel({
          settings,
          title: `DANH SÁCH VI PHẠM THÁNG ${expMonth}`,
          periodLabel: `Tháng ${expMonth.split('-').reverse().join('/')}`,
          violations: list,
          weeks,
          fileName: `Vi_pham_thang_${expMonth}.xlsx`,
        });
      } else if (exportType === 'class_violations') {
        const list = scopedViolations;
        const clsNames = targetClasses.map((c) => c.name).join(', ');
        await exportViolationsExcel({
          settings,
          title: `DANH SÁCH VI PHẠM LỚP ${clsNames.slice(0, 40)}`,
          periodLabel: `Năm học ${settings.currentSchoolYearLabel || '2026 - 2027'}`,
          violations: list,
          weeks,
          fileName: `Vi_pham_theo_lop.xlsx`,
        });
      } else if (exportType === 'student_violations') {
        const stu = students.find((s) => s.id === expStudentId);
        const list = stu
          ? scopedViolations.filter(
              (v) => v.studentId === stu.id || (v.classId === stu.classId && v.studentName === stu.fullName)
            )
          : scopedViolations;
        await exportViolationsExcel({
          settings,
          title: stu
            ? `DANH SÁCH VI PHẠM HỌC SINH: ${stu.fullName} (${stu.className})`
            : 'DANH SÁCH VI PHẠM HỌC SINH',
          periodLabel: `Năm học ${settings.currentSchoolYearLabel || '2026 - 2027'}`,
          violations: list,
          weeks,
          fileName: stu ? `Vi_pham_${stu.studentCode}.xlsx` : 'Vi_pham_hoc_sinh.xlsx',
        });
      } else if (exportType === 'weekly_summary') {
        if (!selectedWeek) throw new Error('Chưa chọn tuần thi đua.');
        const theme = weeklyThemes.find((t) => t.id === selectedWeek.themeId);
        const raw = targetClasses.map((cls) => {
          const existing = weeklyResults.find(
            (r) => r.weekId === selectedWeek.id && r.classId === cls.id
          );
          if (!isAdmin && existing) return existing;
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
        await exportWeeklySummaryExcel({
          settings,
          week: selectedWeek,
          groupedResults: grouped,
          fileName: `Tong_ket_thi_dua_${selectedWeek.name.replace(/\s+/g, '_')}.xlsx`,
        });
      } else if (exportType === 'semester_summary' || exportType === 'school_comprehensive') {
        await exportSemesterSummaryExcel({
          settings,
          title:
            exportType === 'semester_summary'
              ? 'BẢNG TỔNG HỢP THI ĐUA HỌC KỲ'
              : 'BÁO CÁO TỔNG HỢP THI ĐUA TOÀN TRƯỜNG',
          periodLabel: `Năm học ${settings.currentSchoolYearLabel || '2026 - 2027'}`,
          classes: targetClasses,
          weeks,
          results: weeklyResults.filter((r) => isAdmin || r.published),
          fileName:
            exportType === 'semester_summary'
              ? 'Tong_hop_thi_dua_hoc_ky.xlsx'
              : 'Bao_cao_tong_hop_toan_truong.xlsx',
        });
      } else if (exportType === 'cleaning_summary') {
        const list = cleaningRecords.filter(
          (c) => !c.deleted && targetClassIdSet.has(c.classId)
        );
        await exportCleaningExcel({
          settings,
          periodLabel: `Năm học ${settings.currentSchoolYearLabel || '2026 - 2027'}`,
          records: list,
          weeks,
          fileName: 'Thong_ke_ve_sinh_bon_hoa.xlsx',
        });
      } else if (exportType === 'activities_summary') {
        const list = participations.filter(
          (p) => !p.deleted && targetClassIdSet.has(p.classId)
        );
        await exportActivitiesExcel({
          settings,
          periodLabel: `Năm học ${settings.currentSchoolYearLabel || '2026 - 2027'}`,
          activities: activities.filter((a) => !a.deleted),
          participations: list,
          fileName: 'Thong_ke_phong_trao_hoi_thi.xlsx',
        });
      }

      showToast('Đã xuất file Excel (.xlsx) thành công!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xuất file Excel.', 'error');
    } finally {
      setExporting(false);
    }
  };

  // Historical Excel Handlers
  const handleSelectHistoricalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !firebaseUser) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = analyzeHistoricalExcelWorkbook(
        buf,
        file.name,
        classes,
        students,
        settings.currentSchoolYearId,
        weeklyResults,
        firebaseUser.uid
      );
      setPreview(parsed);
      const selMap: Record<string, boolean> = {};
      for (const s of parsed.sheets) {
        selMap[s.sheetName] = s.selected;
      }
      setSelectedSheets(selMap);
      setImportStep(2);
      setImportDoneSummary(null);
    } catch (err) {
      showToast(`Lỗi đọc file Excel: ${err instanceof Error ? err.message : ''}`, 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleCommitHistoricalImport = async () => {
    if (!preview || !firebaseUser) return;
    setImporting(true);
    try {
      const activeSheetWeekNumbers = new Set(
        preview.sheets
          .filter((s) => s.type === 'week' && selectedSheets[s.sheetName] && s.weekNumber)
          .map((s) => s.weekNumber!)
      );

      const weeksToSave = preview.weeks.filter((w) => activeSheetWeekNumbers.has(w.weekNumber));
      for (const wk of weeksToSave) {
        await upsertDocument('weeks', wk, undefined, false);
      }

      const resultsToSave = preview.weeklyResults.filter((r) =>
        activeSheetWeekNumbers.has(r.weekNumber)
      );
      if (resultsToSave.length > 0) {
        await saveWeeklyResultsBatch(resultsToSave);
      }

      // Save extracted student violation notes (with includedInDayTotal: false so never double-counted)
      const violsToSave = preview.extractedViolations.filter((v) =>
        weeksToSave.some((w) => w.id === v.weekId)
      );
      for (const v of violsToSave) {
        await upsertDocument('violations', v, undefined, false);
      }

      // Import GVCN if sheet selected
      let teachersImported = 0;
      const gvcnSelected = preview.sheets.some((s) => s.type === 'gvcn' && selectedSheets[s.sheetName]);
      if (gvcnSelected) {
        for (const t of preview.teachers) {
          await upsertDocument('teachers', t, undefined, false);
          for (const cid of t.assignedClassIds) {
            const cls = classes.find((c) => c.id === cid);
            if (cls) {
              await upsertDocument('classes', { ...cls, homeroomTeacherName: t.fullName }, undefined, false);
            }
          }
          teachersImported += 1;
        }
      }

      await upsertDocument(
        'import_logs',
        {
          id: makeSafeId(`imp_${Date.now()}`),
          fileName: preview.fileName,
          importType: 'historical_scores',
          sheetNames: preview.sheets.filter((s) => selectedSheets[s.sheetName]).map((s) => s.sheetName),
          importedCount: resultsToSave.length,
          skippedDuplicates: preview.duplicateSkippedCount,
          pendingConfirmationCount: preview.pendingConfirmationCount,
          importedByUid: firebaseUser.uid,
          importedByName: userAccount?.displayName || firebaseUser.displayName || 'Admin',
          createdAt: getNowISO(),
        },
        `Nhập dữ liệu lịch sử từ file ${preview.fileName}`,
        true
      );

      setImportDoneSummary({
        weeksImported: weeksToSave.length,
        resultsImported: resultsToSave.length,
        pendingViolations: violsToSave.filter((v) => v.needsConfirmation).length,
        teachersImported,
      });
      setImportStep(7);
      showToast('Đã nhập dữ liệu lịch sử thành công và đối chiếu không trùng lặp!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khi lưu dữ liệu lịch sử.', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmPendingViolation = async (v: ViolationRecord, studentId: string) => {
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
    showToast(`Đã xác nhận học sinh ${stu.fullName}.`);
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
                <option value="weekly_violations">2. Danh sách vi phạm theo tuần</option>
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

            {isAdmin && (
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

          {isAdmin && scopeMode === 'grade' && (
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

          {isAdmin && scopeMode === 'multi_class' && (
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
                <input
                  type="date"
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

            {exportType === 'student_violations' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Chọn học sinh</label>
                <select
                  value={expStudentId}
                  onChange={(e) => setExpStudentId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Tất cả học sinh trong phạm vi lớp</option>
                  {students
                    .filter((s) => !s.deleted && targetClassIdSet.has(s.classId))
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.fullName} ({s.className} - {s.studentCode})
                      </option>
                    ))}
                </select>
              </div>
            )}
          </div>

          <div className="pt-2 flex items-center justify-between border-t border-slate-200">
            <div className="text-xs text-slate-500">
              Định dạng: .xlsx thực tế · Font Times New Roman · Kẻ khung & căn chỉnh khổ A4.
            </div>
            <button
              type="button"
              disabled={exporting}
              onClick={handleRunExport}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-bold rounded-lg"
            >
              <Download className="w-4 h-4" />
              {exporting ? 'Đang tạo file Excel...' : 'Tải file Excel (.xlsx)'}
            </button>
          </div>
        </div>
      ) : (
        /* Historical Excel Import 7-step Wizard */
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              {[
                '1. Chọn file',
                '2. Phân tích sheet',
                '3. Xem trước',
                '4. Kiểm tra trùng lặp',
                '5. Xác nhận nội dung',
                '6. Nhập dữ liệu',
                '7. Đối chiếu điểm gốc',
              ].map((lbl, idx) => {
                const stepNum = idx + 1;
                const active = importStep >= stepNum;
                return (
                  <span
                    key={lbl}
                    className={`px-2.5 py-1 rounded-md ${
                      active ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {lbl}
                  </span>
                );
              })}
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="text-xs text-slate-700 space-y-1">
                <div className="font-bold text-slate-900 text-sm">
                  Nhập file SỔ ĐIỂM DANH_ĐẦY ĐỦ TÊN.xlsx
                </div>
                <p>
                  Hệ thống tự động nhận diện cấu trúc từng sheet (TUẦN 01–15, GVCN), bỏ qua TUẦN 09 nếu không có, tự động loại sheet trùng <code>điểm T14</code>, không nhân đôi điểm trừ và giữ nguyên văn bản gốc cần Admin xác nhận.
                </p>
              </div>

              <label className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold rounded-lg cursor-pointer shrink-0">
                <Upload className="w-4 h-4" />
                Chọn file Excel lịch sử
                <input
                  type="file"
                  accept=".xls,.xlsx"
                  onChange={handleSelectHistoricalFile}
                  className="hidden"
                />
              </label>
            </div>

            {preview && (
              <div className="space-y-4">
                {preview.warnings.length > 0 && (
                  <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 space-y-1">
                    <div className="font-bold flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4" />
                      Lưu ý kiểm tra dữ liệu trùng lặp & cấu trúc đặc biệt:
                    </div>
                    {preview.warnings.map((w, i) => (
                      <div key={i}>{w}</div>
                    ))}
                    <div>
                      Bản ghi đã có sẵn (cập nhật ghi đè không trùng): <strong>{preview.duplicateSkippedCount}</strong> · Bản ghi cá nhân cần xác nhận tên/lỗi: <strong>{preview.pendingConfirmationCount}</strong>
                    </div>
                  </div>
                )}

                <div>
                  <h4 className="text-xs font-bold text-slate-700 mb-2">
                    Danh sách sheet phân tích được trong "{preview.fileName}" ({preview.sheets.length} sheet)
                  </h4>
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                        <tr>
                          <th className="px-3 py-2 text-center">Nhập</th>
                          <th className="px-3 py-2">Tên sheet</th>
                          <th className="px-3 py-2">Phân loại</th>
                          <th className="px-3 py-2">Cấu trúc cột</th>
                          <th className="px-3 py-2">Ghi chú phân tích</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {preview.sheets.map((s) => (
                          <tr key={s.sheetName} className={s.type === 'duplicate_ignored' ? 'bg-amber-50/60' : ''}>
                            <td className="px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                disabled={s.type === 'duplicate_ignored' || s.type === 'unknown'}
                                checked={Boolean(selectedSheets[s.sheetName])}
                                onChange={(e) =>
                                  setSelectedSheets((prev) => ({
                                    ...prev,
                                    [s.sheetName]: e.target.checked,
                                  }))
                                }
                              />
                            </td>
                            <td className="px-3 py-2 font-bold">{s.sheetName}</td>
                            <td className="px-3 py-2">{s.type}</td>
                            <td className="px-3 py-2 font-mono">{s.detectedColumns}</td>
                            <td className="px-3 py-2 text-slate-600">{s.statusNote}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Preview first 15 weekly result rows */}
                <div>
                  <h4 className="text-xs font-bold text-slate-700 mb-2">
                    Xem trước kết quả tổng hợp đối chiếu điểm gốc ({preview.weeklyResults.length} dòng lớp-tuần)
                  </h4>
                  <div className="border border-slate-200 rounded-lg overflow-hidden max-h-64 overflow-y-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 border-b border-slate-200 font-semibold sticky top-0">
                        <tr>
                          <th className="px-3 py-2">Tuần</th>
                          <th className="px-3 py-2">Lớp</th>
                          <th className="px-3 py-2 text-right">Điểm ngày</th>
                          <th className="px-3 py-2 text-right">Vệ sinh</th>
                          <th className="px-3 py-2 text-right">Bồn hoa</th>
                          <th className="px-3 py-2 text-right">Chủ điểm</th>
                          <th className="px-3 py-2 text-right">Tổng điểm gốc</th>
                          <th className="px-3 py-2 text-center">Hạng gốc</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {preview.weeklyResults.slice(0, 40).map((r) => (
                          <tr key={r.id}>
                            <td className="px-3 py-1.5">Tuần {r.weekNumber}</td>
                            <td className="px-3 py-1.5 font-bold">{r.className}</td>
                            <td className="px-3 py-1.5 text-right font-mono">{r.dailyViolationTotal}</td>
                            <td className="px-3 py-1.5 text-right font-mono">{r.weekendCleaningScore}</td>
                            <td className="px-3 py-1.5 text-right font-mono">{r.flowerbedScore}</td>
                            <td className="px-3 py-1.5 text-right font-mono">{r.themeScore}</td>
                            <td className="px-3 py-1.5 text-right font-mono font-bold text-blue-700">{r.totalScore}</td>
                            <td className="px-3 py-1.5 text-center font-mono">{r.rank}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    disabled={importing}
                    onClick={handleCommitHistoricalImport}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    {importing ? 'Đang nhập dữ liệu...' : 'Xác nhận nhập dữ liệu lịch sử'}
                  </button>
                </div>
              </div>
            )}

            {importDoneSummary && (
              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 space-y-1">
                <div className="font-bold flex items-center gap-1.5 text-sm">
                  <CheckCircle2 className="w-4 h-4" />
                  Hoàn tất nhập và đối chiếu dữ liệu lịch sử!
                </div>
                <div>
                  Đã lưu {importDoneSummary.weeksImported} tuần · {importDoneSummary.resultsImported} bảng điểm lớp-tuần · {importDoneSummary.teachersImported} GVCN · {importDoneSummary.pendingViolations} bản ghi chi tiết chờ xác nhận tên học sinh.
                </div>
              </div>
            )}
          </div>

          {/* Admin Confirmation Queue for Ambiguous Imported Records */}
          {pendingConfirmViolations.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">
                Danh sách nội dung lịch sử chờ Admin xác nhận ({pendingConfirmViolations.length} bản ghi)
              </h3>
              <div className="overflow-x-auto max-h-80">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold">
                    <tr>
                      <th className="px-3 py-2">Tuần</th>
                      <th className="px-3 py-2">Lớp</th>
                      <th className="px-3 py-2">Nội dung gốc trong Excel</th>
                      <th className="px-3 py-2">Gán đúng học sinh</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pendingConfirmViolations.slice(0, 50).map((v) => {
                      const clsStudents = students.filter((s) => !s.deleted && s.classId === v.classId);
                      return (
                        <tr key={v.id}>
                          <td className="px-3 py-2">{v.weekId}</td>
                          <td className="px-3 py-2 font-bold">{v.className}</td>
                          <td className="px-3 py-2 text-slate-700">{v.rawText || v.studentName}</td>
                          <td className="px-3 py-2">
                            <select
                              defaultValue=""
                              onChange={(e) => {
                                if (e.target.value) handleConfirmPendingViolation(v, e.target.value);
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
            </div>
          )}
        </div>
      )}
    </div>
  );
}
