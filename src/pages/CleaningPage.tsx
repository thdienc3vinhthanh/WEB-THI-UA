import React, { useEffect, useMemo, useState } from 'react';
import { Save, Sparkles } from 'lucide-react';
import { AccessGate } from '../components/AccessGate';
import { DateInputWithDay } from '../components/DateInputWithDay';
import { useApp } from '../contexts/AppContext';
import { upsertDocument } from '../services/firestoreService';
import { CleaningCategory, CleaningRecord, CleaningStatus } from '../types';
import {
  addDaysISO,
  buildCompetitionWeekDays,
  findWeekForDate,
  formatDateDDMMYYYY,
  getDayOfWeekNumber,
  getFullDayLabelVN,
  getTodayISO_VN,
  makeSafeId,
} from '../utils/vietnamese';

const INSPECTOR_OPTIONS = ['Đỗ Công Hoàn', 'Trương Hữu Điền', 'Trần Quốc Việt'] as const;

const CATEGORIES: Array<{ id: CleaningCategory; label: string }> = [
  { id: 'classroom', label: '1. Vệ sinh lớp học hằng ngày' },
  { id: 'weekend_cleaning', label: '2. Vệ sinh cuối tuần' },
  { id: 'flowerbed', label: '3. Làm cỏ và chăm sóc bồn hoa' },
  { id: 'volunteer_labor', label: '4. Lao động Tình nguyện' },
];

interface CleaningDraft {
  status: CleaningStatus;
  points: number;
  notes: string;
  evidenceNote: string;
}

