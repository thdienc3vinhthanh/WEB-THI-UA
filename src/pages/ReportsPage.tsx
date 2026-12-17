import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Flag, Sparkles } from 'lucide-react';
import { DateInputWithDay } from '../components/DateInputWithDay';
import { useApp } from '../contexts/AppContext';
import { GradeLevel } from '../types';
import { formatDateDDMMYYYY } from '../utils/vietnamese';

type PeriodMode = 'day' | 'week' | 'month' | 'semester' | 'year';

export function ReportsPage() {
  const {
    effectiveRole,
    assignedClassIds,
    classes,
    weeks,
    weeklyResults,
    violations,
    lessonRecords,
    cleaningRecords,
    bonusRecords,
    activities,
    participations,
    settings,
    ensureHistoricalLoaded,
  } = useApp();

  useEffect(() => {
    void ensureHistoricalLoaded();
  }, [ensureHistoricalLoaded]);

  const [tab, setTab] = useState<'discipline' | 'cleaning' | 'movements'>('discipline');
  const [periodMode, setPeriodMode] = useState<PeriodMode>('week');
  const [gradeScope, setGradeScope] = useState<'all' | GradeLevel>('all');
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedWeekId, setSelectedWeekId] = useState('all');
  const [selectedMonth, setSelectedMonth] = useState('');

  const scopedClasses = useMemo(
    () =>
      classes.filter((c) => gradeScope === 'all' || c.grade === gradeScope),
    [classes, gradeScope]
  );

  // Filter weeks by periodMode
  const matchedWeekIds = useMemo(() => {
    if (periodMode === 'week' && selectedWeekId !== 'all') return new Set([selectedWeekId]);
    if (periodMode === 'month' && selectedMonth) {
      return new Set(
        weeks
          .filter((w) => w.startDate.startsWith(selectedMonth) || w.endDate.startsWith(selectedMonth))
          .map((w) => w.id)
      );
    }
    return new Set(weeks.map((w) => w.id));
  }, [periodMode, selectedWeekId, selectedMonth, weeks]);

  // 1. Discipline & Emulation Report (excludes missing weeks like Tuần 09 from averages)
  const classEmulationStats = useMemo(() => {
    const threshold = settings.warningThreshold ?? 150;
    return scopedClasses.map((cls) => {
      const res = weeklyResults.filter(
        (r) =>
          r.classId === cls.id &&
          matchedWeekIds.has(r.weekId) &&
          Number.isFinite(r.totalScore) &&
          (effectiveRole === 'admin' || r.published)
      );
      const count = res.length;
      const avg =
        count > 0 ? Number((res.reduce((a, r) => a + r.totalScore, 0) / count).toFixed(1)) : null;
      const topCount = res.filter((r) => r.isTopOfGrade || r.rank === 1).length;
      const lowCount = res.filter((r) => r.totalScore < threshold).length;
      const volunteerSum = res.reduce((a, r) => a + (r.volunteerScore || 0), 0);
      const themeSum = res.reduce((a, r) => a + (r.themeScore || 0), 0);
      return { cls, count, avg, topCount, lowCount, volunteerSum, themeSum };
    });
  }, [scopedClasses, weeklyResults, matchedWeekIds, effectiveRole, settings.warningThreshold]);

  // 1b. Attendance & Lesson Book stats per class
  const classDetailStats = useMemo(() => {
    if (effectiveRole === 'public') return [];
    return scopedClasses
      .filter((c) => effectiveRole === 'admin' || assignedClassIds.includes(c.id))
      .map((cls) => {
        const clsViols = violations.filter(
          (v) =>
            !v.deleted &&
            v.classId === cls.id &&
            (periodMode === 'day' && selectedDate ? v.date === selectedDate : true) &&
            (periodMode === 'month' && selectedMonth ? v.date.startsWith(selectedMonth) : true) &&
            (periodMode === 'week' && selectedWeekId !== 'all' ? v.weekId === selectedWeekId : true)
        );
        const countP = clsViols
          .filter((v) => v.violationTypeId === 'vt_vang_p' || v.violationTypeName.includes('(P)'))
          .reduce((a, v) => a + v.count, 0);
        const countK = clsViols
          .filter((v) => v.violationTypeId === 'vt_vang_k' || v.violationTypeName.includes('(K)'))
          .reduce((a, v) => a + v.count, 0);
        const countLate = clsViols
          .filter((v) => v.violationTypeId === 'vt_di_tre' || v.violationTypeName.toLowerCase().includes('trễ'))
          .reduce((a, v) => a + v.count, 0);

        const clsLessons = lessonRecords.filter(
          (l) =>
            !l.deleted &&
            l.classId === cls.id &&
            (periodMode === 'day' && selectedDate ? l.date === selectedDate : true) &&
            (periodMode === 'month' && selectedMonth ? l.date.startsWith(selectedMonth) : true) &&
            (periodMode === 'week' && selectedWeekId !== 'all' ? l.weekId === selectedWeekId : true)
        );
        const tietA = clsLessons.reduce((a, l) => a + (l.countA || 0), 0);
        const tietB = clsLessons.reduce((a, l) => a + (l.countB || 0), 0);
        const tietC = clsLessons.reduce((a, l) => a + (l.countC || 0), 0);
        const tietD = clsLessons.reduce((a, l) => a + (l.countD || 0), 0);

        const clsBonuses = bonusRecords.filter(
          (b) =>
            !b.deleted &&
            b.classId === cls.id &&
            (periodMode === 'week' && selectedWeekId !== 'all' ? b.weekId === selectedWeekId : true)
        );
        const volunteerPts = clsBonuses
          .filter((b) => b.category === 'volunteer')
          .reduce((a, b) => a + b.points, 0);
        const themePts = clsBonuses
          .filter((b) => b.category === 'theme')
          .reduce((a, b) => a + b.points, 0);

        return { cls, countP, countK, countLate, tietA, tietB, tietC, tietD, volunteerPts, themePts };
      });
  }, [
    effectiveRole,
    scopedClasses,
    assignedClassIds,
    violations,
    lessonRecords,
    bonusRecords,
    periodMode,
    selectedDate,
    selectedMonth,
    selectedWeekId,
  ]);

  // Frequent violations & repeat offenders (Only Admin / GVCN scoped!)
  const scopedViolations = useMemo(() => {
    if (effectiveRole === 'public') return [];
    return violations
      .filter((v) => !v.deleted)
      .filter((v) => effectiveRole === 'admin' || assignedClassIds.includes(v.classId))
      .filter((v) => gradeScope === 'all' || v.grade === gradeScope)
      .filter((v) => {
        if (periodMode === 'day' && selectedDate) return v.date === selectedDate;
        if (periodMode === 'month' && selectedMonth) return v.date.startsWith(selectedMonth);
        if (periodMode === 'week' && selectedWeekId !== 'all') return v.weekId === selectedWeekId;
        return true;
      });
  }, [
    effectiveRole,
    violations,
    assignedClassIds,
    gradeScope,
    periodMode,
    selectedDate,
    selectedMonth,
    selectedWeekId,
  ]);

  const frequentViolationTypes = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of scopedViolations) {
      map.set(v.violationTypeName, (map.get(v.violationTypeName) || 0) + v.count);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
  }, [scopedViolations]);

  const repeatOffenders = useMemo(() => {
    const map = new Map<string, { name: string; className: string; count: number; totalPts: number }>();
    for (const v of scopedViolations) {
      const key = `${v.classId}_${v.studentId || v.studentName}`;
      const cur = map.get(key) || { name: v.studentName, className: v.className, count: 0, totalPts: 0 };
      cur.count += v.count;
      cur.totalPts += v.totalPoints;
      map.set(key, cur);
    }
    return Array.from(map.values())
      .filter((x) => x.count >= 2)
      .sort((a, b) => b.count - a.count)
      .slice(0, 20);
  }, [scopedViolations]);

  // 2. Cleaning Report
  const cleaningStats = useMemo(() => {
    if (effectiveRole === 'public') return [];
    return scopedClasses
      .filter((c) => effectiveRole === 'admin' || assignedClassIds.includes(c.id))
      .map((cls) => {
        const recs = cleaningRecords.filter(
          (r) =>
            !r.deleted &&
            r.classId === cls.id &&
            (periodMode === 'week' && selectedWeekId !== 'all' ? r.weekId === selectedWeekId : true) &&
            (periodMode === 'day' && selectedDate ? r.date === selectedDate : true) &&
            (periodMode === 'month' && selectedMonth ? r.date.startsWith(selectedMonth) : true)
        );
        const dailyEnsured = recs.filter((r) => r.category === 'classroom' && r.status === 'ensured').length;
        const dailyFailed = recs.filter((r) => r.category === 'classroom' && r.status === 'not_ensured').length;
        const weekendEnsured = recs.filter((r) => r.category === 'weekend_cleaning' && r.status === 'ensured').length;
        const weekendFailed = recs.filter((r) => r.category === 'weekend_cleaning' && r.status === 'not_ensured').length;
        const flowerEnsured = recs.filter((r) => r.category === 'flowerbed' && r.status === 'ensured').length;
        const flowerFailed = recs.filter((r) => r.category === 'flowerbed' && r.status === 'not_ensured').length;
        const volunteerEnsured = recs.filter((r) => r.category === 'volunteer_labor' && r.status === 'ensured').length;
        const volunteerFailed = recs.filter((r) => r.category === 'volunteer_labor' && r.status === 'not_ensured').length;
        const totalEnsured = recs.filter((r) => r.status === 'ensured').length;
        const totalFailed = recs.filter((r) => r.status === 'not_ensured').length;
        const latestNote = recs.find((r) => r.notes)?.notes || '';
        return {
          cls,
          dailyEnsured,
          dailyFailed,
          weekendEnsured,
          weekendFailed,
          flowerEnsured,
          flowerFailed,
          volunteerEnsured,
          volunteerFailed,
          totalEnsured,
          totalFailed,
          latestNote,
        };
      });
  }, [
    effectiveRole,
    scopedClasses,
    assignedClassIds,
    cleaningRecords,
    periodMode,
    selectedWeekId,
    selectedDate,
    selectedMonth,
  ]);

  // 3. Movements Report
  const movementStats = useMemo(() => {
    return activities
      .filter((a) => !a.deleted)
      .filter((a) => (periodMode === 'week' && selectedWeekId !== 'all' ? a.weekId === selectedWeekId : true))
      .map((act) => {
        const parts = participations.filter(
          (p) =>
            !p.deleted &&
            p.activityId === act.id &&
            (gradeScope === 'all' || p.grade === gradeScope)
        );
        const joined = parts.filter((p) => p.participated).length;
        const avgRate =
          parts.length > 0
            ? Number((parts.reduce((acc, p) => acc + p.participationRate, 0) / parts.length).toFixed(1))
            : 0;
        const achievements = parts.filter((p) => p.achievement).map((p) => `${p.className}: ${p.achievement}`);
        const totalReward = parts.reduce((acc, p) => acc + p.points, 0);
        return { act, joined, avgRate, achievements, totalReward };
      });
  }, [activities, participations, periodMode, selectedWeekId, gradeScope]);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Báo cáo và Thống kê tổng hợp</h2>
            <p className="text-sm text-slate-500 mt-0.5">
              Số liệu thống kê thực tế theo ngày, tuần, tháng, học kỳ, năm học và theo khối lớp.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('discipline')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md ${
                tab === 'discipline' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              Thi đua, nề nếp
            </button>
            <button
              type="button"
              onClick={() => setTab('cleaning')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md ${
                tab === 'cleaning' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Vệ sinh
            </button>
            <button
              type="button"
              onClick={() => setTab('movements')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md ${
                tab === 'movements' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Flag className="w-3.5 h-3.5" />
              Phong trào
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select
            value={periodMode}
            onChange={(e) => setPeriodMode(e.target.value as PeriodMode)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="day">Theo ngày</option>
            <option value="week">Theo tuần</option>
            <option value="month">Theo tháng</option>
            <option value="semester">Theo học kỳ</option>
            <option value="year">Cả năm học</option>
          </select>

          {periodMode === 'day' && (
            <DateInputWithDay
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          )}
          {periodMode === 'week' && (
            <select
              value={selectedWeekId}
              onChange={(e) => setSelectedWeekId(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">Tất cả các tuần đã có dữ liệu</option>
              {weeks.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
          {periodMode === 'month' && (
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          )}
          {(periodMode === 'semester' || periodMode === 'year') && (
            <div className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-600">
              Năm học {settings.currentSchoolYearLabel || '2026 – 2027'}
            </div>
          )}

          <select
            value={gradeScope}
            onChange={(e) => setGradeScope(e.target.value as 'all' | GradeLevel)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">Toàn trường (31 lớp)</option>
            <option value="10">Riêng Khối 10</option>
            <option value="11">Riêng Khối 11</option>
            <option value="12">Riêng Khối 12</option>
          </select>
        </div>
      </div>

      {/* Tab 1: Discipline */}
      {tab === 'discipline' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-sm font-bold text-slate-900">
              Tổng hợp điểm trung bình, số lần nhất tuần và dưới 150 điểm
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Lớp</th>
                    <th className="px-4 py-2.5">Khối</th>
                    <th className="px-4 py-2.5 text-right">Số tuần có điểm</th>
                    <th className="px-4 py-2.5 text-right">Điểm trung bình</th>
                    <th className="px-4 py-2.5 text-right">LĐ Tình nguyện</th>
                    <th className="px-4 py-2.5 text-right">Chủ điểm</th>
                    <th className="px-4 py-2.5 text-right">Số lần Nhất tuần</th>
                    <th className="px-4 py-2.5 text-right">Số lần &lt;150đ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {classEmulationStats.map(({ cls, count, avg, volunteerSum, themeSum, topCount, lowCount }) => (
                    <tr key={cls.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-bold text-slate-900">{cls.name}</td>
                      <td className="px-4 py-2.5">Khối {cls.grade}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{count}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-blue-700 tabular-nums">
                        {avg !== null ? avg : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{volunteerSum}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{themeSum}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-700 tabular-nums">
                        {topCount}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono font-bold tabular-nums ${
                          lowCount > 0 ? 'text-red-600' : 'text-slate-400'
                        }`}
                      >
                        {lowCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {effectiveRole !== 'public' && (
            <>
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-sm font-bold text-slate-900">
                  Thống kê Điểm danh (P / K / Trễ) & Sổ đầu bài (Tiết A / B / C / D)
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs sm:text-sm text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <tr>
                        <th className="px-3 py-2.5">Lớp</th>
                        <th className="px-3 py-2.5 text-right">Vắng (P)</th>
                        <th className="px-3 py-2.5 text-right">Vắng (K)</th>
                        <th className="px-3 py-2.5 text-right">Đi trễ</th>
                        <th className="px-3 py-2.5 text-right text-emerald-700">Tiết A</th>
                        <th className="px-3 py-2.5 text-right text-amber-700">Tiết B</th>
                        <th className="px-3 py-2.5 text-right text-orange-700">Tiết C</th>
                        <th className="px-3 py-2.5 text-right text-red-700">Tiết D</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {classDetailStats.map((row) => (
                        <tr key={row.cls.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-bold text-slate-900">{row.cls.name}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{row.countP}</td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-red-600 tabular-nums">{row.countK}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{row.countLate}</td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700 tabular-nums">{row.tietA}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{row.tietB}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{row.tietC}</td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-red-600 tabular-nums">{row.tietD}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <h3 className="text-sm font-bold text-slate-900 mb-3">Những lỗi vi phạm thường xuyên</h3>
                  {frequentViolationTypes.length === 0 ? (
                    <p className="text-xs text-slate-500">Chưa có dữ liệu vi phạm trong giai đoạn đã chọn.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 text-sm">
                      {frequentViolationTypes.map((item) => (
                        <div key={item.name} className="py-2 flex items-center justify-between">
                          <span className="text-slate-800">{item.name}</span>
                          <span className="font-mono font-bold text-red-600 tabular-nums">{item.count} lượt</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <h3 className="text-sm font-bold text-slate-900 mb-3">Tình hình học sinh tái phạm (≥2 lượt)</h3>
                  {repeatOffenders.length === 0 ? (
                    <p className="text-xs text-slate-500">Chưa có học sinh tái phạm trong giai đoạn đã chọn.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 text-xs">
                      {repeatOffenders.map((stu, idx) => (
                        <div key={idx} className="py-2 flex items-center justify-between">
                          <div>
                            <span className="font-bold text-slate-900">{stu.name}</span>{' '}
                            <span className="text-slate-500">({stu.className})</span>
                          </div>
                          <span className="font-mono font-bold text-red-600 tabular-nums">
                            {stu.count} lượt ({stu.totalPts}đ)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Tab 2: Cleaning */}
      {tab === 'cleaning' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {effectiveRole === 'public' ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Vui lòng đăng nhập để xem báo cáo kiểm tra vệ sinh chi tiết từng lớp.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-3">Lớp</th>
                    <th className="px-3 py-3 text-right">VS hằng ngày (Đạt/Chưa)</th>
                    <th className="px-3 py-3 text-right">VS cuối tuần (Đạt/Chưa)</th>
                    <th className="px-3 py-3 text-right">Bồn hoa (Đạt/Chưa)</th>
                    <th className="px-3 py-3 text-right">LĐ Tình nguyện (Đạt/Chưa)</th>
                    <th className="px-3 py-3 text-right">Tổng Đảm bảo</th>
                    <th className="px-3 py-3 text-right">Tổng Chưa đảm bảo</th>
                    <th className="px-3 py-3">Nhận xét gần nhất</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cleaningStats.map((row) => (
                    <tr key={row.cls.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-bold">{row.cls.name}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <span className="text-emerald-700">{row.dailyEnsured}</span> /{' '}
                        <span className="text-red-600">{row.dailyFailed}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <span className="text-emerald-700">{row.weekendEnsured}</span> /{' '}
                        <span className="text-red-600">{row.weekendFailed}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <span className="text-emerald-700">{row.flowerEnsured}</span> /{' '}
                        <span className="text-red-600">{row.flowerFailed}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <span className="text-emerald-700">{row.volunteerEnsured}</span> /{' '}
                        <span className="text-red-600">{row.volunteerFailed}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-700 tabular-nums">
                        {row.totalEnsured}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-red-600 tabular-nums">
                        {row.totalFailed}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">{row.latestNote || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Movements */}
      {tab === 'movements' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Tên hoạt động / Phong trào</th>
                  <th className="px-4 py-3">Thời gian</th>
                  <th className="px-4 py-3 text-right">Số lớp tham gia</th>
                  <th className="px-4 py-3 text-right">Tỷ lệ TB (%)</th>
                  <th className="px-4 py-3">Thành tích nổi bật</th>
                  <th className="px-4 py-3 text-right">Tổng điểm thưởng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movementStats.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      Chưa có phong trào nào được triển khai trong giai đoạn này.
                    </td>
                  </tr>
                ) : (
                  movementStats.map(({ act, joined, avgRate, achievements, totalReward }) => (
                    <tr key={act.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-bold text-slate-900">{act.name}</td>
                      <td className="px-4 py-3 font-mono text-xs">
                        {formatDateDDMMYYYY(act.startDate)} – {formatDateDDMMYYYY(act.deadline)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{joined}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{avgRate}%</td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {achievements.length > 0 ? achievements.join('; ') : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700 tabular-nums">
                        +{totalReward}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
