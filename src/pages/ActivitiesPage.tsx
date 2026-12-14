import React, { useMemo, useState } from 'react';
import { Award, CheckCircle2, Flag, Plus, Trash2, Users, X } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useApp } from '../contexts/AppContext';
import { softDeleteDocument, upsertDocument } from '../services/firestoreService';
import { Activity, ActivityParticipation, BonusRecord, OrganizerType } from '../types';
import { formatDateDDMMYYYY, getTodayISO_VN, makeSafeId } from '../utils/vietnamese';

const ORGANIZER_LABELS: Record<OrganizerType, string> = {
  school: 'Nhà trường tổ chức',
  youth_union: 'Đoàn trường tổ chức',
  commune_union: 'Đoàn xã phát động',
  coordinated: 'Phối hợp tổ chức',
};

export function ActivitiesPage() {
  const {
    effectiveRole,
    assignedClassIds,
    firebaseUser,
    classes,
    weeks,
    settings,
    activities,
    participations,
    bonusRecords,
    showToast,
  } = useApp();

  const isAdmin = effectiveRole === 'admin';
  const [activeTab, setActiveTab] = useState<'movements' | 'volunteer'>('movements');

  // Create Activity modal
  const [createOpen, setCreateOpen] = useState(false);
  const [actName, setActName] = useState('');
  const [actOrganizer, setActOrganizer] = useState<OrganizerType>('youth_union');
  const [actStartDate, setActStartDate] = useState(getTodayISO_VN());
  const [actDeadline, setActDeadline] = useState(getTodayISO_VN());
  const [actWeekId, setActWeekId] = useState(settings.activeWeekId || weeks[0]?.id || 'week_15');
  const [actMinRate, setActMinRate] = useState(80);
  const [actRewardPts, setActRewardPts] = useState(50);
  const [actNotes, setActNotes] = useState('');

  // Participation editor state
  const [selectedActivityId, setSelectedActivityId] = useState<string>('');
  const [deleteTarget, setDeleteTarget] = useState<Activity | null>(null);

  // Volunteer / Other bonus record form
  const [volWeekId, setVolWeekId] = useState(settings.activeWeekId || weeks[0]?.id || 'week_15');
  const [volClassId, setVolClassId] = useState(classes[0]?.id || 'class_10A1');
  const [volCategory, setVolCategory] = useState<'volunteer' | 'theme' | 'other'>('volunteer');
  const [volPoints, setVolPoints] = useState(20);
  const [volReason, setVolReason] = useState('');

  const activeActivities = useMemo(
    () => activities.filter((a) => !a.deleted).sort((a, b) => b.startDate.localeCompare(a.startDate)),
    [activities]
  );

  const selectedActivity =
    activeActivities.find((a) => a.id === selectedActivityId) || activeActivities[0];

  const handleCreateActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !actName.trim()) return;
    const newAct: Activity = {
      id: makeSafeId(`act_${Date.now()}`),
      name: actName.trim(),
      organizer: actOrganizer,
      organizerLabel: ORGANIZER_LABELS[actOrganizer],
      startDate: actStartDate,
      deadline: actDeadline,
      weekId: actWeekId,
      minParticipationRate: Number(actMinRate) || 0,
      rewardPoints: Number(actRewardPts) || 0,
      notes: actNotes.trim(),
      deleted: false,
    };
    try {
      await upsertDocument('activities', newAct, `Tạo phong trào: ${newAct.name}`, true);
      showToast(`Đã tạo phong trào "${newAct.name}".`);
      setActName('');
      setActNotes('');
      setCreateOpen(false);
      setSelectedActivityId(newAct.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi tạo phong trào.', 'error');
    }
  };

  const handleSaveParticipation = async (
    clsId: string,
    studentCount: number,
    achievement: string,
    customPts?: number
  ) => {
    if (!isAdmin || !selectedActivity) return;
    const cls = classes.find((c) => c.id === clsId);
    if (!cls) return;

    const classSize = cls.studentCount || 40;
    const rate = classSize > 0 ? Math.min(100, Number(((studentCount / classSize) * 100).toFixed(1))) : 0;
    const autoBonus = rate >= selectedActivity.minParticipationRate ? selectedActivity.rewardPoints : 0;
    const finalPoints = customPts !== undefined ? customPts : autoBonus;

    const existing = participations.find(
      (p) => !p.deleted && p.activityId === selectedActivity.id && p.classId === cls.id
    );
    const id = existing?.id || makeSafeId(`part_${selectedActivity.id}_${cls.id}`);
    const payload: ActivityParticipation = {
      id,
      activityId: selectedActivity.id,
      weekId: selectedActivity.weekId,
      classId: cls.id,
      className: cls.name,
      grade: cls.grade,
      participated: studentCount > 0 || achievement.trim() !== '',
      studentCount,
      classSize,
      participationRate: rate,
      result: studentCount > 0 ? 'Đã tham gia' : 'Chưa tham gia',
      achievement: achievement.trim(),
      points: finalPoints,
      notes: '',
      deleted: false,
    };

    try {
      await upsertDocument('activity_participation', payload, undefined, !existing);
      showToast(`Đã lưu tham gia phong trào lớp ${cls.name} (${rate}% -> ${finalPoints}đ).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi cập nhật tham gia.', 'error');
    }
  };

  const handleDeleteActivity = async () => {
    if (!deleteTarget) return;
    try {
      await softDeleteDocument(
        'activities',
        deleteTarget.id,
        `Xóa phong trào ${deleteTarget.name}`,
        deleteTarget as unknown as Record<string, unknown>
      );
      showToast(`Đã xóa phong trào "${deleteTarget.name}".`);
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xóa phong trào.', 'error');
    }
  };

  const handleSaveBonus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !firebaseUser || !volReason.trim()) return;
    const cls = classes.find((c) => c.id === volClassId);
    if (!cls) return;

    const rec: BonusRecord = {
      id: makeSafeId(`bonus_${Date.now()}_${cls.name}`),
      weekId: volWeekId,
      classId: cls.id,
      className: cls.name,
      grade: cls.grade,
      category: volCategory,
      date: getTodayISO_VN(),
      points: Number(volPoints) || 0,
      reason: volReason.trim(),
      recordedByUid: firebaseUser.uid,
      deleted: false,
    };

    try {
      await upsertDocument(
        'bonus_records',
        rec,
        `Cộng/trừ điểm (${rec.category}) lớp ${cls.name}: ${rec.points}đ`,
        true
      );
      showToast(`Đã lưu điểm ${cls.name}: ${rec.points >= 0 ? `+${rec.points}` : rec.points}đ.`);
      setVolReason('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi lưu điểm thưởng.', 'error');
    }
  };

  const activityStats = useMemo(() => {
    if (!selectedActivity) return { participated: 0, notParticipated: classes.length, withAchievement: 0 };
    const parts = participations.filter(
      (p) => !p.deleted && p.activityId === selectedActivity.id && p.participated
    );
    const withAchievement = parts.filter((p) => p.achievement && p.achievement.trim() !== '').length;
    return {
      participated: parts.length,
      notParticipated: Math.max(0, classes.length - parts.length),
      withAchievement,
    };
  }, [selectedActivity, participations, classes.length]);

  const activeBonusList = useMemo(
    () =>
      bonusRecords
        .filter((b) => !b.deleted && (isAdmin || assignedClassIds.includes(b.classId)))
        .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')),
    [bonusRecords, isAdmin, assignedClassIds]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Quản lý Phong trào, Hội thi & Lao động tình nguyện</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Theo dõi tỷ lệ tham gia phong trào tự động cộng điểm thưởng và ghi nhận lao động tình nguyện.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('movements')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                activeTab === 'movements' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Phong trào & Hội thi
            </button>
            {effectiveRole !== 'public' && (
              <button
                type="button"
                onClick={() => setActiveTab('volunteer')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                  activeTab === 'volunteer' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
                }`}
              >
                Lao động tình nguyện & Điều chỉnh
              </button>
            )}
          </div>

          {isAdmin && activeTab === 'movements' && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" />
              Tạo phong trào
            </button>
          )}
        </div>
      </div>

      {activeTab === 'movements' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Activities List */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Danh sách hoạt động ({activeActivities.length})</h3>
            {activeActivities.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">Chưa có phong trào hoặc hội thi nào được tạo.</p>
            ) : (
              <div className="space-y-2">
                {activeActivities.map((act) => {
                  const selected = selectedActivity?.id === act.id;
                  const wk = weeks.find((w) => w.id === act.weekId);
                  return (
                    <div
                      key={act.id}
                      onClick={() => setSelectedActivityId(act.id)}
                      className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                        selected ? 'border-blue-600 bg-blue-50/70' : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-bold text-sm text-slate-900">{act.name}</div>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteTarget(act);
                            }}
                            className="p-1 text-red-500 hover:bg-red-50 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="text-xs text-slate-600 mt-1">
                        {ORGANIZER_LABELS[act.organizer]} · {wk?.name || act.weekId}
                      </div>
                      <div className="text-xs text-slate-500 mt-1">
                        {formatDateDDMMYYYY(act.startDate)} – {formatDateDDMMYYYY(act.deadline)} · Từ {act.minParticipationRate}% (+{act.rewardPoints}đ)
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Participation Matrix */}
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
            {!selectedActivity ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Chọn hoặc tạo một phong trào bên trái để theo dõi sự tham gia của các lớp.
              </div>
            ) : (
              <div>
                <div className="p-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">{selectedActivity.name}</h3>
                    <div className="text-xs text-slate-600 mt-0.5">
                      Điều kiện thưởng: ≥{selectedActivity.minParticipationRate}% HS tham gia (+{selectedActivity.rewardPoints}đ)
                    </div>
                  </div>
                  <div className="flex items-center gap-4 text-xs font-semibold">
                    <span className="text-emerald-700 inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Tham gia: {activityStats.participated} lớp
                    </span>
                    <span className="text-slate-500 inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5" />
                      Chưa tham gia: {activityStats.notParticipated} lớp
                    </span>
                    <span className="text-blue-700 inline-flex items-center gap-1">
                      <Award className="w-3.5 h-3.5" />
                      Đạt giải: {activityStats.withAchievement} lớp
                    </span>
                  </div>
                </div>

                {effectiveRole === 'public' ? (
                  <div className="p-6 text-sm text-slate-600">
                    <p>{selectedActivity.notes || 'Hoạt động đang được Đoàn trường triển khai và tổng hợp điểm vào thi đua tuần.'}</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[540px]">
                    <table className="w-full text-xs sm:text-sm text-left">
                      <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 sticky top-0">
                        <tr>
                          <th className="px-3 py-2.5">Lớp</th>
                          <th className="px-3 py-2.5 text-right">Sĩ số</th>
                          <th className="px-3 py-2.5 text-center">SL tham gia</th>
                          <th className="px-3 py-2.5 text-right">Tỷ lệ</th>
                          <th className="px-3 py-2.5">Thành tích</th>
                          <th className="px-3 py-2.5 text-right">Điểm cộng</th>
                          {isAdmin && <th className="px-3 py-2.5 text-right">Lưu</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(isAdmin ? classes : classes.filter((c) => assignedClassIds.includes(c.id))).map((cls) => {
                          const existing = participations.find(
                            (p) => !p.deleted && p.activityId === selectedActivity.id && p.classId === cls.id
                          );
                          return (
                            <ParticipationRow
                              key={cls.id}
                              clsName={cls.name}
                              classSize={cls.studentCount || 40}
                              initialCount={existing?.studentCount ?? 0}
                              initialAchievement={existing?.achievement ?? ''}
                              initialPoints={existing?.points ?? 0}
                              isAdmin={isAdmin}
                              onSave={(cnt, ach, pts) => handleSaveParticipation(cls.id, cnt, ach, pts)}
                            />
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Volunteer Labor & Manual Adjustments Tab */
        <div className="space-y-5">
          {isAdmin && (
            <form
              onSubmit={handleSaveBonus}
              className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tuần</label>
                <select
                  value={volWeekId}
                  onChange={(e) => setVolWeekId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {weeks.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Lớp</label>
                <select
                  value={volClassId}
                  onChange={(e) => setVolClassId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Loại khoản điểm</label>
                <select
                  value={volCategory}
                  onChange={(e) => setVolCategory(e.target.value as 'volunteer' | 'theme' | 'other')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="volunteer">Lao động tình nguyện</option>
                  <option value="theme">Chủ điểm tuần (Thủ công)</option>
                  <option value="other">Điều chỉnh khác</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Số điểm (+/-)</label>
                <input
                  type="number"
                  value={volPoints}
                  onChange={(e) => setVolPoints(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-4">
                <label className="block text-xs font-medium text-slate-700 mb-1">Lý do / Nội dung</label>
                <input
                  type="text"
                  value={volReason}
                  onChange={(e) => setVolReason(e.target.value)}
                  placeholder="Ví dụ: Tham gia trực cờ đỏ / Lao động tình nguyện chăm sóc cây xanh..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={!volReason.trim()}
                className="w-full px-4 py-2 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-bold rounded-lg"
              >
                Lưu khoản điểm
              </button>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Tuần</th>
                    <th className="px-4 py-3">Lớp</th>
                    <th className="px-4 py-3">Loại</th>
                    <th className="px-4 py-3">Nội dung</th>
                    <th className="px-4 py-3 text-right">Điểm</th>
                    {isAdmin && <th className="px-4 py-3 text-right">Thao tác</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeBonusList.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 6 : 5} className="px-4 py-8 text-center text-slate-500">
                        Chưa có khoản cộng/trừ lao động tình nguyện hoặc điều chỉnh nào.
                      </td>
                    </tr>
                  ) : (
                    activeBonusList.map((b) => {
                      const wk = weeks.find((w) => w.id === b.weekId);
                      return (
                        <tr key={b.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 text-xs">{wk?.name || b.weekId}</td>
                          <td className="px-4 py-2.5 font-bold">{b.className}</td>
                          <td className="px-4 py-2.5 text-xs">
                            {b.category === 'volunteer'
                              ? 'Lao động tình nguyện'
                              : b.category === 'theme'
                              ? 'Chủ điểm'
                              : 'Điều chỉnh khác'}
                          </td>
                          <td className="px-4 py-2.5 text-slate-700">{b.reason}</td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono font-bold tabular-nums ${
                              b.points >= 0 ? 'text-emerald-700' : 'text-red-600'
                            }`}
                          >
                            {b.points > 0 ? `+${b.points}` : b.points}
                          </td>
                          {isAdmin && (
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  softDeleteDocument('bonus_records', b.id, `Xóa điểm thưởng ${b.className}`)
                                }
                                className="p-1 text-red-600 hover:bg-red-50 rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Create Activity Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Flag className="w-4 h-4 text-blue-700" />
                <h3 className="text-sm font-bold text-slate-900">Tạo phong trào / Hội thi mới</h3>
              </div>
              <button onClick={() => setCreateOpen(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateActivity} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tên hoạt động / Hội thi</label>
                <input
                  type="text"
                  required
                  value={actName}
                  onChange={(e) => setActName(e.target.value)}
                  placeholder="Ví dụ: Cuộc thi tìm hiểu pháp luật trực tuyến"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Đơn vị tổ chức</label>
                  <select
                    value={actOrganizer}
                    onChange={(e) => setActOrganizer(e.target.value as OrganizerType)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="school">Nhà trường tổ chức</option>
                    <option value="youth_union">Đoàn trường tổ chức</option>
                    <option value="commune_union">Đoàn xã phát động</option>
                    <option value="coordinated">Phối hợp tổ chức</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Cộng điểm vào tuần</label>
                  <select
                    value={actWeekId}
                    onChange={(e) => setActWeekId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {weeks.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Ngày triển khai</label>
                  <input
                    type="date"
                    value={actStartDate}
                    onChange={(e) => setActStartDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Hạn hoàn thành</label>
                  <input
                    type="date"
                    value={actDeadline}
                    onChange={(e) => setActDeadline(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tỷ lệ tối thiểu để thưởng (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={actMinRate}
                    onChange={(e) => setActMinRate(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Điểm thưởng thi đua</label>
                  <input
                    type="number"
                    value={actRewardPts}
                    onChange={(e) => setActRewardPts(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Ghi chú</label>
                <textarea
                  rows={2}
                  value={actNotes}
                  onChange={(e) => setActNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white rounded-lg"
                >
                  Lưu phong trào
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Xác nhận xóa phong trào"
        message={`Bạn có chắc muốn xóa phong trào "${deleteTarget?.name}"?`}
        confirmLabel="Xóa phong trào"
        onConfirm={handleDeleteActivity}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

function ParticipationRow({
  clsName,
  classSize,
  initialCount,
  initialAchievement,
  initialPoints,
  isAdmin,
  onSave,
}: {
  clsName: string;
  classSize: number;
  initialCount: number;
  initialAchievement: string;
  initialPoints: number;
  isAdmin: boolean;
  onSave: (count: number, achievement: string, customPts?: number) => void;
}) {
  const [count, setCount] = useState(initialCount);
  const [achievement, setAchievement] = useState(initialAchievement);
  const [pts, setPts] = useState<string>(String(initialPoints));

  const rate = classSize > 0 ? Math.min(100, Number(((count / classSize) * 100).toFixed(1))) : 0;

  return (
    <tr className="hover:bg-slate-50">
      <td className="px-3 py-2 font-bold text-slate-900">{clsName}</td>
      <td className="px-3 py-2 text-right font-mono text-slate-600 tabular-nums">{classSize}</td>
      <td className="px-3 py-2 text-center">
        <input
          type="number"
          min={0}
          max={classSize}
          disabled={!isAdmin}
          value={count}
          onChange={(e) => setCount(Math.max(0, Number(e.target.value)))}
          className="w-16 px-2 py-1 text-center font-mono border border-slate-300 rounded-md disabled:bg-slate-100 tabular-nums"
        />
      </td>
      <td className="px-3 py-2 text-right font-mono tabular-nums">{rate}%</td>
      <td className="px-3 py-2">
        <input
          type="text"
          disabled={!isAdmin}
          value={achievement}
          onChange={(e) => setAchievement(e.target.value)}
          placeholder="Giải thưởng..."
          className="w-full min-w-[120px] px-2 py-1 text-xs border border-slate-300 rounded-md disabled:bg-slate-100"
        />
      </td>
      <td className="px-3 py-2 text-right">
        <input
          type="number"
          disabled={!isAdmin}
          value={pts}
          onChange={(e) => setPts(e.target.value)}
          placeholder="Tự động"
          className="w-16 px-2 py-1 text-right font-mono border border-slate-300 rounded-md disabled:bg-slate-100 tabular-nums"
        />
      </td>
      {isAdmin && (
        <td className="px-3 py-2 text-right">
          <button
            type="button"
            onClick={() => onSave(count, achievement, pts !== '' ? Number(pts) : undefined)}
            className="px-2.5 py-1 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded"
          >
            Lưu
          </button>
        </td>
      )}
    </tr>
  );
}
