import ExcelJS from 'exceljs';
import {
  Activity,
  ActivityParticipation,
  CleaningRecord,
  CompetitionWeek,
  GradeLevel,
  SchoolClass,
  SettingPublic,
  Student,
  ViolationRecord,
  WeeklyResult,
} from '../types';
import {
  buildDuplicateStudentNameKeys,
  formatDateDDMMYYYY,
  formatStudentNameWithDobIfDuplicate,
  getShortDayLabelVN,
} from '../utils/vietnamese';

const FONT_NAME = 'Times New Roman';

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF334155' } },
  left: { style: 'thin', color: { argb: 'FF334155' } },
  bottom: { style: 'thin', color: { argb: 'FF334155' } },
  right: { style: 'thin', color: { argb: 'FF334155' } },
};

function applyStandardHeader(
  sheet: ExcelJS.Worksheet,
  settings: SettingPublic,
  title: string,
  subtitle: string,
  colCount: number
) {
  sheet.pageSetup = {
    paperSize: 9, // A4
    orientation: colCount > 8 ? 'landscape' : 'portrait',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
  };

  sheet.mergeCells(1, 1, 1, colCount);
  const r1 = sheet.getCell(1, 1);
  r1.value = `${settings.schoolName} — ${settings.managingUnit}`;
  r1.font = { name: FONT_NAME, size: 12, bold: true, color: { argb: 'FF1E3A8A' } };
  r1.alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.getRow(1).height = 22;

  sheet.mergeCells(2, 1, 2, colCount);
  const r2 = sheet.getCell(2, 1);
  r2.value = title.toUpperCase();
  r2.font = { name: FONT_NAME, size: 14, bold: true, color: { argb: 'FF0F172A' } };
  r2.alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.getRow(2).height = 26;

  sheet.mergeCells(3, 1, 3, colCount);
  const r3 = sheet.getCell(3, 1);
  r3.value = subtitle;
  r3.font = { name: FONT_NAME, size: 11, italic: true, color: { argb: 'FF475569' } };
  r3.alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.getRow(3).height = 20;

  sheet.getRow(4).height = 10;
}

function styleTableHeaderRow(row: ExcelJS.Row) {
  row.height = 28;
  row.eachCell((cell) => {
    cell.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: 'FF0F172A' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFDBEAFE' },
    };
    cell.border = THIN_BORDER;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
}

function styleDataRow(row: ExcelJS.Row, numericCols: number[] = [], centerCols: number[] = [1]) {
  row.height = 22;
  row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    cell.font = { name: FONT_NAME, size: 11, color: { argb: 'FF0F172A' } };
    cell.border = THIN_BORDER;
    const isNum = numericCols.includes(colNumber);
    const isCenter = centerCols.includes(colNumber);
    cell.alignment = {
      horizontal: isCenter ? 'center' : isNum ? 'right' : 'left',
      vertical: 'middle',
      wrapText: true,
    };
  });
}

