import React, { useMemo, useState } from 'react';
import { CheckCircle2, Edit3, MessageSquarePlus, Plus, School, Send, Trash2, X } from 'lucide-react';
import { ClearClassDataModal } from '../components/ClearClassDataModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useApp } from '../contexts/AppContext';
import { hardDeleteDocument, upsertDocument } from '../services/firestoreService';
import { GradeLevel, SchoolClass, TeacherFeedback } from '../types';
import { formatDateTimeVN, getNowISO, makeSafeId } from '../utils/vietnamese';

export function ClassesPage() {
  const {
    classes,
    settings,
    effectiveRole,
    assignedClassIds,
    firebaseUser,
    userAccount,
    feedbacks,
    weeks,
    showToast,
  } = useApp();

  const [gradeFilter, setGradeFilter] = useState<'all' | GradeLevel>('all');
  const [editingClass, setEditingClass] = useState<SchoolClass | null>(null);
  const [isNewModal, setIsNewModal] = useState(false);
  const [clearClassesModalOpen, setClearClassesModalOpen] = useState(false);
  const [deleteClassTarget, setDeleteClassTarget] = useState<SchoolClass | null>(null);

  const [formName, setFormName] = useState('');
  const [formGrade, setFormGrade] = useState<GradeLevel>('10');
  const [formCount, setFormCount] = useState(40);
  const [formGvcn, setFormGvcn] = useState('');
  const [formActive, setFormActive] = useState(true);

  // GVCN Feedback State
  const [fbClassId, setFbClassId] = useState(assignedClassIds[0] || '');
  const [fbWeekId, setFbWeekId] = useState(settings.activeWeekId || '');
  const [fbMessage, setFbMessage] = useState('');
  const [sendingFb, setSendingFb] = useState(false);

  const filteredClasses = useMemo(() => {
    return classes
      .filter((c) => gradeFilter === 'all' || c.grade === gradeFilter)
      .sort((a, b) => (a.order || 99) - (b.order || 99) || a.name.localeCompare(b.name));
  }, [classes, gradeFilter]);

  const openCreateModal = () => {
    setIsNewModal(true);
    setEditingClass(null);
    setFormName('');
    setFormGrade('10');
    setFormCount(40);
    setFormGvcn('');
    setFormActive(true);
  };

  const openEditModal = (cls: SchoolClass) => {
    setIsNewModal(false);
    setEditingClass(cls);
    setFormName(cls.name);
    setFormGrade(cls.grade);
    setFormCount(cls.studentCount);
    setFormGvcn(cls.homeroomTeacherName || '');
    setFormActive(cls.active);
  };

  const handleSaveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = formName.trim().toUpperCase();
    if (!cleanName) {
      showToast('Vui lòng nhập tên lớp.', 'error');
      return;
    }

    const id = editingClass ? editingClass.id : makeSafeId(`class_${cleanName}`);
    const payload: SchoolClass = {
      id,
      name: cleanName,
      grade: formGrade,
      studentCount: Number(formCount) || 0,
      homeroomTeacherName: formGvcn.trim(),
      homeroomTeacherId: editingClass?.homeroomTeacherId || '',
      active: formActive,
      schoolYearId: editingClass?.schoolYearId || settings.currentSchoolYearId,
      order: editingClass?.order || classes.length + 1,
    };

    try {
      await upsertDocument(
        'classes',
        payload,
        `${editingClass ? 'Cập nhật' : 'Thêm'} thông tin lớp ${cleanName}`,
        !editingClass,
        editingClass ? (editingClass as unknown as Record<string, unknown>) : undefined
      );
      showToast(`Đã lưu thông tin lớp ${cleanName}.`);
      setEditingClass(null);
      setIsNewModal(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khi lưu lớp học.', 'error');
    }
  };

  const handleConfirmDeleteClass = async () => {
    if (!deleteClassTarget) return;
    try {
      await hardDeleteDocument(
        'classes',
        deleteClassTarget.id,
        `Xóa lớp ${deleteClassTarget.name}`
      );
      showToast(`Đã xóa lớp ${deleteClassTarget.name} khỏi danh sách lớp.`);
      setDeleteClassTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xóa lớp.', 'error');
    }
  };

  const handleSendFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !fbMessage.trim()) return;
    const targetClsId = fbClassId || assignedClassIds[0];
    const targetCls = classes.find((c) => c.id === targetClsId);
    if (!targetCls) {
      showToast('Vui lòng chọn lớp phụ trách.', 'error');
      return;
    }

    setSendingFb(true);
    try {
      const fb: TeacherFeedback = {
        id: makeSafeId(`fb_${Date.now()}`),
        classId: targetCls.id,
        className: targetCls.name,
        weekId: fbWeekId || settings.activeWeekId || '',
        message: fbMessage.trim(),
        status: 'pending',
        adminReply: '',
        senderUid: firebaseUser.uid,
        senderEmail: firebaseUser.email || '',
        senderName: userAccount?.displayName || firebaseUser.displayName || 'GVCN',
        createdAt: getNowISO(),
      };
      await upsertDocument('teacher_feedbacks', fb, undefined, true);
      setFbMessage('');
      showToast('Đã gửi phản hồi đến Quản trị viên Đoàn trường.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể gửi phản hồi.', 'error');
    } finally {
      setSendingFb(false);
    }
  };

  const handleResolveFeedback = async (fb: TeacherFeedback, status: 'resolved' | 'rejected') => {
    try {
      await upsertDocument(
        'teacher_feedbacks',
        {
          ...fb,
          status,
          adminReply: status === 'resolved' ? 'Đã tiếp nhận và kiểm tra điều chỉnh.' : 'Dữ liệu đã đối chiếu đúng.',
        },
        `Xử lý phản hồi lớp ${fb.className}`,
        false
      );
      showToast('Đã cập nhật trạng thái phản hồi.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi xử lý phản hồi.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Danh sách 31 Lớp học — Trường THPT Vĩnh Thạnh</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Khối 10 (10 lớp) · Khối 11 (10 lớp) · Khối 12 (11 lớp) · Năm học {settings.currentSchoolYearLabel || '2026 – 2027'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['all', '10', '11', '12'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGradeFilter(g)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  gradeFilter === g ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {g === 'all' ? `Tất cả (${classes.length})` : `Khối ${g}`}
              </button>
            ))}
          </div>

          {effectiveRole === 'admin' && (
            <>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg"
              >
                <Plus className="w-4 h-4" />
                Thêm lớp
              </button>
              <button
                type="button"
                onClick={() => setClearClassesModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-semibold rounded-lg"
              >
                <Trash2 className="w-4 h-4" />
                Xóa dữ liệu các lớp
              </button>
            </>
          )}
        </div>
      </div>

      {/* Classes Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3 w-12 text-center">STT</th>
                <th className="px-4 py-3">Tên lớp</th>
                <th className="px-4 py-3">Khối</th>
                <th className="px-4 py-3 text-right">Sĩ số</th>
                <th className="px-4 py-3">Giáo viên chủ nhiệm</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3">Năm học</th>
                {effectiveRole === 'admin' && <th className="px-4 py-3 text-right">Thao tác</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredClasses.map((cls, idx) => {
                const isMine = assignedClassIds.includes(cls.id);
                return (
                  <tr key={cls.id} className={isMine ? 'bg-blue-50/50' : 'hover:bg-slate-50'}>
                    <td className="px-4 py-3 text-center text-slate-500 tabular-nums">{idx + 1}</td>
                    <td className="px-4 py-3 font-bold text-slate-900">
                      <div className="flex items-center gap-2">
                        <School className="w-4 h-4 text-blue-600 shrink-0" />
                        <span>{cls.name}</span>
                        {isMine && <span className="text-xs font-medium text-blue-700">(Lớp chủ nhiệm)</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">Khối {cls.grade}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                      {cls.studentCount}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {cls.homeroomTeacherName || <span className="text-slate-400">Chưa cập nhật</span>}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs font-semibold ${
                          cls.active ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {cls.active ? 'Đang hoạt động' : 'Tạm ngưng'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {settings.currentSchoolYearLabel || '2026 – 2027'}
                    </td>
                    {effectiveRole === 'admin' && (
                      <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditModal(cls)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteClassTarget(cls)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 rounded-md"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Xóa
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* GVCN Feedback Section */}
      {effectiveRole === 'gvcn' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <MessageSquarePlus className="w-5 h-5 text-blue-700" />
            <h3 className="text-base font-bold text-slate-900">
              Gửi phản hồi dữ liệu chưa chính xác
            </h3>
          </div>
          <form onSubmit={handleSendFeedback} className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Lớp chủ nhiệm</label>
              <select
                value={fbClassId || assignedClassIds[0] || ''}
                onChange={(e) => setFbClassId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {classes
                  .filter((c) => assignedClassIds.includes(c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tuần liên quan</label>
              <select
                value={fbWeekId}
                onChange={(e) => setFbWeekId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {weeks.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">Nội dung phản hồi</label>
              <textarea
                rows={2}
                value={fbMessage}
                onChange={(e) => setFbMessage(e.target.value)}
                placeholder="Ví dụ: Học sinh Nguyễn Văn A ngày 14/12 có giấy xin phép của phụ huynh, đề nghị điều chỉnh từ vắng K sang P..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="md:col-span-3 flex justify-end">
              <button
                type="submit"
                disabled={sendingFb || !fbMessage.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg"
              >
                <Send className="w-3.5 h-3.5" />
                Gửi phản hồi
              </button>
            </div>
          </form>

          {feedbacks.length > 0 && (
            <div className="pt-3 border-t border-slate-200 space-y-2">
              <h4 className="text-xs font-bold text-slate-700">Lịch sử phản hồi của bạn</h4>
              {feedbacks.map((fb) => (
                <div key={fb.id} className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                  <div className="flex items-center justify-between font-semibold text-slate-800 mb-1">
                    <span>Lớp {fb.className} · {formatDateTimeVN(fb.createdAt)}</span>
                    <span className={fb.status === 'resolved' ? 'text-emerald-700' : fb.status === 'rejected' ? 'text-red-600' : 'text-amber-700'}>
                      {fb.status === 'resolved' ? 'Đã xử lý' : fb.status === 'rejected' ? 'Đã đối chiếu giữ nguyên' : 'Đang chờ xử lý'}
                    </span>
                  </div>
                  <p className="text-slate-700">{fb.message}</p>
                  {fb.adminReply && <p className="text-blue-700 mt-1">Phản hồi từ Đoàn trường: {fb.adminReply}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Admin Feedback Review Queue */}
      {effectiveRole === 'admin' && feedbacks.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">Phản hồi từ Giáo viên chủ nhiệm ({feedbacks.length})</h3>
          <div className="divide-y divide-slate-100">
            {feedbacks.map((fb) => (
              <div key={fb.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs space-y-1">
                  <div className="font-bold text-slate-900">
                    Lớp {fb.className} · {fb.senderName || fb.senderEmail} · {formatDateTimeVN(fb.createdAt)}
                  </div>
                  <p className="text-sm text-slate-700">{fb.message}</p>
                  <div className="text-slate-500">
                    Trạng thái:{' '}
                    <span className={fb.status === 'resolved' ? 'text-emerald-700 font-semibold' : fb.status === 'rejected' ? 'text-red-600 font-semibold' : 'text-amber-700 font-semibold'}>
                      {fb.status === 'resolved' ? 'Đã xử lý' : fb.status === 'rejected' ? 'Đã từ chối' : 'Chờ xử lý'}
                    </span>
                  </div>
                </div>
                {fb.status === 'pending' && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleResolveFeedback(fb, 'resolved')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Đã xử lý
                    </button>
                    <button
                      type="button"
                      onClick={() => handleResolveFeedback(fb, 'rejected')}
                      className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg"
                    >
                      Giữ nguyên
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Create / Edit Class Modal */}
      {(editingClass || isNewModal) && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden shadow-lg">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">
                {editingClass ? `Cập nhật lớp ${editingClass.name}` : 'Thêm lớp học mới'}
              </h3>
              <button
                onClick={() => {
                  setEditingClass(null);
                  setIsNewModal(false);
                }}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveClass} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tên lớp</label>
                <input
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  disabled={Boolean(editingClass)}
                  placeholder="Ví dụ: 10A1"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Khối</label>
                  <select
                    value={formGrade}
                    onChange={(e) => setFormGrade(e.target.value as GradeLevel)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="10">Khối 10</option>
                    <option value="11">Khối 11</option>
                    <option value="12">Khối 12</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Sĩ số</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={formCount}
                    onChange={(e) => setFormCount(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Giáo viên chủ nhiệm</label>
                <input
                  type="text"
                  value={formGvcn}
                  onChange={(e) => setFormGvcn(e.target.value)}
                  placeholder="Họ tên giáo viên chủ nhiệm"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={formActive}
                  onChange={(e) => setFormActive(e.target.checked)}
                />
                Lớp đang hoạt động
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingClass(null);
                    setIsNewModal(false);
                  }}
                  className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white rounded-lg"
                >
                  Lưu lớp học
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ClearClassDataModal
        open={clearClassesModalOpen}
        onClose={() => setClearClassesModalOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(deleteClassTarget)}
        title="Xác nhận xóa lớp học"
        message={`Bạn có chắc chắn muốn xóa lớp "${deleteClassTarget?.name}" khỏi danh sách lớp học? Nếu chỉ muốn xóa danh sách học sinh hoặc dữ liệu thi đua của lớp mà vẫn giữ tên lớp, hãy dùng nút "Xóa dữ liệu các lớp".`}
        confirmLabel="Xóa lớp"
        onConfirm={handleConfirmDeleteClass}
        onCancel={() => setDeleteClassTarget(null)}
      />
    </div>
  );
}
