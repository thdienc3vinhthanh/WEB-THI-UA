import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Save } from 'lucide-react';
import { AccessGate } from '../components/AccessGate';
import { DateInputWithDay } from '../components/DateInputWithDay';
import { useApp } from '../contexts/AppContext';
import { upsertDocument } from '../services/firestoreService';
import { LessonRecord } from '../types';
import { findWeekForDate, formatDateDDMMYYYY, getTodayISO_VN, makeSafeId } from '../utils/vietnamese';

interface RowDraft {
  countA: number;
  countB: number;
  countC: number;
  countD: number;
  notes: string;
}

export function LessonBookPage() {
  const {
    effectiveRole,
    assignedClassIds,
    firebaseUser,
    classes,
    weeks,
    lessonRecords,
    showToast,
  } = useApp();

  const isAdmin = effectiveRole === 'admin';
  const [date, setDate] = useState(getTodayISO_VN());
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [saving, setSaving] = useState(false);

  const detectedWeek = useMemo(
    () => findWeekForDate(date, weeks) || weeks[weeks.length - 1],
    [date, weeks]
  );

  const visibleClasses = useMemo(() => {
    return isAdmin ? classes : classes.filter((c) => assignedClassIds.includes(c.id));
  }, [classes, isAdmin, assignedClassIds]);

  // Populate drafts from existing lessonRecords for the chosen date
  useEffect(() => {
    const next: Record<string, RowDraft> = {};
    for (const cls of visibleClasses) {
      const existing = lessonRecords.find(
        (l) => !l.deleted && l.date === date && l.classId === cls.id
      );
      next[cls.id] = {
        countA: existing?.countA ?? 0,
        countB: existing?.countB ?? 0,
        countC: existing?.countC ?? 0,
        countD: existing?.countD ?? 0,
        notes: existing?.notes ?? '',
      };
    }
    setDrafts(next);
  }, [date, visibleClasses, lessonRecords]);

  if (effectiveRole === 'public') {
    return (
      <AccessGate
        title="Sổ đầu bài là dữ liệu nội bộ"
        description="Vui lòng đăng nhập bằng tài khoản Quản trị viên Đoàn trường để nhập Sổ đầu bài hoặc tài khoản Giáo viên chủ nhiệm để xem tình hình lớp mình."
      />
    );
  }

  const updateRow = (classId: string, patch: Partial<RowDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [classId]: {
        ...(prev[classId] || { countA: 0, countB: 0, countC: 0, countD: 0, notes: '' }),
        ...patch,
      },
    }));
  };

  const calcPenalty = (d: RowDraft) => d.countB * -5 + d.countC * -10 + d.countD * -15;

  const handleSaveAll = async () => {
    if (!isAdmin || !firebaseUser || !detectedWeek) return;
    if (detectedWeek.status === 'finalized') {
      showToast(`${detectedWeek.name} đã khóa. Vui lòng mở khóa trước khi chỉnh sửa.`, 'error');
      return;
    }

    setSaving(true);
    try {
      let savedCount = 0;
      for (const cls of visibleClasses) {
        const d = drafts[cls.id];
        if (!d) continue;
        const hasAnyData = d.countA > 0 || d.countB > 0 || d.countC > 0 || d.countD > 0 || d.notes.trim() !== '';
        const existing = lessonRecords.find(
          (l) => !l.deleted && l.date === date && l.classId === cls.id
        );
        if (!hasAnyData && !existing) continue;

        const recId = existing?.id || makeSafeId(`lb_${date}_${cls.id}`);
        const payload: LessonRecord = {
          id: recId,
          date,
          weekId: detectedWeek.id,
          classId: cls.id,
          className: cls.name,
          grade: cls.grade,
          countA: Number(d.countA) || 0,
          countB: Number(d.countB) || 0,
          countC: Number(d.countC) || 0,
          countD: Number(d.countD) || 0,
          totalPenalty: calcPenalty(d),
          notes: d.notes.trim(),
          recordedByUid: firebaseUser.uid,
          deleted: false,
        };
        await upsertDocument('lesson_records', payload, undefined, !existing);
        savedCount += 1;
      }
      showToast(`Đã lưu sổ đầu bài ngày ${formatDateDDMMYYYY(date)} (${savedCount} lớp).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khi lưu sổ đầu bài.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-blue-700 font-semibold text-xs mb-1">
            <BookOpen className="w-4 h-4" />
            <span>Quy định điểm: Tiết A (0đ) · Tiết B (-5đ) · Tiết C (-10đ) · Tiết D (-15đ)</span>
          </div>
          <h2 className="text-lg font-bold text-slate-900">Quản lý Sổ đầu bài toàn trường</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {detectedWeek ? `Tuần áp dụng: ${detectedWeek.name}` : 'Chưa xác định tuần thi đua'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <DateInputWithDay
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          {isAdmin && (
            <button
              type="button"
              onClick={handleSaveAll}
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-bold rounded-lg"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Đang lưu...' : 'Lưu bảng sổ đầu bài'}
            </button>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-auto max-h-[calc(100vh-235px)] min-h-[380px]">
          <table className="w-full text-sm text-left">
            <thead className="sticky top-0 z-20 bg-slate-50 shadow-[inset_0_-1px_0_0_#e2e8f0] text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-3 py-3 w-12 text-center bg-slate-50">STT</th>
                <th className="px-3 py-3 bg-slate-50">Lớp</th>
                <th className="px-3 py-3 text-center bg-slate-50">Số tiết A (0đ)</th>
                <th className="px-3 py-3 text-center bg-slate-50">Số tiết B (-5đ)</th>
                <th className="px-3 py-3 text-center bg-slate-50">Số tiết C (-10đ)</th>
                <th className="px-3 py-3 text-center bg-slate-50">Số tiết D (-15đ)</th>
                <th className="px-3 py-3 text-right bg-slate-50">Điểm trừ</th>
                <th className="px-3 py-3 bg-slate-50">Ghi chú</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleClasses.map((cls, idx) => {
                const d = drafts[cls.id] || { countA: 0, countB: 0, countC: 0, countD: 0, notes: '' };
                const penalty = calcPenalty(d);
                return (
                  <tr key={cls.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 text-center text-slate-500 tabular-nums">{idx + 1}</td>
                    <td className="px-3 py-2 font-bold text-slate-900">{cls.name}</td>
                    {(['countA', 'countB', 'countC', 'countD'] as const).map((field) => (
                      <td key={field} className="px-2 py-2 text-center">
                        <input
                          type="number"
                          min={0}
                          max={20}
                          disabled={!isAdmin}
                          value={d[field]}
                          onChange={(e) =>
                            updateRow(cls.id, { [field]: Math.max(0, Number(e.target.value)) })
                          }
                          className="w-16 px-2 py-1.5 text-center text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-100 tabular-nums"
                        />
                      </td>
                    ))}
                    <td
                      className={`px-3 py-2 text-right font-mono font-bold tabular-nums ${
                        penalty < 0 ? 'text-red-600' : 'text-emerald-700'
                      }`}
                    >
                      {penalty}
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        disabled={!isAdmin}
                        value={d.notes}
                        onChange={(e) => updateRow(cls.id, { notes: e.target.value })}
                        placeholder="Ghi chú tiết..."
                        className="w-full min-w-[160px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-md disabled:bg-slate-100"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