export async function downloadWorkbook(workbook: ExcelJS.Workbook, fileName: string) {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * 1-5: Export violation list (daily, weekly, monthly, per class, or per student)
 */
export function buildViolationsWorkbook(params: {
  settings: SettingPublic;
  title: string;
  periodLabel: string;
  violations: ViolationRecord[];
  weeks: CompetitionWeek[];
  students?: Student[];
}): ExcelJS.Workbook {
  const { settings, title, periodLabel, violations, weeks, students = [] } = params;
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Vi phạm');

  const headers = [
    'STT',
    'Ngày',
    'Buổi',
    'Tuần',
    'Lớp',
    'Mã HS',
    'Họ và tên',
    'Nội dung vi phạm',
    'Số lượt',
    'Điểm trừ',
    'Ghi chú',
  ];

  applyStandardHeader(sheet, settings, title, `Thời gian: ${periodLabel}`, headers.length);
  const headerRow = sheet.getRow(5);
  headerRow.values = headers;
  styleTableHeaderRow(headerRow);

  const sorted = [...violations].sort(
    (a, b) => a.date.localeCompare(b.date) || a.className.localeCompare(b.className)
  );

  const studentById = new Map<string, Student>();
  const studentsByClassId = new Map<string, Student[]>();
  for (const s of students) {
    if (s.deleted) continue;
    studentById.set(s.id, s);
    const list = studentsByClassId.get(s.classId) || [];
    list.push(s);
    studentsByClassId.set(s.classId, list);
  }
  const dupKeysByClassId = new Map<string, Set<string>>();
  for (const [cid, list] of studentsByClassId.entries()) {
    dupKeysByClassId.set(cid, buildDuplicateStudentNameKeys(list));
  }

  // Merge same-date + same-class + same-student + same-violation across morning/afternoon sessions
  interface ExportRowGroup {
    date: string;
    sessions: Set<string>;
    weekId: string;
    classId: string;
    className: string;
    studentId?: string;
    studentCode: string;
    studentName: string;
    violationTypeName: string;
    count: number;
    totalPoints: number;
    notes: string[];
  }
  const groupedMap = new Map<string, ExportRowGroup>();
  for (const v of sorted) {
    const stuKey = v.studentId || `${v.classId}__${v.studentName.trim().toLowerCase()}`;
    const vtKey = v.violationTypeId || v.violationTypeName.trim().toLowerCase();
    const key = `${v.date}__${v.classId}__${stuKey}__${vtKey}`;
    const sessLabel = v.session === 'morning' ? 'Sáng' : 'Chiều';
    const existing = groupedMap.get(key);
    if (existing) {
      existing.sessions.add(sessLabel);
      existing.count += v.count || 1;
      existing.totalPoints += v.totalPoints || 0;
      if (v.notes && !existing.notes.includes(v.notes)) existing.notes.push(v.notes);
    } else {
      groupedMap.set(key, {
        date: v.date,
        sessions: new Set([sessLabel]),
        weekId: v.weekId,
        classId: v.classId,
        className: v.className,
        studentId: v.studentId,
        studentCode: v.studentCode || '',
        studentName: v.studentName,
        violationTypeName: v.violationTypeName,
        count: v.count || 1,
        totalPoints: v.totalPoints || 0,
        notes: v.notes ? [v.notes] : [],
      });
    }
  }

  const exportRows = Array.from(groupedMap.values());
  let totalCount = 0;
  let totalPoints = 0;

  exportRows.forEach((g, idx) => {
    const wk = weeks.find((w) => w.id === g.weekId);
    totalCount += g.count;
    totalPoints += g.totalPoints;
    const sessionOrder = ['Sáng', 'Chiều'].filter((s) => g.sessions.has(s));
    const stu = g.studentId ? studentById.get(g.studentId) : undefined;
    const dupKeys = dupKeysByClassId.get(g.classId) || new Set<string>();
    const formattedName = formatStudentNameWithDobIfDuplicate(stu, g.studentName, dupKeys);
    const displayName = g.count > 1 ? `${formattedName}-${g.count}` : formattedName;
    const row = sheet.getRow(6 + idx);
    row.values = [
      idx + 1,
      formatDateDDMMYYYY(g.date),
      sessionOrder.join(', '),
      wk ? wk.name : g.weekId,
      g.className,
      g.studentCode,
      displayName,
      g.violationTypeName,
      g.count,
      g.totalPoints,
      g.notes.join('; '),
    ];
    styleDataRow(row, [9, 10], [1, 2, 3, 4, 5, 6, 9, 10]);
  });

  // Total row
  const totalRow = sheet.getRow(6 + exportRows.length);
  totalRow.values = ['TỔNG CỘNG', '', '', '', '', '', `${exportRows.length} bản ghi`, '', totalCount, totalPoints, ''];
  sheet.mergeCells(totalRow.number, 1, totalRow.number, 6);
  totalRow.height = 24;
  totalRow.eachCell({ includeEmpty: true }, (cell, col) => {
    cell.font = { name: FONT_NAME, size: 11, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    cell.border = THIN_BORDER;
    cell.alignment = {
      horizontal: col === 1 || col === 9 || col === 10 ? 'center' : 'left',
      vertical: 'middle',
    };
  });

  sheet.columns = [
    { width: 6 },
    { width: 13 },
    { width: 8 },
    { width: 12 },
    { width: 9 },
    { width: 12 },
    { width: 24 },
    { width: 24 },
    { width: 9 },
    { width: 11 },
    { width: 24 },
  ];

  return wb;
}

export async function exportViolationsExcel(params: {
  settings: SettingPublic;
  title: string;
  periodLabel: string;
  violations: ViolationRecord[];
  weeks: CompetitionWeek[];
  students?: Student[];
  fileName: string;
}) {
  const wb = buildViolationsWorkbook(params);
  await downloadWorkbook(wb, params.fileName);
}

/**
 * 6: Export Weekly Summary Table (Bảng tổng kết thi đua tuần cho buổi chào cờ)
 */
export function buildWeeklySummaryWorkbook(params: {
  settings: SettingPublic;
  week: CompetitionWeek;
  groupedResults: Record<GradeLevel, WeeklyResult[]>;
}): ExcelJS.Workbook {
  const { settings, week, groupedResults } = params;
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet(week.name.slice(0, 30));

  const days = week.activeDays || [];
  const dayHeaders = days.map((d) => `${getShortDayLabelVN(d)}\n(${formatDateDDMMYYYY(d).slice(0, 5)})`);

  const hasMovementCol = (['10', '11', '12'] as GradeLevel[]).some((g) =>
    (groupedResults[g] || []).some((r) => (r.movementScore ?? 0) !== 0)
  );

  const headers = [
    'STT',
    'Lớp',
    'Sĩ số',
    'Điểm khởi đầu',
    ...dayHeaders,
    'Sổ đầu bài',
    'Vệ sinh',
    'Bồn hoa',
    'LĐ tình nguyện',
    ...(hasMovementCol ? ['Phong trào'] : []),
    'Chủ điểm',
    'Điều chỉnh khác',
    'Tổng điểm',
    'Hạng',
    'Ghi chú',
  ];

  applyStandardHeader(
    sheet,
    settings,
    `BẢNG TỔNG KẾT THI ĐUA ${week.name}`,
    `Thời gian: ${formatDateDDMMYYYY(week.startDate)} – ${formatDateDDMMYYYY(week.endDate)} | Chủ điểm: ${week.themeName || 'Không'}`,
    headers.length
  );

  let rowIdx = 5;
  const grades: GradeLevel[] = ['10', '11', '12'];

  for (const grade of grades) {
    sheet.mergeCells(rowIdx, 1, rowIdx, headers.length);
    const gradeBanner = sheet.getCell(rowIdx, 1);
    gradeBanner.value = `KHỐI ${grade}`;
    gradeBanner.font = { name: FONT_NAME, size: 12, bold: true, color: { argb: 'FF1E3A8A' } };
    gradeBanner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
    gradeBanner.alignment = { horizontal: 'left', vertical: 'middle' };
    sheet.getRow(rowIdx).height = 24;
    rowIdx += 1;

    const hRow = sheet.getRow(rowIdx);
    hRow.values = headers;
    styleTableHeaderRow(hRow);
    rowIdx += 1;

    const rows = groupedResults[grade] || [];
    rows.forEach((r, idx) => {
      const dayCols = days.map((d) => r.dayScores?.[d] ?? 0);
      const note = r.isTopOfGrade
        ? 'Nhất khối'
        : r.needsLaborPenalty
        ? 'Lao động phạt'
        : '';
      const values = [
        idx + 1,
        r.className,
        r.studentCount ?? 0,
        r.startScore,
        ...dayCols,
        r.lessonPenalty ?? 0,
        r.weekendCleaningScore ?? 0,
        r.flowerbedScore ?? 0,
        r.volunteerScore ?? 0,
        ...(hasMovementCol ? [r.movementScore ?? 0] : []),
        r.themeScore ?? 0,
        r.otherScore ?? 0,
        r.totalScore,
        r.rank,
        note,
      ];
      const dRow = sheet.getRow(rowIdx);
      dRow.values = values;
      const numericIndices: number[] = [];
      for (let c = 3; c < headers.length; c += 1) {
        numericIndices.push(c);
      }
      styleDataRow(dRow, numericIndices, [1, 2, ...numericIndices]);

      if (r.needsLaborPenalty) {
        dRow.eachCell((cell) => {
          cell.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: 'FFDC2626' } };
        });
      } else if (r.isTopOfGrade) {
        dRow.eachCell((cell) => {
          cell.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: 'FF15803D' } };
        });
      }
      rowIdx += 1;
    });

    rowIdx += 1;
  }

  sheet.columns = headers.map((_, idx) => {
    if (idx === 0) return { width: 5 };
    if (idx === 1) return { width: 8 };
    if (idx === headers.length - 1) return { width: 15 };
    if (idx === headers.length - 2) return { width: 7 };
    if (idx === headers.length - 3) return { width: 11 };
    return { width: 10 };
  });

  return wb;
}

