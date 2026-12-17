import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Flag,
  Lock,
  Maximize2,
  Minimize2,
  Printer,
  Send,
  Trophy,
  Unlock,
  X,
} from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { exportWeeklySummaryExcel } from '../services/excelExport';
import { saveWeeklyResultsBatch, upsertDocument } from '../services/firestoreService';
import { computeClassWeeklyResult, rankWeeklyResultsByGrade } from '../services/scoring';
import { GradeLevel, WeeklyResult } from '../types';
import { formatDateDDMMYYYY, getShortDayLabelVN } from '../utils/vietnamese';

export function WeeklySummaryPage() {
  const {
    effectiveRole,
    assignedClassIds,
    settings,
    classes,
    weeks,
    weeklyThemes,
    violations,
    lessonRecords,
    cleaningRecords,
    participations,
    bonusRecords,
    weeklyResults,
    ensureHistoricalLoaded,
    refreshAllData,
    showToast,
  } = useApp();

  const isAdmin = effectiveRole === 'admin';
  const [selectedWeekId, setSelectedWeekId] = useState(
    settings.activeWeekId || weeks[weeks.length - 1]?.id || 'week_15'
  );
  const [showDetailCols, setShowDetailCols] = useState(true);
  const [presentationMode, setPresentationMode] = useState(false);
  const [inspectResult, setInspectResult] = useState<WeeklyResult | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedWeek = useMemo(
    () => weeks.find((w) => w.id === selectedWeekId) || weeks[weeks.length - 1],
    [weeks, selectedWeekId]
  );

  useEffect(() => {
    const activeId = settings.activeWeekId || 'week_15';
    if (selectedWeek && selectedWeek.id !== activeId) {
      void ensureHistoricalLoaded();
    }
  }, [selectedWeek, settings.activeWeekId, ensureHistoricalLoaded]);

  const activeTheme = useMemo(
    () => weeklyThemes.find((t) => t.id === selectedWeek?.themeId),
    [weeklyThemes, selectedWeek]
  );

  const isProvisional = Boolean(
    selectedWeek && selectedWeek.status !== 'finalized' && !selectedWeek.published
  );

  const groupedResults = useMemo(() => {
    if (!selectedWeek) return { '10': [], '11': [], '12': [] } as Record<GradeLevel, WeeklyResult[]>;

    const raw = classes.map((cls) => {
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
        theme: activeTheme,
        existingFrozenResult: existing,
      });
    });
    return rankWeeklyResultsByGrade(raw, selectedWeek);
  }, [
    selectedWeek,
    classes,
    weeklyResults,
    violations,
    lessonRecords,
    cleaningRecords,
    participations,
    bonusRecords,
    activeTheme,
  ]);

  const activeDays = selectedWeek?.activeDays || [];

  const isWeek15 = selectedWeek?.id === 'week_15' || selectedWeek?.weekNumber === 15;
  const showMovementCol = useMemo(() => {
    if (isWeek15) return false;
    return (['10', '11', '12'] as GradeLevel[]).some((g) =>
      (groupedResults[g] || []).some((r) => (r.movementScore ?? 0) !== 0)
    );
  }, [isWeek15, groupedResults]);

  const getGradeWinner = (grade: GradeLevel) => {
    const list = groupedResults[grade] || [];
    const explicitTop = list.find((r) => r.isTopOfGrade);
    return explicitTop || list.find((r) => r.rank === 1);
  };

  const getGradeTies = (grade: GradeLevel) => {
    const list = groupedResults[grade] || [];
    const rank1 = list.filter((r) => r.rank === 1);
    const maxRank = list.length > 0 ? Math.max(...list.map((r) => r.rank)) : 1;
    const lastRank = list.filter((r) => r.rank === maxRank);
    return { rank1Ties: rank1, lastRankTies: lastRank };
  };

  const laborPenaltyClasses = useMemo(() => {
    return (['10', '11', '12'] as GradeLevel[])
      .flatMap((g) => groupedResults[g])
      .filter((r) => r.needsLaborPenalty);
  }, [groupedResults]);

  const handleFinalizeOrUnlockWeek = async (finalize: boolean) => {
    if (!isAdmin || !selectedWeek) return;
    setBusy(true);
    try {
      const allRows = [...groupedResults['10'], ...groupedResults['11'], ...groupedResults['12']].map((r) => ({
        ...r,
        published: finalize ? selectedWeek.published : selectedWeek.published,
      }));
      if (finalize) {
        await saveWeeklyResultsBatch(allRows, `Tổng kết & khóa ${selectedWeek.name}`);
      }
      await upsertDocument(
        'weeks',
        { ...selectedWeek, status: finalize ? 'finalized' : 'in_progress' },
        `${finalize ? 'Khóa' : 'Mở khóa'} ${selectedWeek.name}`,
        false
      );
      await refreshAllData();
      showToast(finalize ? `Đã tổng kết và khóa ${selectedWeek.name}.` : `Đã mở khóa ${selectedWeek.name}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khi cập nhật trạng thái tuần.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePublishResults = async (publish: boolean) => {
    if (!isAdmin || !selectedWeek) return;
    setBusy(true);
    try {
      const allRows = [...groupedResults['10'], ...groupedResults['11'], ...groupedResults['12']].map((r) => ({
        ...r,
        published: publish,
      }));
      await saveWeeklyResultsBatch(
        allRows,
        `${publish ? 'Công bố' : 'Ẩn công bố'} kết quả ${selectedWeek.name}`
      );
      await upsertDocument(
        'weeks',
        { ...selectedWeek, published: publish },
        `${publish ? 'Công bố' : 'Thu hồi công bố'} ${selectedWeek.name}`,
        false
      );
      await refreshAllData();
      showToast(
        publish
          ? `Đã công bố kết quả ${selectedWeek.name} cho Chế độ Bình thường & GVCN.`
          : `Đã ẩn kết quả công bố ${selectedWeek.name}.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi công bố kết quả.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSetTieWinner = async (grade: GradeLevel, classId: string) => {
    if (!isAdmin || !selectedWeek) return;
    const updatedOverrides = { ...(selectedWeek.tieWinnerOverrides || {}), [grade]: classId };
    await upsertDocument(
      'weeks',
      { ...selectedWeek, tieWinnerOverrides: updatedOverrides },
      `Xác nhận lớp nhận cờ Nhất Khối ${grade} - ${selectedWeek.name}`,
      false
    );
    showToast(`Đã xác nhận lớp nhận cờ Nhất Khối ${grade}.`);
  };

  const handleExportExcel = async () => {
    if (!selectedWeek) return;
    await exportWeeklySummaryExcel({
      settings,
      week: selectedWeek,
      groupedResults,
      fileName: `Tong_ket_thi_dua_${selectedWeek.name.replace(/\s+/g, '_')}.xlsx`,
    });
  };

  const canInspectStudents = (classId: string) =>
    effectiveRole === 'admin' || (effectiveRole === 'gvcn' && assignedClassIds.includes(classId));

  const inspectedClassViolations = useMemo(() => {
    if (!inspectResult || !selectedWeek || !canInspectStudents(inspectResult.classId)) return [];
    return violations.filter(
      (v) => !v.deleted && v.weekId === selectedWeek.id && v.classId === inspectResult.classId
    );
  }, [inspectResult, selectedWeek, violations, effectiveRole, assignedClassIds]);

  return (
    <div
      className={
        presentationMode
          ? 'fixed inset-0 z-50 bg-slate-50 overflow-y-auto p-6 sm:p-8 space-y-6'
          : 'space-y-6'
      }
    >
      {/* Flag Salute Header Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-blue-700 mb-1">
              <Flag className="w-4 h-4" />
              <span>GIAO DIỆN CHÀO CỜ — TỔNG KẾT THI ĐUA TUẦN</span>
              {selectedWeek && (
                <>
                  <span>·</span>
                  <span
                    className={
                      selectedWeek.status === 'finalized'
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }
                  >
                    {selectedWeek.status === 'finalized'
                      ? 'Đã tổng kết (Khóa)'
                      : selectedWeek.status === 'not_started'
                      ? 'Chưa bắt đầu'
                      : 'Đang thực hiện'}
                  </span>
                  <span>·</span>
                  <span className={selectedWeek.published ? 'text-emerald-700' : 'text-amber-700'}>
                    {selectedWeek.published ? 'Đã công bố chính thức' : 'Bảng điểm tạm thời'}
                  </span>
                </>
              )}
            </div>
            <h2 className={`font-bold text-slate-900 ${presentationMode ? 'text-2xl sm:text-3xl' : 'text-xl'}`}>
              {selectedWeek ? `TỔNG KẾT THI ĐUA ${selectedWeek.name}` : 'CHƯA CÓ TUẦN THI ĐUA'}
            </h2>
            {selectedWeek && (
              <div className="mt-1.5 space-y-2">
                <p className={`text-slate-600 ${presentationMode ? 'text-base' : 'text-sm'}`}>
                  Thời gian:{' '}
                  <span className="font-semibold">
                    {formatDateDDMMYYYY(selectedWeek.startDate)} – {formatDateDDMMYYYY(selectedWeek.endDate)}
                  </span>
                </p>
                {(activeTheme?.title || selectedWeek.themeName) && (
                  <div className="inline-flex flex-wrap items-center gap-2.5 px-4 py-2 rounded-xl bg-blue-50 border border-blue-200">
                    <span
                      className={`font-bold uppercase tracking-wide text-blue-700 ${
                        presentationMode ? 'text-sm' : 'text-xs'
                      }`}
                    >
                      Chủ điểm:
                    </span>
                    <span
                      className={`font-extrabold text-blue-900 leading-snug ${
                        presentationMode ? 'text-xl sm:text-2xl' : 'text-base sm:text-lg'
                      }`}
                    >
                      {selectedWeek.status === 'finalized'
                        ? selectedWeek.themeName || activeTheme?.title
                        : activeTheme?.title || selectedWeek.themeName}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Controls */}
          <div className="no-print flex flex-wrap items-center gap-2">
            <select
              value={selectedWeek?.id || ''}
              onChange={(e) => setSelectedWeekId(e.target.value)}
              className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
            >
              {weeks.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({formatDateDDMMYYYY(w.startDate)} – {formatDateDDMMYYYY(w.endDate)})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowDetailCols((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 rounded-lg text-slate-700"
            >
              {showDetailCols ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showDetailCols ? 'Ẩn cột chi tiết' : 'Hiện cột chi tiết'}
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 rounded-lg text-slate-700"
            >
              <Printer className="w-3.5 h-3.5" />
              In bảng thi đua
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Xuất Excel
            </button>

            <button
              type="button"
              onClick={() => setPresentationMode((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
            >
              {presentationMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              {presentationMode ? 'Thoát trình chiếu' : 'Trình chiếu toàn màn hình'}
            </button>
          </div>
        </div>

        {/* Admin Finalize & Publish Actions */}
        {isAdmin && selectedWeek && (
          <div className="no-print pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              Quy tắc tuần: Tuần đã tổng kết sẽ được khóa để không bị thay đổi khi cập nhật quy định điểm mới.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedWeek.status === 'finalized' ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleFinalizeOrUnlockWeek(false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  Mở khóa tuần
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleFinalizeOrUnlockWeek(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white rounded-lg"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Tổng kết tuần
                </button>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={() => handlePublishResults(!selectedWeek.published)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg ${
                  selectedWeek.published
                    ? 'bg-slate-200 text-slate-800 hover:bg-slate-300'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                <Send className="w-3.5 h-3.5" />
                {selectedWeek.published ? 'Ẩn công bố' : 'Công bố kết quả'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 3 Honor Frames: NHẤT KHỐI 10, 11, 12 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 print-break-inside-avoid">
        {(['10', '11', '12'] as GradeLevel[]).map((grade) => {
          const winner = getGradeWinner(grade);
          const { rank1Ties } = getGradeTies(grade);
          return (
            <div
              key={grade}
              className="bg-white border border-emerald-200 rounded-xl p-5 flex flex-col justify-between"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-emerald-700 tracking-wide">
                    NHẤT KHỐI {grade}{isProvisional ? ' (TẠM THỜI)' : ''}
                  </div>
                  <div
                    className={`font-extrabold text-slate-900 mt-1 ${
                      presentationMode ? 'text-4xl' : 'text-3xl'
                    }`}
                  >
                    {winner ? winner.className : '—'}
                  </div>
                </div>
                <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                  <Trophy className="w-6 h-6" />
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-sm">
                <span className="text-slate-600">
                  Tổng điểm:{' '}
                  <strong className="font-mono text-emerald-700 tabular-nums">
                    {winner ? `${winner.totalScore} điểm` : '—'}
                  </strong>
                </span>
                <span className="font-semibold text-emerald-700">
                  Hạng {winner ? winner.rank : '—'}
                </span>
              </div>

              {isAdmin && rank1Ties.length > 1 && (
                <div className="no-print mt-3 p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs">
                  <div className="font-semibold text-amber-800 mb-1.5">
                    Đồng hạng nhất ({rank1Ties.map((t) => t.className).join(', ')}). Xác nhận lớp nhận cờ:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {rank1Ties.map((t) => (
                      <button
                        key={t.classId}
                        type="button"
                        onClick={() => handleSetTieWinner(grade, t.classId)}
                        className={`px-2 py-1 rounded font-semibold ${
                          winner?.classId === t.classId
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white border border-amber-300 text-amber-900'
                        }`}
                      >
                        {t.className}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Labor Penalty Warning Box (<150 points) */}
      {laborPenaltyClasses.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="text-sm text-red-900">
            <div className="font-bold">
              Danh sách lớp cần lao động phạt ({laborPenaltyClasses.length} lớp — dưới mốc {selectedWeek?.laborPenaltyThreshold ?? 150} điểm):
            </div>
            <div className="mt-1 flex flex-wrap gap-2">
              {laborPenaltyClasses.map((r) => (
                <span key={r.classId} className="font-mono font-bold text-red-700">
                  {r.className} ({r.totalScore}đ)
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 3 Grade Ranking Tables */}
      {(['10', '11', '12'] as GradeLevel[]).map((grade) => {
        const rows = groupedResults[grade] || [];
        return (
          <div key={grade} className="bg-white border border-slate-200 rounded-xl overflow-hidden print-break-inside-avoid">
            <div className="px-4 py-3 bg-blue-50 border-b border-blue-100 flex items-center justify-between">
              <h3 className={`font-bold text-blue-900 ${presentationMode ? 'text-lg' : 'text-sm'}`}>
                BẢNG XẾP HẠNG THI ĐUA KHỐI {grade}{isProvisional ? ' TẠM THỜI' : ''} ({rows.length} lớp)
              </h3>
              <span className="text-xs text-blue-700">Nhấn vào tên lớp để xem chi tiết điểm</span>
            </div>

            {rows.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500">
                {effectiveRole === 'public'
                  ? `Kết quả ${selectedWeek?.name || 'tuần này'} chưa được công bố công khai.`
                  : 'Chưa có dữ liệu bảng điểm cho khối này.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={`w-full text-left ${presentationMode ? 'text-sm' : 'text-xs'}`}>
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                    <tr>
                      <th className="px-2.5 py-2.5 text-center">STT</th>
                      <th className="px-2.5 py-2.5">Lớp</th>
                      <th className="px-2.5 py-2.5 text-right">Sĩ số</th>
                      <th className="px-2.5 py-2.5 text-right">K.Đầu</th>
                      {showDetailCols &&
                        activeDays.map((d) => (
                          <th key={d} className="px-2 py-2.5 text-right whitespace-nowrap">
                            <div>{getShortDayLabelVN(d)}</div>
                            <div className="text-[10px] font-normal text-slate-500">
                              {formatDateDDMMYYYY(d).slice(0, 5)}
                            </div>
                          </th>
                        ))}
                      {showDetailCols && (
                        <>
                          <th className="px-2 py-2.5 text-right">Sổ ĐB</th>
                          <th className="px-2 py-2.5 text-right">Vệ sinh</th>
                          <th className="px-2 py-2.5 text-right">Bồn hoa</th>
                          <th className="px-2 py-2.5 text-right">LĐ TN</th>
                          {showMovementCol && <th className="px-2 py-2.5 text-right">Phong trào</th>}
                          <th className="px-2 py-2.5 text-right">Chủ điểm</th>
                        </>
                      )}
                      <th className="px-3 py-2.5 text-right">Tổng điểm</th>
                      <th className="px-3 py-2.5 text-center">Hạng</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((r, idx) => {
                      const isLow = r.needsLaborPenalty || r.totalScore < (selectedWeek?.laborPenaltyThreshold ?? 150);
                      const isTop = r.isTopOfGrade || r.rank === 1;
                      return (
                        <tr
                          key={r.classId}
                          className={
                            isLow
                              ? 'bg-red-50/70 text-red-900'
                              : isTop
                              ? 'bg-emerald-50/60 text-emerald-950'
                              : 'hover:bg-slate-50'
                          }
                        >
                          <td className="px-2.5 py-2.5 text-center tabular-nums text-slate-500">{idx + 1}</td>
                          <td className="px-2.5 py-2.5 font-bold">
                            <button
                              type="button"
                              onClick={() => setInspectResult(r)}
                              className="text-left hover:underline text-blue-800 font-bold"
                            >
                              {r.className}
                            </button>
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">{r.studentCount ?? 0}</td>
                          <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">{r.startScore}</td>
                          {showDetailCols &&
                            activeDays.map((d) => {
                              const val = r.dayScores?.[d] ?? 0;
                              return (
                                <td
                                  key={d}
                                  className={`px-2 py-2.5 text-right font-mono tabular-nums ${
                                    val < 0 ? 'text-red-600' : val > 0 ? 'text-emerald-700' : 'text-slate-400'
                                  }`}
                                >
                                  {val}
                                </td>
                              );
                            })}
                          {showDetailCols && (
                            <>
                              <td className="px-2 py-2.5 text-right font-mono tabular-nums">{r.lessonPenalty ?? 0}</td>
                              <td className="px-2 py-2.5 text-right font-mono tabular-nums">{r.weekendCleaningScore ?? 0}</td>
                              <td className="px-2 py-2.5 text-right font-mono tabular-nums">{r.flowerbedScore ?? 0}</td>
                              <td className="px-2 py-2.5 text-right font-mono tabular-nums">{r.volunteerScore ?? 0}</td>
                              {showMovementCol && (
                                <td className="px-2 py-2.5 text-right font-mono tabular-nums">{r.movementScore ?? 0}</td>
                              )}
                              <td className="px-2 py-2.5 text-right font-mono tabular-nums">{r.themeScore ?? 0}</td>
                            </>
                          )}
                          <td
                            className={`px-3 py-2.5 text-right font-mono font-extrabold tabular-nums ${
                              isLow ? 'text-red-600' : isTop ? 'text-emerald-700' : 'text-slate-900'
                            }`}
                          >
                            {r.totalScore}
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono font-bold tabular-nums">
                            {r.rank}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}

      {/* Class Score Breakdown Modal */}
      {inspectResult && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[88vh] flex flex-col shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2">
                <Award className="w-5 h-5 text-blue-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  Chi tiết điểm thi đua Lớp {inspectResult.className} — {selectedWeek?.name}
                </h3>
              </div>
              <button onClick={() => setInspectResult(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Điểm khởi đầu</div>
                  <div className="text-base font-mono font-bold text-slate-900 mt-0.5">{inspectResult.startScore}</div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Vi phạm ngày</div>
                  <div className="text-base font-mono font-bold text-red-600 mt-0.5">{inspectResult.dailyViolationTotal ?? 0}</div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Sổ đầu bài</div>
                  <div className="text-base font-mono font-bold text-slate-900 mt-0.5">{inspectResult.lessonPenalty ?? 0}</div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Vệ sinh + Bồn hoa</div>
                  <div className="text-base font-mono font-bold text-slate-900 mt-0.5">
                    {(inspectResult.weekendCleaningScore ?? 0) + (inspectResult.flowerbedScore ?? 0)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Lao động tình nguyện</div>
                  <div className="text-base font-mono font-bold text-emerald-700 mt-0.5">{inspectResult.volunteerScore ?? 0}</div>
                </div>
                {showMovementCol && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="text-slate-500">Phong trào</div>
                    <div className="text-base font-mono font-bold text-emerald-700 mt-0.5">{inspectResult.movementScore ?? 0}</div>
                  </div>
                )}
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Chủ điểm + Khác</div>
                  <div className="text-base font-mono font-bold text-emerald-700 mt-0.5">
                    {(inspectResult.themeScore ?? 0) + (inspectResult.otherScore ?? 0)}
                  </div>
                </div>
                <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg">
                  <div className="text-blue-700 font-semibold">Tổng điểm (Hạng {inspectResult.rank})</div>
                  <div className="text-lg font-mono font-extrabold text-blue-900 mt-0.5">{inspectResult.totalScore}</div>
                </div>
              </div>

              {canInspectStudents(inspectResult.classId) ? (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-700">
                    Chi tiết vi phạm cá nhân trong tuần ({inspectedClassViolations.length} lượt)
                  </h4>
                  {inspectedClassViolations.length === 0 ? (
                    <p className="text-xs text-slate-500 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      Không có bản ghi vi phạm chi tiết nào trong tuần này.
                    </p>
                  ) : (
                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-50 border-b border-slate-200 font-semibold">
                          <tr>
                            <th className="px-3 py-2">Ngày</th>
                            <th className="px-3 py-2">Học sinh</th>
                            <th className="px-3 py-2">Vi phạm</th>
                            <th className="px-3 py-2 text-right">Điểm</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {inspectedClassViolations.map((v) => (
                            <tr key={v.id}>
                              <td className="px-3 py-2 font-mono">{formatDateDDMMYYYY(v.date)}</td>
                              <td className="px-3 py-2 font-semibold">{v.studentName}</td>
                              <td className="px-3 py-2">{v.violationTypeName}</td>
                              <td className="px-3 py-2 text-right font-mono font-bold text-red-600">{v.totalPoints}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
                  Thông tin họ tên học sinh vi phạm của lớp khác được ẩn để bảo vệ quyền riêng tư theo phân quyền hệ thống.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
