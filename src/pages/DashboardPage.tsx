import React, { useMemo } from 'react';
import {
  AlertCircle,
  Award,
  Bell,
  Calendar,
  CheckCircle2,
  ClipboardList,
  School,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '../contexts/AppContext';
import { computeClassWeeklyResult, rankWeeklyResultsByGrade } from '../services/scoring';
import { GradeLevel } from '../types';
import { formatDateDDMMYYYY, getTodayISO_VN } from '../utils/vietnamese';

const CHART_COLORS = ['#1d4ed8', '#0284c7', '#16a34a', '#d97706', '#dc2626', '#4f46e5'];

export function DashboardPage({ onQuickNavigate }: { onQuickNavigate: (nav: 'violations' | 'weekly_summary') => void }) {
  const {
    effectiveRole,
    settings,
    classes,
    students,
    weeks,
    weeklyThemes,
    violations,
    lessonRecords,
    cleaningRecords,
    participations,
    bonusRecords,
    weeklyResults,
  } = useApp();

  const todayISO = getTodayISO_VN();
  const activeWeek = useMemo(() => {
    return (
      weeks.find((w) => w.id === settings.activeWeekId) ||
      weeks.find((w) => w.status === 'in_progress') ||
      weeks[weeks.length - 1]
    );
  }, [weeks, settings.activeWeekId]);

  const activeTheme = useMemo(
    () => weeklyThemes.find((t) => t.id === activeWeek?.themeId),
    [weeklyThemes, activeWeek]
  );

  const activeClasses = useMemo(() => classes.filter((c) => c.active), [classes]);
  const totalStudentsCount = useMemo(() => {
    if (effectiveRole !== 'public' && students.length > 0 && effectiveRole === 'admin') {
      return students.filter((s) => !s.deleted && s.status === 'active').length;
    }
    return activeClasses.reduce((acc, c) => acc + (c.studentCount || 0), 0);
  }, [effectiveRole, students, activeClasses]);

  // Compute current week results (for admin live, for public/gvcn from published weeklyResults)
  const currentWeekRanked = useMemo(() => {
    if (!activeWeek) return [];
    if (effectiveRole === 'admin') {
      const raw = activeClasses.map((cls) => {
        const existing = weeklyResults.find(
          (r) => r.weekId === activeWeek.id && r.classId === cls.id
        );
        return computeClassWeeklyResult({
          cls,
          week: activeWeek,
          violations,
          lessonRecords,
          cleaningRecords,
          participations,
          bonusRecords,
          theme: activeTheme,
          existingFrozenResult: existing,
        });
      });
      const grouped = rankWeeklyResultsByGrade(raw, activeWeek);
      return [...grouped['10'], ...grouped['11'], ...grouped['12']];
    }

    // For public or GVCN: show published results for the latest published week or activeWeek if published
    const pubForActive = weeklyResults.filter((r) => r.weekId === activeWeek.id && r.published);
    if (pubForActive.length > 0) return pubForActive;

    const latestPubWeek = [...weeks]
      .sort((a, b) => b.weekNumber - a.weekNumber)
      .find((w) => w.published);
    if (!latestPubWeek) return [];
    return weeklyResults.filter((r) => r.weekId === latestPubWeek.id && r.published);
  }, [
    activeWeek,
    effectiveRole,
    activeClasses,
    weeklyResults,
    violations,
    lessonRecords,
    cleaningRecords,
    participations,
    bonusRecords,
    activeTheme,
    weeks,
  ]);

  const classesBelowThreshold = useMemo(() => {
    const threshold = activeWeek?.laborPenaltyThreshold ?? settings.warningThreshold ?? 150;
    return currentWeekRanked
      .filter((r) => r.totalScore < threshold)
      .sort((a, b) => a.totalScore - b.totalScore);
  }, [currentWeekRanked, activeWeek, settings.warningThreshold]);

  const topClasses = useMemo(() => {
    return [...currentWeekRanked]
      .sort((a, b) => b.totalScore - a.totalScore)
      .slice(0, 6);
  }, [currentWeekRanked]);

  // Private violation metrics (only when Admin or GVCN is logged in)
  const activeViolations = useMemo(() => violations.filter((v) => !v.deleted), [violations]);
  const todayViolationsCount = useMemo(
    () => activeViolations.filter((v) => v.date === todayISO).reduce((a, b) => a + b.count, 0),
    [activeViolations, todayISO]
  );
  const weekViolations = useMemo(
    () => (activeWeek ? activeViolations.filter((v) => v.weekId === activeWeek.id) : []),
    [activeViolations, activeWeek]
  );
  const weekViolationsCount = useMemo(
    () => weekViolations.reduce((a, b) => a + b.count, 0),
    [weekViolations]
  );
  const excusedCount = useMemo(
    () =>
      weekViolations
        .filter((v) => v.violationTypeId === 'vt_vang_p' || v.violationTypeName.includes('(P)'))
        .reduce((a, b) => a + b.count, 0),
    [weekViolations]
  );
  const unexcusedCount = useMemo(
    () =>
      weekViolations
        .filter((v) => v.violationTypeId === 'vt_vang_k' || v.violationTypeName.includes('(K)'))
        .reduce((a, b) => a + b.count, 0),
    [weekViolations]
  );
  const lateCount = useMemo(
    () =>
      weekViolations
        .filter((v) => v.violationTypeId === 'vt_di_tre' || v.violationTypeName.toLowerCase().includes('trễ'))
        .reduce((a, b) => a + b.count, 0),
    [weekViolations]
  );

  // Charts Data
  const violationsByGradeData = useMemo(() => {
    const grades: GradeLevel[] = ['10', '11', '12'];
    return grades.map((g) => ({
      name: `Khối ${g}`,
      count: weekViolations.filter((v) => v.grade === g).reduce((a, b) => a + b.count, 0),
    }));
  }, [weekViolations]);

  const violationsByClassData = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of weekViolations) {
      map.set(v.className, (map.get(v.className) || 0) + v.count);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);
  }, [weekViolations]);

  const violationsByTypeData = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of weekViolations) {
      map.set(v.violationTypeName, (map.get(v.violationTypeName) || 0) + v.count);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [weekViolations]);

  const dailyTrendData = useMemo(() => {
    const days = activeWeek?.activeDays || [];
    return days.map((d) => ({
      date: formatDateDDMMYYYY(d).slice(0, 5),
      count: weekViolations.filter((v) => v.date === d).reduce((a, b) => a + b.count, 0),
    }));
  }, [activeWeek, weekViolations]);

  const weeklyAvgTrendData = useMemo(() => {
    const sortedWeeks = [...weeks].sort((a, b) => a.weekNumber - b.weekNumber);
    return sortedWeeks
      .map((w) => {
        const res = weeklyResults.filter(
          (r) => r.weekId === w.id && (effectiveRole === 'admin' || r.published)
        );
        if (res.length === 0) return null;
        const avg = Number(
          (res.reduce((acc, r) => acc + r.totalScore, 0) / res.length).toFixed(1)
        );
        return { name: `T${w.weekNumber}`, avg };
      })
      .filter((x): x is { name: string; avg: number } => Boolean(x));
  }, [weeks, weeklyResults, effectiveRole]);

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 mb-1">
            <Calendar className="w-4 h-4" />
            <span>
              {activeWeek
                ? `${activeWeek.name} (${formatDateDDMMYYYY(activeWeek.startDate)} – ${formatDateDDMMYYYY(activeWeek.endDate)})`
                : 'Chưa thiết lập tuần thi đua'}
            </span>
          </div>
          <h2 className="text-xl font-bold text-slate-900">
            Tổng quan Nề nếp và Thi đua — {settings.schoolName}
          </h2>
          {activeWeek?.themeName && (
            <p className="text-sm text-slate-600 mt-1">
              Chủ điểm tuần: <span className="font-semibold text-slate-800">{activeWeek.themeName}</span>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {effectiveRole === 'admin' && (
            <button
              type="button"
              onClick={() => onQuickNavigate('violations')}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg transition-colors"
            >
              <ClipboardList className="w-4 h-4" />
              Ghi nhận vi phạm nhanh
            </button>
          )}
          <button
            type="button"
            onClick={() => onQuickNavigate('weekly_summary')}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg transition-colors"
          >
            <Award className="w-4 h-4 text-blue-700" />
            Xem bảng tổng kết tuần
          </button>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Tổng số lớp</span>
            <School className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">{activeClasses.length}</div>
          <div className="text-xs text-slate-500 mt-1">Khối 10 · 11 · 12</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Tổng số học sinh</span>
            <Users className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">{totalStudentsCount}</div>
          <div className="text-xs text-slate-500 mt-1">Đang theo học</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Tuần đang thực hiện</span>
            <Calendar className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold text-blue-700 tabular-nums">
            {activeWeek ? activeWeek.name : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {activeWeek?.status === 'finalized' ? 'Đã tổng kết' : 'Đang theo dõi'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Lớp dưới 150 điểm</span>
            <AlertCircle className="w-4 h-4 text-red-600" />
          </div>
          <div
            className={`text-2xl font-bold tabular-nums ${
              classesBelowThreshold.length > 0 ? 'text-red-600' : 'text-emerald-700'
            }`}
          >
            {classesBelowThreshold.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {classesBelowThreshold.length > 0 ? 'Cảnh báo lao động phạt' : 'Không có lớp dưới mốc'}
          </div>
        </div>

        {effectiveRole !== 'public' ? (
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
              <span>Vi phạm trong ngày</span>
              <ClipboardList className="w-4 h-4 text-amber-600" />
            </div>
            <div className="text-2xl font-bold text-slate-900 tabular-nums">{todayViolationsCount}</div>
            <div className="text-xs text-slate-500 mt-1">Tuần này: {weekViolationsCount} lượt</div>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
              <span>Kết quả công bố</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="text-2xl font-bold text-emerald-700 tabular-nums">
              {currentWeekRanked.length}
            </div>
            <div className="text-xs text-slate-500 mt-1">Lớp đã có bảng điểm</div>
          </div>
        )}
      </div>

      {/* Extended Violation KPIs for Authenticated Users (Admin / GVCN) */}
      {effectiveRole !== 'public' && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Tổng lượt vi phạm tuần</div>
            <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">{weekViolationsCount}</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Vắng có phép (P)</div>
            <div className="text-xl font-bold text-blue-700 tabular-nums mt-1">{excusedCount}</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Vắng không phép (K)</div>
            <div className="text-xl font-bold text-red-600 tabular-nums mt-1">{unexcusedCount}</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Đi học trễ</div>
            <div className="text-xl font-bold text-amber-600 tabular-nums mt-1">{lateCount}</div>
          </div>
        </div>
      )}

      {/* Top & Low Classes + Public Announcements */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Top Classes */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <TrendingUp className="w-5 h-5 text-emerald-600" />
            <h3 className="text-sm font-bold text-slate-900">Lớp dẫn đầu thi đua</h3>
          </div>
          {topClasses.length === 0 ? (
            <p className="text-sm text-slate-500">Chưa có bảng điểm tuần được công bố.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {topClasses.map((r) => (
                <div key={r.id} className="py-2.5 flex items-center justify-between text-sm">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-xs font-bold text-emerald-700 w-6">#{r.rank}</span>
                    <span className="font-semibold text-slate-900">{r.className}</span>
                    <span className="text-xs text-slate-400">Khối {r.grade}</span>
                  </div>
                  <span className="font-mono font-bold text-emerald-700 tabular-nums">
                    {r.totalScore} đ
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Classes Below 150 / Low Score */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <TrendingDown className="w-5 h-5 text-red-600" />
            <h3 className="text-sm font-bold text-slate-900">Lớp điểm thấp / Cảnh báo (&lt;150đ)</h3>
          </div>
          {currentWeekRanked.length === 0 ? (
            <p className="text-sm text-slate-500">Chưa có dữ liệu điểm tuần.</p>
          ) : classesBelowThreshold.length === 0 ? (
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800">
              Tất cả các lớp đều đạt từ {activeWeek?.laborPenaltyThreshold ?? 150} điểm trở lên.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {classesBelowThreshold.map((r) => (
                <div key={r.id} className="py-2.5 flex items-center justify-between text-sm">
                  <div className="flex items-center gap-2.5">
                    <span className="font-semibold text-red-700">{r.className}</span>
                    <span className="text-xs text-slate-500">Khối {r.grade}</span>
                  </div>
                  <span className="font-mono font-bold text-red-600 tabular-nums">
                    {r.totalScore} đ
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Public Announcements */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <Bell className="w-5 h-5 text-blue-700" />
            <h3 className="text-sm font-bold text-slate-900">Thông báo công khai</h3>
          </div>
          {!settings.announcements || settings.announcements.length === 0 ? (
            <p className="text-sm text-slate-500">Hiện chưa có thông báo mới.</p>
          ) : (
            <div className="space-y-3">
              {settings.announcements.slice(0, 4).map((ann) => (
                <div key={ann.id} className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-xs text-slate-500 mb-1">{formatDateDDMMYYYY(ann.date)}</div>
                  <div className="text-sm font-semibold text-slate-900">{ann.title}</div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">{ann.content}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Charts Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Weekly Average Score Trend (Visible to all) */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-4">
            Điểm thi đua trung bình qua các tuần
          </h3>
          {weeklyAvgTrendData.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-sm text-slate-500">
              Chưa có dữ liệu tổng kết qua nhiều tuần để vẽ biểu đồ.
            </div>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={weeklyAvgTrendData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Line type="monotone" dataKey="avg" name="Điểm TB" stroke="#1d4ed8" strokeWidth={2.5} dot={{ r: 4 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Private Violation Charts (Only Admin & GVCN) */}
        {effectiveRole !== 'public' ? (
          <>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-4">Vi phạm theo từng khối (Tuần hiện tại)</h3>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={violationsByGradeData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="count" name="Số lượt" radius={[6, 6, 0, 0]}>
                      {violationsByGradeData.map((_, i) => (
                        <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-4">Vi phạm theo từng lớp (Nhiều nhất)</h3>
              {violationsByClassData.length === 0 ? (
                <div className="h-60 flex items-center justify-center text-sm text-slate-500">
                  Chưa có vi phạm được ghi nhận trong tuần này.
                </div>
              ) : (
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={violationsByClassData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
                      <Tooltip />
                      <Bar dataKey="count" name="Số lượt" fill="#0284c7" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-4">Xu hướng vi phạm theo ngày</h3>
              {dailyTrendData.length === 0 ? (
                <div className="h-60 flex items-center justify-center text-sm text-slate-500">
                  Chưa có dữ liệu ngày trong tuần.
                </div>
              ) : (
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={dailyTrendData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                      <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
                      <Tooltip />
                      <Line type="monotone" dataKey="count" name="Lượt vi phạm" stroke="#dc2626" strokeWidth={2.5} dot={{ r: 4 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 lg:col-span-2">
              <h3 className="text-sm font-bold text-slate-900 mb-4">Thống kê theo loại lỗi vi phạm</h3>
              {violationsByTypeData.length === 0 ? (
                <div className="h-52 flex items-center justify-center text-sm text-slate-500">
                  Chưa có dữ liệu lỗi vi phạm trong tuần này.
                </div>
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={violationsByTypeData} layout="vertical" margin={{ left: 30 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12 }} />
                      <YAxis dataKey="name" type="category" width={170} tick={{ fontSize: 12 }} />
                      <Tooltip />
                      <Bar dataKey="count" name="Số lượt" fill="#1d4ed8" radius={[0, 6, 6, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-center">
            <h3 className="text-sm font-bold text-slate-900 mb-2">Bảo mật thông tin học sinh</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Chế độ Bình thường chỉ hiển thị kết quả thi đua tổng hợp cấp lớp đã được Đoàn trường công bố. Các biểu đồ chi tiết vi phạm và họ tên học sinh chỉ hiển thị cho Ban quản trị Đoàn trường và Giáo viên chủ nhiệm theo đúng lớp phụ trách.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