export async function exportWeeklySummaryExcel(params: {
  settings: SettingPublic;
  week: CompetitionWeek;
  groupedResults: Record<GradeLevel, WeeklyResult[]>;
  fileName: string;
}) {
  const wb = buildWeeklySummaryWorkbook(params);
  await downloadWorkbook(wb, params.fileName);
}

/**
 * 7 & 10: Export Semester / Whole-school multi-week emulation summary
 */
export function buildSemesterSummaryWorkbook(params: {
  settings: SettingPublic;
  title: string;
  periodLabel: string;
  classes: SchoolClass[];
  weeks: CompetitionWeek[];
  results: WeeklyResult[];
}): ExcelJS.Workbook {
  const { settings, title, periodLabel, classes, weeks, results } = params;
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Tổng hợp thi đua');

  const sortedWeeks = [...weeks].sort((a, b) => a.weekNumber - b.weekNumber);
  const headers = [
    'STT',
    'Lớp',
    'Khối',
    'Sĩ số',
    ...sortedWeeks.map((w) => w.name),
    'Điểm TB',
    'Số lần Nhất tuần',
    'Số lần <150đ',
  ];

  applyStandardHeader(sheet, settings, title, `Thời gian: ${periodLabel}`, headers.length);
  const hRow = sheet.getRow(5);
  hRow.values = headers;
  styleTableHeaderRow(hRow);

  classes.forEach((cls, idx) => {
    const clsResults = sortedWeeks.map((w) =>
      results.find((r) => r.weekId === w.id && r.classId === cls.id)
    );
    const validScores = clsResults.filter((r): r is WeeklyResult => Boolean(r));
    const avg =
      validScores.length > 0
        ? Number((validScores.reduce((acc, r) => acc + r.totalScore, 0) / validScores.length).toFixed(1))
        : 0;
    const topCount = validScores.filter((r) => r.isTopOfGrade || r.rank === 1).length;
    const lowCount = validScores.filter((r) => r.totalScore < (settings.warningThreshold ?? 150)).length;

    const row = sheet.getRow(6 + idx);
    row.values = [
      idx + 1,
      cls.name,
      `Khối ${cls.grade}`,
      cls.studentCount,
      ...clsResults.map((r) => (r ? r.totalScore : '')),
      avg,
      topCount,
      lowCount,
    ];
    const numCols = Array.from({ length: headers.length - 3 }, (_, i) => i + 4);
    styleDataRow(row, numCols, [1, 2, 3, ...numCols]);
  });

  sheet.columns = headers.map((_, idx) => {
    if (idx === 0) return { width: 6 };
    if (idx === 1 || idx === 2 || idx === 3) return { width: 9 };
    return { width: 11 };
  });

  return wb;
}

