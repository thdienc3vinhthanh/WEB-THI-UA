import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Edit3,
  FileSpreadsheet,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AccessGate } from '../components/AccessGate';
import { ClearClassDataModal } from '../components/ClearClassDataModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DateInputWithDay } from '../components/DateInputWithDay';
import { useApp } from '../contexts/AppContext';
import { exportStudentsExcel } from '../services/excelExport';
import { ParsedStudentRow, parseStudentExcelFile } from '../services/excelImport';
import {
  saveStudentsBatch,
  softDeleteDocument,
  softDeleteStudentsBatch,
  syncClassStudentCounts,
  upsertDocument,
} from '../services/firestoreService';
import { Student, StudentStatus } from '../types';
import { formatDateDDMMYYYY, makeSafeId, matchesVietnameseSearch, removeVietnameseTones } from '../utils/vietnamese';

export function StudentsPage() {
  const {
    effectiveRole,
    assignedClassIds,
    classes,
    students,
    settings,
    refreshStudents,
    showToast,
  } = useApp();

  const availableClasses = useMemo(() => {
    if (effectiveRole === 'admin') return classes;
    if (effectiveRole === 'gvcn') return classes.filter((c) => assignedClassIds.includes(c.id));
    return [];
  }, [effectiveRole, classes, assignedClassIds]);

  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const effectiveClassId = selectedClassId || availableClasses[0]?.id || '';

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | StudentStatus>('all');

  // Add/Edit Student modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formDateOfBirth, setFormDateOfBirth] = useState('');
  const [formClassId, setFormClassId] = useState('');
  const [formStatus, setFormStatus] = useState<StudentStatus>('active');

  // Delete confirm & multi-selection
  const [deleteTarget, setDeleteTarget] = useState<Student | null>(null);
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [clearClassesModalOpen, setClearClassesModalOpen] = useState(false);

  // Import Excel state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [parsedRows, setParsedRows] = useState<ParsedStudentRow[]>([]);
  const [validStudentsToImport, setValidStudentsToImport] = useState<Student[]>([]);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [sameNameWarnings, setSameNameWarnings] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);

  if (effectiveRole === 'public') {
    return (
      <AccessGate
        title="Danh sách học sinh được bảo vệ"
        description="Thông tin học sinh là dữ liệu nội bộ của nhà trường. Vui lòng đăng nhập bằng tài khoản Quản trị viên Đoàn trường hoặc Giáo viên chủ nhiệm."
      />
    );
  }

  const selectedClass = classes.find((c) => c.id === effectiveClassId);

  // Strictly display ONLY students belonging to the selected class!
  const classStudents = useMemo(() => {
    return students
      .filter((s) => !s.deleted && s.classId === effectiveClassId)
      .filter((s) => statusFilter === 'all' || s.status === statusFilter)
      .filter((s) => matchesVietnameseSearch(`${s.fullName} ${s.studentCode}`, searchTerm))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi'));
  }, [students, effectiveClassId, statusFilter, searchTerm]);

  // Detect duplicate names within the selected class
  const duplicateNamesInClass = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of students.filter((st) => !st.deleted && st.classId === effectiveClassId)) {
      const k = removeVietnameseTones(s.fullName);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    return counts;
  }, [students, effectiveClassId]);

  const openAddModal = () => {
    setEditingStudent(null);
    setFormCode(`HS${Date.now().toString().slice(-6)}`);
    setFormName('');
    setFormDateOfBirth('');
    setFormClassId(effectiveClassId);
    setFormStatus('active');
    setModalOpen(true);
  };

  const openEditModal = (s: Student) => {
    setEditingStudent(s);
    setFormCode(s.studentCode);
    setFormName(s.fullName);
    setFormDateOfBirth(s.dateOfBirth || '');
    setFormClassId(s.classId);
    setFormStatus(s.status);
    setModalOpen(true);
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = formCode.trim();
    const cleanName = formName.trim();
    const cleanDob = formDateOfBirth.trim();
    const cls = classes.find((c) => c.id === formClassId);
    if (!cleanCode || !cleanName || !cls) {
      showToast('Vui lòng điền đầy đủ Mã HS, Họ tên và Lớp.', 'error');
      return;
    }

    const id = editingStudent ? editingStudent.id : makeSafeId(`stu_${cleanCode}`);
    const existingRecord = editingStudent || students.find((s) => s.id === id);
    const payload: Student = {
      id,
      studentCode: cleanCode.slice(0, 40),
      fullName: cleanName.slice(0, 120),
      normalizedName: (removeVietnameseTones(cleanName) || cleanName).slice(0, 120),
      dateOfBirth: cleanDob.slice(0, 20),
      classId: cls.id,
      className: cls.name.slice(0, 20),
      grade: cls.grade,
      status: formStatus,
      schoolYearId: settings.currentSchoolYearId || 'sy_2026_2027',
      deleted: false,
      createdAt: existingRecord?.createdAt,
    };

    try {
      await upsertDocument(
        'students',
        payload,
        `${existingRecord ? 'Cập nhật' : 'Thêm'} học sinh ${cleanName} (${cls.name})`,
        !existingRecord,
        existingRecord ? (existingRecord as unknown as Record<string, unknown>) : undefined
      );
      const updatedList = editingStudent
        ? students.map((s) => (s.id === id ? payload : s))
        : [...students, payload];
      await syncClassStudentCounts(classes, updatedList);
      await refreshStudents();
      showToast(`Đã lưu học sinh ${cleanName}.`);
      setModalOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khi lưu học sinh.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await softDeleteDocument(
        'students',
        deleteTarget.id,
        `Xóa học sinh ${deleteTarget.fullName} (${deleteTarget.className})`,
        deleteTarget as unknown as Record<string, unknown>
      );
      const updated = students.map((s) => (s.id === deleteTarget.id ? { ...s, deleted: true } : s));
      await syncClassStudentCounts(classes, updated);
      await refreshStudents();
      setSelectedStudentIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      showToast(`Đã xóa học sinh ${deleteTarget.fullName} (có thể khôi phục trong Cài đặt).`);
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xóa học sinh.', 'error');
    }
  };

  const visibleStudentIds = useMemo(() => classStudents.map((s) => s.id), [classStudents]);
  const selectedVisibleIds = useMemo(() => {
    const set = new Set(visibleStudentIds);
    return selectedStudentIds.filter((id) => set.has(id));
  }, [selectedStudentIds, visibleStudentIds]);
  const allVisibleSelected =
    classStudents.length > 0 && selectedVisibleIds.length === classStudents.length;

  const toggleSelectStudent = (studentId: string) => {
    setSelectedStudentIds((prev) =>
      prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId]
    );
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleStudentIds);
      setSelectedStudentIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedStudentIds((prev) => Array.from(new Set([...prev, ...visibleStudentIds])));
    }
  };

  const handleConfirmBulkDelete = async () => {
    if (selectedVisibleIds.length === 0) return;
    setBulkDeleting(true);
    try {
      await softDeleteStudentsBatch(
        selectedVisibleIds,
        `Xóa hàng loạt ${selectedVisibleIds.length} học sinh lớp ${selectedClass?.name || ''}`
      );
      const deletedSet = new Set(selectedVisibleIds);
      const updated = students.map((s) => (deletedSet.has(s.id) ? { ...s, deleted: true } : s));
      await syncClassStudentCounts(classes, updated);
      await refreshStudents();
      setSelectedStudentIds([]);
      setBulkDeleteConfirmOpen(false);
      showToast(
        `Đã xóa ${selectedVisibleIds.length} học sinh đã chọn (có thể khôi phục trong Cài đặt).`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khi xóa hàng loạt học sinh.', 'error');
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleSelectImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const result = parseStudentExcelFile(buf, classes, students, settings.currentSchoolYearId);
      setParsedRows(result.rows);
      setValidStudentsToImport(result.validStudents);
      setImportErrors(result.errors);
      setSameNameWarnings(result.sameNameWarnings);
      setImportModalOpen(true);
    } catch (err) {
      showToast(`Không thể đọc file Excel: ${err instanceof Error ? err.message : 'Lỗi file'}`, 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (validStudentsToImport.length === 0) return;
    setImporting(true);
    try {
      await saveStudentsBatch(validStudentsToImport);
      const mergedMap = new Map(students.map((s) => [s.id, s]));
      for (const s of validStudentsToImport) {
        mergedMap.set(s.id, s);
      }
      await syncClassStudentCounts(classes, Array.from(mergedMap.values()));
      await refreshStudents();
      showToast(`Đã nhập thành công ${validStudentsToImport.length} học sinh.`);
      setImportModalOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khi nhập danh sách học sinh.', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleExportClassRoster = async () => {
    if (!selectedClass) return;
    await exportStudentsExcel({
      settings,
      students: classStudents,
      title: `DANH SÁCH HỌC SINH LỚP ${selectedClass.name}`,
      fileName: `Danh_sach_HS_${selectedClass.name}.xlsx`,
    });
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Danh sách học sinh {selectedClass ? `— Lớp ${selectedClass.name}` : ''}
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Hiển thị chính xác học sinh thuộc lớp đã chọn · Phân biệt trùng tên bằng Mã học sinh.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportClassRoster}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg"
          >
            <Download className="w-4 h-4" />
            Xuất Excel lớp
          </button>

          {effectiveRole === 'admin' && (
            <>
              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer">
                <Upload className="w-4 h-4" />
                Nhập Excel (.xls/.xlsx)
                <input
                  type="file"
                  accept=".xls,.xlsx"
                  onChange={handleSelectImportFile}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg"
              >
                <Plus className="w-4 h-4" />
                Thêm học sinh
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

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Chọn lớp</label>
          <select
            value={effectiveClassId}
            onChange={(e) => {
              setSelectedClassId(e.target.value);
              setSelectedStudentIds([]);
            }}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-semibold"
          >
            {availableClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} (Khối {c.grade})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">
            Tìm kiếm (có dấu hoặc không dấu)
          </label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Nhập tên, họ đệm hoặc mã HS..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Trạng thái học tập</label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | StudentStatus)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">Tất cả trạng thái</option>
            <option value="active">Đang học</option>
            <option value="transferred">Chuyển lớp / Chuyển trường</option>
            <option value="dropped">Nghỉ học</option>
          </select>
        </div>
      </div>

      {/* Students Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-600">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Tổng số hiển thị: {classStudents.length} học sinh
              {selectedClass ? ` · Lớp ${selectedClass.name}` : ''}
            </span>
            {effectiveRole === 'admin' && classStudents.length > 0 && (
              <label className="inline-flex items-center gap-1.5 text-blue-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                  className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer"
                />
                <span>{allVisibleSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}</span>
              </label>
            )}
          </div>

          {effectiveRole === 'admin' && selectedVisibleIds.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-blue-700">Đã chọn {selectedVisibleIds.length} học sinh</span>
              <button
                type="button"
                onClick={() => setSelectedStudentIds([])}
                className="px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-md"
              >
                Bỏ chọn
              </button>
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => setBulkDeleteConfirmOpen(true)}
                className="inline-flex items-center gap-1 px-3 py-1 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-md"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {allVisibleSelected
                  ? `Xóa tất cả (${selectedVisibleIds.length})`
                  : `Xóa đã chọn (${selectedVisibleIds.length})`}
              </button>
            </div>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3 w-12 text-center">STT</th>
                <th className="px-4 py-3">Mã học sinh</th>
                <th className="px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    {effectiveRole === 'admin' && (
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        title="Chọn tất cả học sinh"
                        aria-label="Chọn tất cả học sinh"
                        className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer"
                      />
                    )}
                    <span>Họ và tên đầy đủ</span>
                  </div>
                </th>
                <th className="px-4 py-3">Ngày sinh</th>
                <th className="px-4 py-3">Lớp</th>
                <th className="px-4 py-3">Trạng thái</th>
                {effectiveRole === 'admin' && <th className="px-4 py-3 text-right">Thao tác</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {classStudents.length === 0 ? (
                <tr>
                  <td colSpan={effectiveRole === 'admin' ? 7 : 6} className="px-4 py-10 text-center text-slate-500">
                    Chưa có học sinh nào trong lớp {selectedClass?.name}. Admin có thể thêm từng học sinh hoặc nhập từ file Excel (.xls/.xlsx).
                  </td>
                </tr>
              ) : (
                classStudents.map((s, idx) => {
                  const isDupName = (duplicateNamesInClass.get(removeVietnameseTones(s.fullName)) || 0) > 1;
                  const isChecked = selectedStudentIds.includes(s.id);
                  return (
                    <tr key={s.id} className={isChecked ? 'bg-blue-50/50' : 'hover:bg-slate-50'}>
                      <td className="px-4 py-3 text-center text-slate-500 tabular-nums">{idx + 1}</td>
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-700">{s.studentCode}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        <div className="flex items-center gap-2.5">
                          {effectiveRole === 'admin' && (
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelectStudent(s.id)}
                              aria-label={`Chọn ${s.fullName}`}
                              className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer shrink-0"
                            />
                          )}
                          <span>{s.fullName}</span>
                          {isDupName && (
                            <span className="text-xs font-normal text-amber-700">
                              (Trùng tên — Mã {s.studentCode})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">
                        {formatDateDDMMYYYY(s.dateOfBirth) || '—'}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{s.className}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-xs font-semibold ${
                            s.status === 'active'
                              ? 'text-emerald-700'
                              : s.status === 'transferred'
                              ? 'text-amber-700'
                              : 'text-red-600'
                          }`}
                        >
                          {s.status === 'active'
                            ? 'Đang học'
                            : s.status === 'transferred'
                            ? 'Chuyển lớp/trường'
                            : 'Nghỉ học'}
                        </span>
                      </td>
                      {effectiveRole === 'admin' && (
                        <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditModal(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Sửa / Chuyển lớp
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Xóa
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

      {/* Add/Edit Student Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">
                {editingStudent ? 'Cập nhật / Chuyển lớp học sinh' : 'Thêm học sinh mới'}
              </h3>
              <button onClick={() => setModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveStudent} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Mã học sinh</label>
                <input
                  type="text"
                  value={formCode}
                  onChange={(e) => setFormCode(e.target.value)}
                  placeholder="Ví dụ: HS260001"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Họ và tên đầy đủ</label>
                <input
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Nguyễn Văn An"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Ngày tháng năm sinh</label>
                <DateInputWithDay
                  value={formDateOfBirth}
                  onChange={(e) => setFormDateOfBirth(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Lớp</label>
                  <select
                    value={formClassId}
                    onChange={(e) => setFormClassId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Trạng thái</label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as StudentStatus)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="active">Đang học</option>
                    <option value="transferred">Chuyển lớp/trường</option>
                    <option value="dropped">Nghỉ học</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white rounded-lg"
                >
                  Lưu học sinh
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Excel Student Import Preview Modal */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[88vh] flex flex-col shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  Xem trước danh sách học sinh nhập từ Excel ({validStudentsToImport.length} hợp lệ / {parsedRows.length} dòng)
                </h3>
              </div>
              <button onClick={() => setImportModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {importErrors.length > 0 && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    Các dòng không khớp lớp (không tự ý chuyển lớp khác):
                  </div>
                  {importErrors.slice(0, 8).map((err, i) => (
                    <div key={i}>{err}</div>
                  ))}
                  {importErrors.length > 8 && <div>...và {importErrors.length - 8} lỗi khác.</div>}
                </div>
              )}

              {sameNameWarnings.length > 0 && (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 space-y-1">
                  <div className="font-bold">Cảnh báo học sinh trùng tên trong cùng lớp (phân biệt bằng Mã HS):</div>
                  {sameNameWarnings.slice(0, 6).map((w, i) => (
                    <div key={i}>{w}</div>
                  ))}
                </div>
              )}

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                    <tr>
                      <th className="px-3 py-2">Dòng</th>
                      <th className="px-3 py-2">Mã HS</th>
                      <th className="px-3 py-2">Họ và tên</th>
                      <th className="px-3 py-2">Ngày sinh</th>
                      <th className="px-3 py-2">Lớp</th>
                      <th className="px-3 py-2">Trạng thái</th>
                      <th className="px-3 py-2">Kiểm tra</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedRows.slice(0, 100).map((r) => (
                      <tr key={r.rowIndex} className={r.error ? 'bg-red-50' : ''}>
                        <td className="px-3 py-2 tabular-nums">{r.rowIndex}</td>
                        <td className="px-3 py-2 font-mono">{r.studentCode}</td>
                        <td className="px-3 py-2 font-semibold">{r.fullName}</td>
                        <td className="px-3 py-2 font-mono">{formatDateDDMMYYYY(r.dateOfBirth) || '—'}</td>
                        <td className="px-3 py-2">{r.className}</td>
                        <td className="px-3 py-2">{r.status}</td>
                        <td className="px-3 py-2">
                          {r.error ? (
                            <span className="text-red-600 font-semibold">{r.error}</span>
                          ) : r.hasSameNameInClass ? (
                            <span className="text-amber-700">Trùng tên (dùng mã phân biệt)</span>
                          ) : (
                            <span className="text-emerald-700">Hợp lệ</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 bg-white"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={importing || validStudentsToImport.length === 0}
                onClick={handleConfirmImport}
                className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg"
              >
                {importing ? 'Đang lưu...' : `Xác nhận nhập ${validStudentsToImport.length} học sinh`}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Xác nhận xóa học sinh"
        message={`Bạn có chắc chắn muốn xóa học sinh "${deleteTarget?.fullName}" (Mã ${deleteTarget?.studentCode}) khỏi danh sách lớp ${deleteTarget?.className}?`}
        confirmLabel="Xóa học sinh"
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={bulkDeleteConfirmOpen}
        title="Xác nhận xóa hàng loạt học sinh"
        message={`Bạn có chắc chắn muốn xóa ${selectedVisibleIds.length} học sinh đã chọn khỏi lớp ${selectedClass?.name || ''}? Các học sinh đã xóa vẫn có thể khôi phục trong Cài đặt hệ thống.`}
        confirmLabel={bulkDeleting ? 'Đang xóa...' : `Xóa ${selectedVisibleIds.length} học sinh`}
        onConfirm={handleConfirmBulkDelete}
        onCancel={() => !bulkDeleting && setBulkDeleteConfirmOpen(false)}
      />

      <ClearClassDataModal
        open={clearClassesModalOpen}
        initialSelectedClassIds={effectiveClassId ? [effectiveClassId] : []}
        onClose={() => setClearClassesModalOpen(false)}
      />
    </div>
  );
}