export function CleaningPage() {
  const {
    effectiveRole,
    assignedClassIds,
    firebaseUser,
    userAccount,
    classes,
    weeks,
    cleaningRecords,
    settings,
    ensureHistoricalLoaded,
    showToast,
  } = useApp();

  const isAdmin = effectiveRole === 'admin';
  const [date, setDate] = useState(getTodayISO_VN());
  const [category, setCategory] = useState<CleaningCategory>('classroom');
  const [inspectorName, setInspectorName] = useState<string>(
    () => INSPECTOR_OPTIONS.find((name) => name === userAccount?.displayName) || INSPECTOR_OPTIONS[0]
  );
  const [drafts, setDrafts] = useState<Record<string, CleaningDraft>>({});
  const [saving, setSaving] = useState(false);

  const [selectedWeekId, setSelectedWeekId] = useState<string>('');

  const sortedWeeks = useMemo(
    () => [...weeks].sort((a, b) => a.weekNumber - b.weekNumber),
    [weeks]
  );

  const detectedWeek = useMemo(() => {
    if (selectedWeekId) {
      const explicit = weeks.find((w) => w.id === selectedWeekId);
      if (explicit) return explicit;
    }
    return findWeekForDate(date, weeks) || sortedWeeks[sortedWeeks.length - 1];
  }, [selectedWeekId, date, weeks, sortedWeeks]);

  useEffect(() => {
    const activeId = settings.activeWeekId || 'week_15';
    if (detectedWeek && detectedWeek.id !== activeId) {
      void ensureHistoricalLoaded();
    }
  }, [detectedWeek, settings.activeWeekId, ensureHistoricalLoaded]);

  const handleSelectWeek = (weekId: string) => {
    setSelectedWeekId(weekId);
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

  const hasCleaningResultOnDate = (isoDate?: string) => {
    if (!isoDate) return false;
    return cleaningRecords.some(
      (r) =>
        !r.deleted &&
        r.date === isoDate &&
        r.category === category &&
        r.status !== 'not_checked'
    );
  };

  const ensuredDefaultPts = useMemo(() => {
    if (category === 'flowerbed') return detectedWeek?.flowerbedPointsEnsured ?? 10;
    if (category === 'weekend_cleaning') return detectedWeek?.cleaningPointsEnsured ?? 10;
    if (category === 'volunteer_labor') return 10;
    if (category === 'classroom') return 0;
    return 0;
  }, [category, detectedWeek]);

  const notEnsuredDefaultPts = useMemo(() => {
    if (category === 'flowerbed') return detectedWeek?.flowerbedPointsNotEnsured ?? -10;
    if (category === 'weekend_cleaning') return detectedWeek?.cleaningPointsNotEnsured ?? -10;
    if (category === 'volunteer_labor') return 0;
    return -5;
  }, [category, detectedWeek]);

  const visibleClasses = useMemo(
    () => (isAdmin ? classes : classes.filter((c) => assignedClassIds.includes(c.id))),
    [classes, isAdmin, assignedClassIds]
  );

  useEffect(() => {
    const next: Record<string, CleaningDraft> = {};
    let savedInspector: string | undefined;
    for (const cls of visibleClasses) {
      const existing = cleaningRecords.find(
        (r) => !r.deleted && r.date === date && r.category === category && r.classId === cls.id
      );
      if (!savedInspector && existing?.inspectorName) {
        const matched = INSPECTOR_OPTIONS.find((opt) => opt === existing.inspectorName);
        if (matched) savedInspector = matched;
      }
      next[cls.id] = {
        status: existing?.status ?? 'not_checked',
        points: existing?.points ?? 0,
        notes: existing?.notes ?? '',
        evidenceNote: existing?.evidenceNote ?? '',
      };
    }
    setDrafts(next);
    if (savedInspector) {
      setInspectorName(savedInspector);
    }
  }, [date, category, visibleClasses, cleaningRecords]);

  if (effectiveRole === 'public') {
    return (
      <AccessGate
        title="Kiểm tra Vệ sinh - LĐ tình nguyện là dữ liệu nội bộ"
        description="Vui lòng đăng nhập bằng tài khoản Quản trị viên Đoàn trường hoặc Giáo viên chủ nhiệm."
      />
    );
  }

  const setStatusForRow = (classId: string, status: CleaningStatus) => {
    const defaultPts =
      status === 'ensured' ? ensuredDefaultPts : status === 'not_ensured' ? notEnsuredDefaultPts : 0;
    setDrafts((prev) => ({
      ...prev,
      [classId]: {
        ...(prev[classId] || { status: 'not_checked', points: 0, notes: '', evidenceNote: '' }),
        status,
        points: defaultPts,
      },
    }));
  };

  const applyAllCheckedStatus = (status: CleaningStatus) => {
    const defaultPts =
      status === 'ensured' ? ensuredDefaultPts : status === 'not_ensured' ? notEnsuredDefaultPts : 0;
    setDrafts((prev) => {
      const next: Record<string, CleaningDraft> = {};
      for (const cls of visibleClasses) {
        next[cls.id] = {
          ...(prev[cls.id] || { notes: '', evidenceNote: '' }),
          status,
          points: defaultPts,
        };
      }
      return next;
    });
  };

  const handleSaveBatch = async () => {
    if (!isAdmin || !firebaseUser || !detectedWeek) return;
    if (detectedWeek.status === 'finalized') {
      showToast(`${detectedWeek.name} đã khóa. Vui lòng mở khóa tuần trước khi lưu.`, 'error');
      return;
    }

    setSaving(true);
    try {
      let countSaved = 0;
      for (const cls of visibleClasses) {
        const d = drafts[cls.id];
        if (!d) continue;
        const existing = cleaningRecords.find(
          (r) => !r.deleted && r.date === date && r.category === category && r.classId === cls.id
        );
        if (d.status === 'not_checked' && !existing && !d.notes.trim()) continue;

        const recId = existing?.id || makeSafeId(`cln_${date}_${category}_${cls.id}`);
        const payload: CleaningRecord = {
          id: recId,
          date,
          weekId: detectedWeek.id,
          classId: cls.id,
          className: cls.name,
          grade: cls.grade,
          category,
          status: d.status,
          points: d.status === 'not_checked' ? 0 : Number(d.points) || 0,
          notes: d.notes.trim().slice(0, 400),
          evidenceNote: d.evidenceNote.trim().slice(0, 300),
          inspectorName: (inspectorName.trim() || 'Đoàn trường').slice(0, 120),
          recordedByUid: firebaseUser.uid,
          deleted: false,
        };
        await upsertDocument('cleaning_records', payload, undefined, !existing);
        countSaved += 1;
      }
      showToast(`Đã lưu kết quả kiểm tra vệ sinh ngày ${formatDateDDMMYYYY(date)} (${countSaved} lớp).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khi lưu kết quả vệ sinh.', 'error');
    } finally {
      setSaving(false);
    }
  };

  // Summary stats for the 31 classes in the selected week
  const weekSummaryByClass = useMemo(() => {
    return visibleClasses.map((cls) => {
      const clsRecs = cleaningRecords.filter(
        (r) => !r.deleted && r.weekId === detectedWeek?.id && r.classId === cls.id
      );
      const ensured = clsRecs.filter((r) => r.status === 'ensured').length;
      const notEnsured = clsRecs.filter((r) => r.status === 'not_ensured').length;
      const totalPts = clsRecs.reduce((a, r) => a + (r.status === 'not_checked' ? 0 : r.points), 0);
      return { cls, ensured, notEnsured, totalPts };
    });
  }, [visibleClasses, cleaningRecords, detectedWeek?.id]);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 mb-1">
              <Sparkles className="w-4 h-4" />
              <span>Không tự động xem "Chưa kiểm tra" là "Đảm bảo"</span>
            </div>
            <h2 className="text-lg font-bold text-slate-900">Quản lý Vệ sinh - LĐ tình nguyện</h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {detectedWeek ? `${detectedWeek.name} · ` : ''}Mức điểm hiện tại: Đảm bảo ({ensuredDefaultPts > 0 ? `+${ensuredDefaultPts}` : ensuredDefaultPts}đ) / {category === 'volunteer_labor' ? 'Không đảm bảo' : 'Chưa đảm bảo'} ({notEnsuredDefaultPts}đ)
            </p>
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={handleSaveBatch}
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-bold rounded-lg shrink-0"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Đang lưu...' : 'Lưu kiểm tra hàng loạt'}
            </button>
          )}
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <label
                htmlFor="cleaning-week-select"
                className="text-xs font-bold text-slate-800 whitespace-nowrap"
              >
                Ngày kiểm tra
              </label>
              {sortedWeeks.length > 0 && (
                <select
                  id="cleaning-week-select"
                  value={detectedWeek?.id || ''}
                  onChange={(e) => handleSelectWeek(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-bold text-blue-800 bg-white border border-blue-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {sortedWeeks.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({formatDateDDMMYYYY(w.startDate)} – {formatDateDDMMYYYY(w.endDate)})
                      {w.status === 'finalized' ? ' · Đã khóa' : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <DateInputWithDay
              value={date}
              dayLabelClassName={`shrink-0 whitespace-nowrap text-xs font-bold ${
                hasCleaningResultOnDate(date) ? 'text-red-600' : 'text-slate-700'
              }`}
              onChange={(e) => {
                const nextDate = e.target.value;
                setDate(nextDate);
                const matched = findWeekForDate(nextDate, weeks);
                if (matched) setSelectedWeekId(matched.id);
              }}
              className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
            />
          </div>

          {weekQuickDays.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {weekQuickDays.map((d) => {
                const isSelected = date === d.iso;
                const hasResultOnDay = hasCleaningResultOnDate(d.iso);
                return (
                  <button
                    key={d.iso}
                    type="button"
                    onClick={() => setDate(d.iso)}
                    title={
                      hasResultOnDay
                        ? `Đã có kết quả kiểm tra ngày ${d.formattedDate}`
                        : `Chưa có kết quả kiểm tra ngày ${d.formattedDate}`
                    }
                    className={`px-2.5 py-2 rounded-lg border text-center transition-colors tabular-nums ${
                      isSelected
                        ? hasResultOnDay
                          ? 'bg-blue-100 text-red-600 border-2 border-blue-700 shadow-xs'
                          : 'bg-blue-700 text-white border-2 border-blue-700 shadow-xs'
                        : hasResultOnDay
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
                          isSelected && !hasResultOnDay ? 'text-blue-100' : 'text-amber-600'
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

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nội dung kiểm tra</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as CleaningCategory)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-semibold"
            >
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Người kiểm tra</label>
            <select
              disabled={!isAdmin}
              value={inspectorName}
              onChange={(e) => setInspectorName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
            >
              {INSPECTOR_OPTIONS.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <span className="text-slate-600 font-medium">Chọn nhanh tất cả lớp:</span>
            <button
              type="button"
              onClick={() => applyAllCheckedStatus('ensured')}
              className="px-3 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold rounded-lg hover:bg-emerald-100"
            >
              Tất cả Đảm bảo
            </button>
            <button
              type="button"
              onClick={() => applyAllCheckedStatus('not_checked')}
              className="px-3 py-1.5 bg-slate-100 border border-slate-300 text-slate-700 font-semibold rounded-lg hover:bg-slate-200"
            >
              Đặt lại Chưa kiểm tra
            </button>
          </div>
        )}
      </div>

      {/* Batch Entry Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-3 py-3 w-12 text-center">STT</th>
                <th className="px-3 py-3">Lớp</th>
                <th className="px-3 py-3">Kết quả kiểm tra</th>
                <th className="px-3 py-3 text-right">Điểm cộng/trừ</th>
                <th className="px-3 py-3">Nhận xét</th>
                <th className="px-3 py-3">Minh chứng (link / ghi chú ảnh)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleClasses.map((cls, idx) => {
                const d = drafts[cls.id] || {
                  status: 'not_checked',
                  points: 0,
                  notes: '',
                  evidenceNote: '',
                };
                return (
                  <tr key={cls.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 text-center text-slate-500 tabular-nums">{idx + 1}</td>
                    <td className="px-3 py-2.5 font-bold text-slate-900">{cls.name}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            { val: 'ensured', label: 'Đảm bảo', activeCls: 'bg-emerald-600 text-white border-emerald-600' },
                            {
                              val: 'not_ensured',
                              label: category === 'volunteer_labor' ? 'Không đảm bảo' : 'Chưa đảm bảo',
                              activeCls: 'bg-red-600 text-white border-red-600',
                            },
                            { val: 'not_checked', label: 'Chưa kiểm tra', activeCls: 'bg-slate-700 text-white border-slate-700' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.val}
                            type="button"
                            disabled={!isAdmin}
                            onClick={() => setStatusForRow(cls.id, opt.val)}
                            className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors ${
                              d.status === opt.val
                                ? opt.activeCls
                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <input
                        type="number"
                        disabled={!isAdmin || d.status === 'not_checked'}
                        value={d.status === 'not_checked' ? 0 : d.points}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [cls.id]: { ...d, points: Number(e.target.value) },
                          }))
                        }
                        className="w-20 px-2 py-1 text-right font-mono text-sm border border-slate-300 rounded-md disabled:bg-slate-100 tabular-nums"
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        type="text"
                        disabled={!isAdmin}
                        value={d.notes}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [cls.id]: { ...d, notes: e.target.value },
                          }))
                        }
                        placeholder="Nhận xét..."
                        className="w-full min-w-[150px] px-2.5 py-1 text-xs border border-slate-300 rounded-md disabled:bg-slate-100"
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        type="text"
                        disabled={!isAdmin}
                        value={d.evidenceNote}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [cls.id]: { ...d, evidenceNote: e.target.value },
                          }))
                        }
                        placeholder="URL ảnh / mô tả minh chứng..."
                        className="w-full min-w-[150px] px-2.5 py-1 text-xs border border-slate-300 rounded-md disabled:bg-slate-100"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Summary Table across 31 classes */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-slate-900">
          Bảng tổng hợp vệ sinh tuần ({detectedWeek?.name || ''})
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2.5">
          {weekSummaryByClass.map(({ cls, ensured, notEnsured, totalPts }) => (
            <div key={cls.id} className="p-2.5 border border-slate-200 rounded-lg text-xs">
              <div className="flex items-center justify-between font-bold text-slate-900 mb-1">
                <span>{cls.name}</span>
                <span className={totalPts < 0 ? 'text-red-600 font-mono' : 'text-emerald-700 font-mono'}>
                  {totalPts > 0 ? `+${totalPts}` : totalPts}
                </span>
              </div>
              <div className="text-[11px] text-slate-500">
                Đạt: {ensured} · Chưa đạt: {notEnsured}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