export async function exportSemesterSummaryExcel(params: {
  settings: SettingPublic;
  title: string;
  periodLabel: string;
  classes: SchoolClass[];
  weeks: CompetitionWeek[];
  results: WeeklyResult[];
  fileName: string;
}) {
  const wb = buildSemesterSummaryWorkbook(params);
  await downloadWorkbook(wb, params.fileName);
}

/**
 * 8: Export Cleaning & Flowerbed summary
 */
export function buildCleaningWorkbook(params: {
  settings: SettingPublic;
  periodLabel: string;
  records: CleaningRecord[];
  weeks: CompetitionWeek[];
}): ExcelJS.Workbook {
  const { settings, periodLabel, records, weeks } = params;
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Vệ sinh - Bồn hoa');

  const categoryLabels: Record<string, string> = {
    classroom: 'Vệ sinh lớp học hằng ngày',
    weekend_cleaning: 'Vệ sinh cuối tuần',
    flowerbed: 'Làm cỏ, vệ sinh bồn hoa',
    volunteer_labor: 'Lao động Tình nguyện',
    hallway: 'Vệ sinh hành lang',
    assigned_area: 'Khu vực phân công',
    campus_landscape: 'Cảnh quan trường học',
  };
  const statusLabels: Record<string, string> = {
    ensured: 'Đảm bảo',
    not_ensured: 'Chưa đảm bảo',
    not_checked: 'Chưa kiểm tra',
  };

  const headers = ['STT', 'Ngày', 'Tuần', 'Lớp', 'Nội dung kiểm tra', 'Kết quả', 'Điểm', 'Người kiểm tra', 'Nhận xét'];
  applyStandardHeader(sheet, settings, 'BẢNG THỐNG KÊ VỆ SINH TRƯỜNG LỚP VÀ BỒN HOA', `Thời gian: ${periodLabel}`, headers.length);
  const hRow = sheet.getRow(5);
  hRow.values = headers;
  styleTableHeaderRow(hRow);

  records.forEach((r, idx) => {
    const wk = weeks.find((w) => w.id === r.weekId);
    const row = sheet.getRow(6 + idx);
    row.values = [
      idx + 1,
      formatDateDDMMYYYY(r.date),
      wk ? wk.name : r.weekId,
      r.className,
      categoryLabels[r.category] || r.category,
      statusLabels[r.status] || r.status,
      r.points,
      r.inspectorName || '',
      r.notes || '',
    ];
    styleDataRow(row, [7], [1, 2, 3, 4, 7]);
  });

  sheet.columns = [
    { width: 6 },
    { width: 13 },
    { width: 12 },
    { width: 9 },
    { width: 24 },
    { width: 16 },
    { width: 10 },
    { width: 20 },
    { width: 26 },
  ];

  return wb;
}

