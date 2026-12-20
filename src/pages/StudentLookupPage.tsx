import React, { useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet, Search, User } from 'lucide-react';
import { AccessGate } from '../components/AccessGate';
import { DateInputWithDay } from '../components/DateInputWithDay';
import { useApp } from '../contexts/AppContext';
import { exportViolationsExcel } from '../services/excelExport';
import { GradeLevel, Student } from '../types';
import { formatDateDDMMYYYY, matchesVietnameseSearch } from '../utils/vietnamese';

export function StudentLookupPage() {
  const {
    effectiveRole,
    assignedClassIds,
    classes,
    students,
    violations,
    weeks,
    settings,
    ensureHistoricalLoaded,
  } = useApp();

  useEffect(() => {
    void ensureHistoricalLoaded();
  }, [ensureHistoricalLoaded]);

  const isAdmin = effectiveRole === 'admin';
  const [gradeFilter, setGradeFilter] = useState<'all' | GradeLevel>('all');
  const [classFilter, setClassFilter] = useState('all');
  const [queryText, setQueryText] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  if (effectiveRole === 'public') {
    return (
      <AccessGate
        title="Tra cứu học sinh là dữ liệu nội bộ"
        description="Thông tin chi tiết vi phạm cá nhân của học sinh được bảo mật. Vui lòng đăng nhập bằng tài khoản Quản trị viên hoặc Giáo viên chủ nhiệm."
      />
    );
  }

  const scopedClasses = useMemo(
    () =>
      (isAdmin ? classes : classes.filter((c) => assignedClassIds.includes(c.id))).filter(
        (c) => gradeFilter === 'all' || c.grade === gradeFilter
      ),
    [classes, isAdmin, assignedClassIds, gradeFilter]
  );

  const matchedStudents = useMemo(() => {
    return students
      .filter((s) => !s.deleted)
      .filter((s) => isAdmin || assignedClassIds.includes(s.classId))
      .filter((s) => gradeFilter === 'all' || s.grade === gradeFilter)
      .filter((s) => classFilter === 'all' || s.classId === classFilter)
      .filter((s) => matchesVietnameseSearch(`${s.fullName} ${s.studentCode} ${s.className}`, queryText))
      .sort((a, b) => a.className.localeCompare(b.className) || a.fullName.localeCompare(b.fullName, 'vi'))
      .slice(0, 80);
  }, [students, isAdmin, assignedClassIds, gradeFilter, classFilter, queryText]);

  const studentViolations = useMemo(() => {
    if (!selectedStudent) return [];
    return violations
      .filter((v) => !v.deleted)
      .filter(
        (v) =>
          v.studentId === selectedStudent.id ||
          (v.classId === selectedStudent.classId && v.studentName === selectedStudent.fullName)
      )
      .filter((v) => !fromDate || v.date >= fromDate)
      .filter((v) => !toDate || v.date <= toDate)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [selectedStudent, violations, fromDate, toDate]);

  const stats = useMemo(() => {
    const totalCount = studentViolations.reduce((a, v) => a + v.count, 0);
    const excused = studentViolations
      .filter((v) => v.violationTypeId === 'vt_vang_p' || v.violationTypeName.includes('(P)'))
      .reduce((a, v) => a + v.count, 0);
    const unexcused = studentViolations
      .filter((v) => v.violationTypeId === 'vt_vang_k' || v.violationTypeName.includes('(K)'))
      .reduce((a, v) => a + v.count, 0);
    const late = studentViolations
      .filter((v) => v.violationTypeId === 'vt_di_tre' || v.violationTypeName.toLowerCase().includes('trễ'))
      .reduce((a, v) => a + v.count, 0);
    const other = Math.max(0, totalCount - excused - unexcused - late);
    const totalPoints = studentViolations.reduce((a, v) => a + v.totalPoints, 0);
    return { totalCount, excused, unexcused, late, other, totalPoints };
  }, [studentViolations]);

  const handleExportStudentExcel = async () => {
    if (!selectedStudent) return;
    const period =
      fromDate || toDate
        ? `Từ ${fromDate ? formatDateDDMMYYYY(fromDate) : 'đầu'} đến ${toDate ? formatDateDDMMYYYY(toDate) : 'nay'}`
        : 'Toàn bộ thời gian';
    await exportViolationsExcel({
      settings,
      title: `PHIẾU THEO DÕI NỀ NẾP HỌC SINH: ${selectedStudent.fullName} (${selectedStudent.className})`,
      periodLabel: period,
      violations: studentViolations,
      weeks,
      students,
      fileName: `Vi_pham_${selectedStudent.studentCode}_${selectedStudent.className}.xlsx`,
    });
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Tra cứu hồ sơ nề nếp học sinh</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Tìm theo họ tên (có dấu hoặc không dấu), mã học sinh, lớp hoặc khối để xem lịch sử vi phạm và xuất Excel.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <select
            value={gradeFilter}
            onChange={(e) => {
              setGradeFilter(e.target.value as 'all' | GradeLevel);
              setClassFilter('all');
            }}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">Tất cả khối</option>
            <option value="10">Khối 10</option>
            <option value="11">Khối 11</option>
            <option value="12">Khối 12</option>
          </select>

          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">Tất cả lớp</option>
            {scopedClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <div className="sm:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Nhập họ và tên hoặc mã học sinh..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Student list */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-700">
            Kết quả tìm kiếm ({matchedStudents.length})
          </div>
          <div className="max-h-[540px] overflow-y-auto divide-y divide-slate-100">
            {matchedStudents.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Không tìm thấy học sinh phù hợp.
              </div>
            ) : (
              matchedStudents.map((stu) => {
                const active = selectedStudent?.id === stu.id;
                return (
                  <button
                    key={stu.id}
                    type="button"
                    onClick={() => setSelectedStudent(stu)}
                    className={`w-full px-4 py-3 text-left flex items-center justify-between transition-colors ${
                      active ? 'bg-blue-50 text-blue-900' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="text-sm font-bold">{stu.fullName}</div>
                      <div className="text-xs text-slate-500 font-mono">
                        {stu.className} · {stu.studentCode}
                        {stu.dateOfBirth ? ` · ${formatDateDDMMYYYY(stu.dateOfBirth)}` : ''}
                      </div>
                    </div>
                    <User className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Selected Student Detail */}
        <div className="lg:col-span-2 space-y-4">
          {!selectedStudent ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Chọn một học sinh ở danh sách bên trái để xem chi tiết vi phạm và thống kê chuyên cần.
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">{selectedStudent.fullName}</h3>
                  <div className="text-xs text-slate-500 font-mono mt-0.5">
                    Lớp {selectedStudent.className} · Mã HS: {selectedStudent.studentCode}
                    {selectedStudent.dateOfBirth
                      ? ` · Ngày sinh: ${formatDateDDMMYYYY(selectedStudent.dateOfBirth)}`
                      : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleExportStudentExcel}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  Xuất Excel học sinh
                </button>
              </div>

              {/* Date Range Filter */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Từ ngày</label>
                  <DateInputWithDay
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Đến ngày</label>
                  <DateInputWithDay
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Stats Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-center">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500">Tổng lượt</div>
                  <div className="text-lg font-mono font-bold text-slate-900 tabular-nums">{stats.totalCount}</div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500">Vắng (P)</div>
                  <div className="text-lg font-mono font-bold text-blue-700 tabular-nums">{stats.excused}</div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500">Vắng (K)</div>
                  <div className="text-lg font-mono font-bold text-red-600 tabular-nums">{stats.unexcused}</div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500">Đi trễ</div>
                  <div className="text-lg font-mono font-bold text-amber-600 tabular-nums">{stats.late}</div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500">Lỗi khác</div>
                  <div className="text-lg font-mono font-bold text-slate-800 tabular-nums">{stats.other}</div>
                </div>
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg">
                  <div className="text-[11px] text-red-700">Tổng điểm trừ</div>
                  <div className="text-lg font-mono font-bold text-red-700 tabular-nums">{stats.totalPoints}</div>
                </div>
              </div>

              {/* History Table */}
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                    <tr>
                      <th className="px-3 py-2.5">Ngày</th>
                      <th className="px-3 py-2.5">Tuần</th>
                      <th className="px-3 py-2.5">Nội dung vi phạm</th>
                      <th className="px-3 py-2.5 text-right">Số lượt</th>
                      <th className="px-3 py-2.5 text-right">Điểm trừ</th>
                      <th className="px-3 py-2.5">Ghi chú</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {studentViolations.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                          Học sinh chưa có bản ghi vi phạm nào trong khoảng thời gian đã chọn.
                        </td>
                      </tr>
                    ) : (
                      studentViolations.map((v) => {
                        const wk = weeks.find((w) => w.id === v.weekId);
                        const isWeeklySummaryOnly =
                          (v.notes || '').includes('Tổng hợp tuần') ||
                          (v.notes || '').includes('không có ngày/buổi');
                        return (
                          <tr key={v.id}>
                            <td className="px-3 py-2 font-mono">
                              {isWeeklySummaryOnly ? 'Tổng hợp tuần' : formatDateDDMMYYYY(v.date)}
                            </td>
                            <td className="px-3 py-2">{wk?.name || v.weekId}</td>
                            <td className="px-3 py-2 font-medium">
                              {v.violationTypeName}
                              {v.needsConfirmation && (
                                <span className="ml-1.5 px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded text-[10px] font-semibold">
                                  Chờ xác nhận
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">{v.count}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-red-600 tabular-nums">
                              {v.totalPoints}
                            </td>
                            <td className="px-3 py-2 text-slate-600">{v.notes || '—'}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
