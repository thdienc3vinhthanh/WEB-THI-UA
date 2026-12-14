import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { AccessGate } from '../components/AccessGate';
import { HistoricalImportPanel } from '../components/HistoricalImportPanel';
import { useApp } from '../contexts/AppContext';
import {
  exportActivitiesExcel,
  exportCleaningExcel,
  exportSemesterSummaryExcel,
  exportViolationsExcel,
  exportWeeklySummaryExcel,
} from '../services/excelExport';
import { computeClassWeeklyResult, rankWeeklyResultsByGrade } from '../services/scoring';
import { GradeLevel } from '../types';
import { formatDateDDMMYYYY, getTodayISO_VN } from '../utils/vietnamese';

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
        <HistoricalImportPanel />
      )}
    </div>
  );
}