export async function exportCleaningExcel(params: {
  settings: SettingPublic;
  periodLabel: string;
  records: CleaningRecord[];
  weeks: CompetitionWeek[];
  fileName: string;
}) {
  const wb = buildCleaningWorkbook(params);
  await downloadWorkbook(wb, params.fileName);
}

/**
 * 9: Export Activities & Movements summary
 */
export function buildActivitiesWorkbook(params: {
  settings: SettingPublic;
  periodLabel: string;
  activities: Activity[];
  participations: ActivityParticipation[];
}): ExcelJS.Workbook {
  const { settings, periodLabel, activities, participations } = params;
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Phong trào hội thi');

  const headers = [
    'STT',
    'Tên phong trào / Hội thi',
    'Đơn vị tổ chức',
    'Lớp',
    'Số HS tham gia',
    'Tỷ lệ (%)',
    'Thành tích / Kết quả',
    'Điểm thi đua',
    'Ghi chú',
  ];

  applyStandardHeader(sheet, settings, 'THỐNG KÊ THAM GIA PHONG TRÀO VÀ HỘI THI', `Thời gian: ${periodLabel}`, headers.length);
  const hRow = sheet.getRow(5);
  hRow.values = headers;
  styleTableHeaderRow(hRow);

  const orgMap: Record<string, string> = {
    school: 'Nhà trường',
    youth_union: 'Đoàn trường',
    commune_union: 'Đoàn xã',
    coordinated: 'Phối hợp tổ chức',
  };

  participations.forEach((p, idx) => {
    const act = activities.find((a) => a.id === p.activityId);
    const row = sheet.getRow(6 + idx);
    row.values = [
      idx + 1,
      act ? act.name : p.activityId,
      act ? orgMap[act.organizer] || act.organizerLabel || '' : '',
      p.className,
      p.studentCount,
      p.participationRate,
      p.achievement || p.result || (p.participated ? 'Tham gia' : 'Không tham gia'),
      p.points,
      p.notes || '',
    ];
    styleDataRow(row, [5, 6, 8], [1, 4, 5, 6, 8]);
  });

  sheet.columns = [
    { width: 6 },
    { width: 28 },
    { width: 18 },
    { width: 9 },
    { width: 14 },
    { width: 11 },
    { width: 22 },
    { width: 13 },
    { width: 22 },
  ];

  return wb;
}

export async function exportActivitiesExcel(params: {
  settings: SettingPublic;
  periodLabel: string;
  activities: Activity[];
  participations: ActivityParticipation[];
  fileName: string;
}) {
  const wb = buildActivitiesWorkbook(params);
  await downloadWorkbook(wb, params.fileName);
}

/**
 * Helper: Export Student Roster Excel
 */
export async function exportStudentsExcel(params: {
  settings: SettingPublic;
  students: Student[];
  title: string;
  fileName: string;
}) {
  const { settings, students, title, fileName } = params;
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Danh sách học sinh');
  const headers = ['STT', 'Mã học sinh', 'Họ và tên', 'Ngày sinh', 'Lớp', 'Khối', 'Trạng thái'];
  applyStandardHeader(sheet, settings, title, `Năm học: ${settings.currentSchoolYearLabel || '2026 - 2027'}`, headers.length);
  const hRow = sheet.getRow(5);
  hRow.values = headers;
  styleTableHeaderRow(hRow);

  const statusMap: Record<string, string> = {
    active: 'Đang học',
    transferred: 'Chuyển lớp/Chuyển trường',
    dropped: 'Nghỉ học',
  };

  students.forEach((s, idx) => {
    const row = sheet.getRow(6 + idx);
    row.values = [
      idx + 1,
      s.studentCode,
      s.fullName,
      formatDateDDMMYYYY(s.dateOfBirth) || '',
      s.className,
      `Khối ${s.grade}`,
      statusMap[s.status] || s.status,
    ];
    styleDataRow(row, [], [1, 2, 4, 5, 6]);
  });

  sheet.columns = [
    { width: 6 },
    { width: 15 },
    { width: 28 },
    { width: 14 },
    { width: 10 },
    { width: 10 },
    { width: 22 },
  ];
  await downloadWorkbook(wb, fileName);
}

/**
 * Helper: Download clean Excel template for importing historical Weeks 01–14 Scores & Ranks
 */
export async function exportHistoricalTemplateExcel(params: {
  settings: SettingPublic;
  classes: SchoolClass[];
  maxWeek?: number;
}) {
  const { settings, classes, maxWeek = 14 } = params;
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Tong_hop_Tuan_1_14');

  const weekCols: string[] = [];
  for (let w = 1; w <= maxWeek; w += 1) {
    weekCols.push(`T${w} Điểm`, `T${w} Hạng`);
  }
  const headers = ['STT', 'Lớp', 'Khối', ...weekCols];

  applyStandardHeader(
    sheet,
    settings,
    `MẪU ĐỒNG BỘ ĐIỂM SỐ VÀ HẠNG THI ĐUA (TUẦN 01 – TUẦN ${String(maxWeek).padStart(2, '0')})`,
    'Hướng dẫn: Nhập điểm tổng và hạng từng tuần của mỗi lớp vào các cột tương ứng (có thể bỏ trống tuần chưa có), sau đó tải file lên mục Nhập dữ liệu lịch sử.',
    headers.length
  );

  const hRow = sheet.getRow(5);
  hRow.values = headers;
  styleTableHeaderRow(hRow);

  classes.forEach((cls, idx) => {
    const row = sheet.getRow(6 + idx);
    row.values = [
      idx + 1,
      cls.name,
      `Khối ${cls.grade}`,
      ...weekCols.map(() => ''),
    ];
    const numCols = Array.from({ length: weekCols.length }, (_, i) => i + 4);
    styleDataRow(row, numCols, [1, 2, 3, ...numCols]);
  });

  sheet.columns = headers.map((_, idx) => {
    if (idx === 0) return { width: 6 };
    if (idx === 1) return { width: 10 };
    if (idx === 2) return { width: 10 };
    return { width: 10 };
  });

  await downloadWorkbook(wb, `Mau_dong_bo_diem_hang_Tuan_01_${String(maxWeek).padStart(2, '0')}.xlsx`);
}

