import * as XLSX from 'xlsx';
import {
  CompetitionWeek,
  GradeLevel,
  SchoolClass,
  Student,
  StudentStatus,
  Teacher,
  ViolationRecord,
  WeeklyResult,
} from '../types';
import {
  buildCompetitionWeekDays,
  makeSafeId,
  parseDDMMYYYYToISO,
  removeVietnameseTones,
} from '../utils/vietnamese';

export interface ParsedStudentRow {
  rowIndex: number;
  studentCode: string;
  fullName: string;
  dateOfBirth?: string;
  className: string;
  classId: string;
  grade: GradeLevel;
  status: StudentStatus;
  error?: string;
  isDuplicateCode?: boolean;
  hasSameNameInClass?: boolean;
}

function parseStudentDateOfBirth(rawCell: unknown): string | undefined {
  if (rawCell === null || rawCell === undefined || rawCell === '') return undefined;

  if (typeof rawCell === 'number' && rawCell > 1000 && rawCell < 100000) {
    const parsed = XLSX.SSF.parse_date_code(rawCell);
    if (parsed && parsed.y >= 1990 && parsed.y <= 2030) {
      const y = String(parsed.y).padStart(4, '0');
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }

  if (rawCell instanceof Date && !Number.isNaN(rawCell.getTime())) {
    const y = rawCell.getFullYear();
    const m = String(rawCell.getMonth() + 1).padStart(2, '0');
    const d = String(rawCell.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const str = String(rawCell).trim();
  if (!str) return undefined;

  const isoMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  const vnIso = parseDDMMYYYYToISO(str);
  if (vnIso) return vnIso;

  return str.slice(0, 20);
}

export function parseStudentExcelFile(
  buffer: ArrayBuffer,
  classes: SchoolClass[],
  existingStudents: Student[],
  schoolYearId: string
): {
  rows: ParsedStudentRow[];
  validStudents: Student[];
  errors: string[];
  sameNameWarnings: string[];
} {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    return { rows: [], validStudents: [], errors: ['File Excel không có sheet dữ liệu.'], sameNameWarnings: [] };
  }

  const sheet = wb.Sheets[firstSheetName];
  const rawMatrix = XLSX.utils.sheet_to_json<(string | number | null)[]>(sheet, { header: 1, defval: '' });

  // Locate header row dynamically
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(15, rawMatrix.length); i += 1) {
    const joined = rawMatrix[i].map((c) => removeVietnameseTones(String(c))).join(' ');
    if (joined.includes('ho') && (joined.includes('ten') || joined.includes('lop'))) {
      headerRowIdx = i;
      break;
    }
  }

  const headers = rawMatrix[headerRowIdx].map((h) => removeVietnameseTones(String(h)));
  const colCode = headers.findIndex((h) => h.includes('ma'));
  const colName = headers.findIndex((h) => h.includes('ho va ten') || h.includes('ho ten') || h === 'ten');
  const colLast = headers.findIndex((h) => h === 'ho' || h === 'ho dem');
  const colFirst = headers.findIndex((h) => h === 'ten' && colName === -1);
  const colDob = headers.findIndex(
    (h) =>
      h.includes('ngay sinh') ||
      h.includes('ngay thang nam sinh') ||
      h.includes('nam sinh') ||
      h === 'dob' ||
      h === 'sinh nhat'
  );
  const colClass = headers.findIndex((h) => h.includes('lop'));
  const colStatus = headers.findIndex((h) => h.includes('trang thai'));

  const classMap = new Map<string, SchoolClass>();
  for (const c of classes) {
    classMap.set(c.name.toUpperCase().replace(/\s+/g, ''), c);
  }

  const existingCodeSet = new Set(existingStudents.map((s) => s.studentCode.toUpperCase()));
  const seenCodes = new Set<string>();
  const nameInClassCounter = new Map<string, number>();

  const rows: ParsedStudentRow[] = [];
  const validStudents: Student[] = [];
  const errors: string[] = [];
  const sameNameWarnings: string[] = [];

  for (let r = headerRowIdx + 1; r < rawMatrix.length; r += 1) {
    const row = rawMatrix[r];
    if (!row || row.every((cell) => String(cell).trim() === '')) continue;

    let fullName = '';
    if (colName >= 0) {
      fullName = String(row[colName] || '').trim();
    } else if (colLast >= 0 && colFirst >= 0) {
      fullName = `${String(row[colLast] || '').trim()} ${String(row[colFirst] || '').trim()}`.trim();
    }
    if (!fullName) continue;

    const dateOfBirth = colDob >= 0 ? parseStudentDateOfBirth(row[colDob]) : undefined;

    const rawClass = colClass >= 0 ? String(row[colClass] || '').trim().toUpperCase().replace(/\s+/g, '') : '';
    const matchedClass = classMap.get(rawClass);

    let rawCode = colCode >= 0 ? String(row[colCode] || '').trim() : '';
    if (!rawCode) {
      rawCode = `HS_${rawClass || 'UNK'}_${r}`;
    }

    const rawStatus = colStatus >= 0 ? removeVietnameseTones(String(row[colStatus] || '')) : '';
    let status: StudentStatus = 'active';
    if (rawStatus.includes('chuyen')) status = 'transferred';
    else if (rawStatus.includes('nghi') || rawStatus.includes('bo')) status = 'dropped';

    const isDuplicateCode = seenCodes.has(rawCode.toUpperCase()) || existingCodeSet.has(rawCode.toUpperCase());
    seenCodes.add(rawCode.toUpperCase());

    let rowError: string | undefined;
    if (!matchedClass) {
      rowError = `Không tìm thấy lớp "${rawClass || '(trống)'}" trong danh sách 31 lớp.`;
      errors.push(`Dòng ${r + 1}: ${fullName} — ${rowError}`);
    }

    const nameKey = `${rawClass}__${removeVietnameseTones(fullName)}`;
    const prevCount = nameInClassCounter.get(nameKey) || 0;
    nameInClassCounter.set(nameKey, prevCount + 1);
    const hasSameNameInClass = prevCount > 0;
    if (hasSameNameInClass && matchedClass) {
      sameNameWarnings.push(`Lớp ${matchedClass.name}: Trùng họ tên "${fullName}" (phân biệt bằng mã ${rawCode}).`);
    }

    const parsed: ParsedStudentRow = {
      rowIndex: r + 1,
      studentCode: rawCode,
      fullName,
      dateOfBirth,
      className: matchedClass ? matchedClass.name : rawClass,
      classId: matchedClass ? matchedClass.id : '',
      grade: matchedClass ? matchedClass.grade : '10',
      status,
      error: rowError,
      isDuplicateCode,
      hasSameNameInClass,
    };
    rows.push(parsed);

    if (matchedClass) {
      validStudents.push({
        id: makeSafeId(`stu_${rawCode}`),
        studentCode: rawCode,
        fullName,
        normalizedName: removeVietnameseTones(fullName),
        ...(dateOfBirth ? { dateOfBirth } : {}),
        classId: matchedClass.id,
        className: matchedClass.name,
        grade: matchedClass.grade,
        status,
        schoolYearId,
        deleted: false,
      });
    }
  }

  return { rows, validStudents, errors, sameNameWarnings };
}

export interface SheetAnalysis {
  sheetName: string;
  type: 'week' | 'gvcn' | 'duplicate_ignored' | 'unknown';
  weekNumber?: number;
  statusNote: string;
  detectedColumns: string;
  rowCount: number;
  selected: boolean;
}

export interface HistoricalImportPreview {
  fileName: string;
  sheets: SheetAnalysis[];
  weeks: CompetitionWeek[];
  weeklyResults: WeeklyResult[];
  extractedViolations: ViolationRecord[];
  teachers: Teacher[];
  warnings: string[];
  duplicateSkippedCount: number;
  pendingConfirmationCount: number;
}

function colLetterToIndex(col: string): number {
  let num = 0;
  for (let i = 0; i < col.length; i += 1) {
    num = num * 26 + (col.charCodeAt(i) - 64);
  }
  return num - 1;
}

function parseNumericCell(val: unknown): number {
  if (typeof val === 'number' && !Number.isNaN(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(',', '.');
    const n = Number(cleaned);
    if (!Number.isNaN(n)) return n;
  }
  return 0;
}

function extractDateFromHeaderText(text: string): string | null {
  const m = text.match(/(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?/);
  if (!m) return null;
  const dd = m[1].padStart(2, '0');
  const mm = m[2].padStart(2, '0');
  let yyyy = m[3] || '';
  if (!yyyy) {
    const monthNum = Number(mm);
    yyyy = monthNum >= 8 ? '2026' : '2027';
  } else if (yyyy.length === 2) {
    yyyy = `20${yyyy}`;
  }
  return parseDDMMYYYYToISO(`${dd}/${mm}/${yyyy}`);
}

/**
 * Parses the school's historical Excel workbook (e.g., SỔ ĐIỂM DANH_ĐẦY ĐỦ TÊN.xlsx).
 * Dynamically inspects sheet structures, handles TUẦN 01-15, skips duplicate `điểm T14`,
 * ignores missing TUẦN 09 without fabricating data, and preserves raw strings needing Admin confirmation.
 */
export function analyzeHistoricalExcelWorkbook(
  buffer: ArrayBuffer,
  fileName: string,
  classes: SchoolClass[],
  students: Student[],
  schoolYearId: string,
  existingResults: WeeklyResult[],
  actorUid: string
): HistoricalImportPreview {
  const wb = XLSX.read(buffer, { type: 'array' });
  const classByName = new Map<string, SchoolClass>();
  for (const c of classes) {
    classByName.set(c.name.toUpperCase().replace(/\s+/g, ''), c);
  }

  const existingResultIds = new Set(existingResults.map((r) => r.id));

  const sheets: SheetAnalysis[] = [];
  const weeks: CompetitionWeek[] = [];
  const weeklyResults: WeeklyResult[] = [];
  const extractedViolations: ViolationRecord[] = [];
  const teachers: Teacher[] = [];
  const warnings: string[] = [];

  let duplicateSkippedCount = 0;
  let pendingConfirmationCount = 0;

  const hasTuan14 = wb.SheetNames.some((n) => removeVietnameseTones(n).replace(/\s+/g, '').includes('tuan14'));

  for (const sheetName of wb.SheetNames) {
    const norm = removeVietnameseTones(sheetName).trim();
    const compact = norm.replace(/\s+/g, '');
    const ws = wb.Sheets[sheetName];
    const matrix = XLSX.utils.sheet_to_json<(string | number | null)[]>(ws, { header: 1, defval: '' });

    // 1. Check duplicate điểm T14
    if ((compact.includes('diemt14') || compact.includes('diem_t14')) && hasTuan14) {
      sheets.push({
        sheetName,
        type: 'duplicate_ignored',
        statusNote: 'Bỏ qua tự động — trùng dữ liệu với sheet TUẦN 14 (không tính hai lần).',
        detectedColumns: 'Trùng lặp T14',
        rowCount: matrix.length,
        selected: false,
      });
      warnings.push(`Sheet "${sheetName}" được nhận diện trùng với TUẦN 14 và sẽ không được cộng hai lần.`);
      continue;
    }

    // 2. Check GVCN sheet
    if (compact.includes('gvcn')) {
      let count = 0;
      for (let r = 0; r < matrix.length; r += 1) {
        const row = matrix[r];
        let matchedClass: SchoolClass | undefined;
        let teacherName = '';
        let teacherEmail = '';
        for (const cell of row) {
          const val = String(cell || '').trim();
          if (!val) continue;
          const up = val.toUpperCase().replace(/\s+/g, '');
          if (!matchedClass && classByName.has(up)) {
            matchedClass = classByName.get(up);
          } else if (val.includes('@')) {
            teacherEmail = val;
          } else if (val.length >= 4 && !/^\d+$/.test(val) && !removeVietnameseTones(val).includes('giao vien')) {
            if (!teacherName) teacherName = val;
          }
        }
        if (matchedClass && teacherName) {
          teachers.push({
            id: makeSafeId(`gv_${matchedClass.name}`),
            fullName: teacherName,
            email: teacherEmail || undefined,
            assignedClassIds: [matchedClass.id],
            active: true,
            schoolYearId,
          });
          count += 1;
        }
      }
      sheets.push({
        sheetName,
        type: 'gvcn',
        statusNote: `Danh sách Giáo viên chủ nhiệm (${count} lớp tìm thấy).`,
        detectedColumns: 'Lớp, Họ tên GVCN',
        rowCount: matrix.length,
        selected: true,
      });
      continue;
    }

    // 3. Check TUẦN XX sheet
    const weekMatch = norm.match(/tuan\s*0*(\d+)/);
    if (!weekMatch) {
      sheets.push({
        sheetName,
        type: 'unknown',
        statusNote: 'Không thuộc cấu trúc tuần hoặc GVCN — bỏ qua.',
        detectedColumns: 'Không xác định',
        rowCount: matrix.length,
        selected: false,
      });
      continue;
    }

    const weekNum = Number(weekMatch[1]);
    const weekId = `week_${weekNum}`;
    const isWeek15 = weekNum === 15;

    // Inspect header rows (first 8 rows) dynamically to locate summary columns
    let colClass = -1;
    let colTotal = -1;
    let colRank = -1;
    let colClean = -1;
    let colFlower = -1;
    let colVolunteer = -1;
    let colTheme = -1;
    let headerRowIndex = -1;
    const detectedDayCols: Array<{ colIdx: number; dateISO: string }> = [];

    for (let r = 0; r < Math.min(10, matrix.length); r += 1) {
      const row = matrix[r];
      for (let c = 0; c < row.length; c += 1) {
        const text = String(row[c] || '').trim();
        const tNorm = removeVietnameseTones(text);
        if (tNorm === 'lop' || tNorm === 'ten lop') {
          colClass = c;
          headerRowIndex = r;
        }
        if (tNorm.includes('tong diem') || tNorm === 'tong') colTotal = c;
        if (tNorm === 'hang' || tNorm.includes('xep hang')) colRank = c;
        if (tNorm.includes('ve sinh') && !tNorm.includes('bon hoa')) colClean = c;
        if (tNorm.includes('bon hoa') || tNorm.includes('lam co')) colFlower = c;
        if (tNorm.includes('tinh nguyen') || tNorm.includes('lao dong')) colVolunteer = c;
        if (tNorm.includes('chu diem')) colTheme = c;

        const dt = extractDateFromHeaderText(text);
        if (dt && !detectedDayCols.some((d) => d.colIdx === c)) {
          detectedDayCols.push({ colIdx: c, dateISO: dt });
        }
      }
    }

    // Fallback to known historical column positions for TUẦN 04+ if header text was merged/abbreviated
    let daySummaryIndices: number[] = [];
    if (weekNum >= 4) {
      const stdDayCols = ['O', 'AD', 'AS', 'BH', 'BW', 'CL'].map(colLetterToIndex);
      daySummaryIndices = stdDayCols;
      if (colClean === -1) colClean = colLetterToIndex('CN');
      if (colFlower === -1) colFlower = colLetterToIndex('CO');
      if (colVolunteer === -1) colVolunteer = colLetterToIndex('CQ');
      if (colTheme === -1) colTheme = colLetterToIndex('CR');
      if (colTotal === -1) colTotal = colLetterToIndex('CS');
      if (colRank === -1) colRank = colLetterToIndex('CT');
    } else if (weekNum === 3) {
      // TUẦN 03 has 4 day blocks
      daySummaryIndices = detectedDayCols.slice(0, 4).map((d) => d.colIdx);
    }

    // Determine week dates
    const firstDate = detectedDayCols[0]?.dateISO || '2026-09-04';
    const { endDate, activeDays } = buildCompetitionWeekDays(
      firstDate,
      detectedDayCols[detectedDayCols.length - 1]?.dateISO
    );

    const weekObj: CompetitionWeek = {
      id: weekId,
      weekNumber: weekNum,
      name: `TUẦN ${String(weekNum).padStart(2, '0')}`,
      schoolYearId,
      startDate: firstDate,
      endDate,
      activeDays: activeDays.length > 0 ? activeDays : [firstDate],
      holidays: [],
      startScore: 200,
      themeName: '',
      status: isWeek15 ? 'in_progress' : 'finalized',
      published: !isWeek15,
      isHistorical: true,
      laborPenaltyEnabled: true,
      laborPenaltyThreshold: 150,
      notes: `Nhập từ file Excel (${sheetName})`,
    };
    weeks.push(weekObj);

    let foundClassesInSheet = 0;
    const startScanRow = Math.max(0, headerRowIndex + 1);
    for (let r = startScanRow; r < matrix.length; r += 1) {
      const row = matrix[r];
      let matchedClass: SchoolClass | undefined;
      if (colClass >= 0) {
        const clsKey = String(row[colClass] || '').trim().toUpperCase().replace(/\s+/g, '');
        matchedClass = classByName.get(clsKey);
      }
      if (!matchedClass) {
        for (let c = 0; c < Math.min(5, row.length); c += 1) {
          const clsKey = String(row[c] || '').trim().toUpperCase().replace(/\s+/g, '');
          if (classByName.has(clsKey)) {
            matchedClass = classByName.get(clsKey);
            break;
          }
        }
      }
      if (!matchedClass) continue;
      foundClassesInSheet += 1;

      const dayScores: Record<string, number> = {};
      let dailyTotal = 0;
      daySummaryIndices.forEach((cIdx, idx) => {
        const val = parseNumericCell(row[cIdx]);
        const dayKey = weekObj.activeDays[idx] || `ngay_${idx + 1}`;
        dayScores[dayKey] = val;
        dailyTotal += val;
      });

      const weekendCleaningScore = colClean >= 0 ? parseNumericCell(row[colClean]) : 0;
      const flowerbedScore = colFlower >= 0 ? parseNumericCell(row[colFlower]) : 0;
      const volunteerScore = colVolunteer >= 0 ? parseNumericCell(row[colVolunteer]) : 0;
      const themeScore = colTheme >= 0 ? parseNumericCell(row[colTheme]) : 0;
      const rawTotal = colTotal >= 0 ? parseNumericCell(row[colTotal]) : 200 + dailyTotal + weekendCleaningScore + flowerbedScore + volunteerScore + themeScore;
      const rawRank = colRank >= 0 ? parseNumericCell(row[colRank]) : 1;

      const resId = makeSafeId(`${weekId}_${matchedClass.id}`);
      if (existingResultIds.has(resId)) {
        duplicateSkippedCount += 1;
      }

      weeklyResults.push({
        id: resId,
        weekId,
        weekNumber: weekNum,
        classId: matchedClass.id,
        className: matchedClass.name,
        grade: matchedClass.grade,
        studentCount: matchedClass.studentCount,
        startScore: 200,
        dayScores,
        dailyViolationTotal: dailyTotal,
        lessonPenalty: 0,
        weekendCleaningScore,
        flowerbedScore,
        volunteerScore,
        movementScore: 0,
        themeScore,
        otherScore: 0,
        totalScore: rawTotal,
        rank: rawRank || 1,
        isTopOfGrade: rawRank === 1,
        needsLaborPenalty: rawTotal < 150,
        published: !isWeek15,
        isHistoricalSnapshot: true,
      });

      // Scan text cells inside day blocks for student names needing confirmation
      for (let c = 2; c < Math.min(row.length, colLetterToIndex('CL')); c += 1) {
        if (daySummaryIndices.includes(c)) continue;
        const cellText = String(row[c] || '').trim();
        if (!cellText || /^[\-\d.,\s]+$/.test(cellText)) continue;
        if (cellText.length < 3) continue;

        const parts = cellText.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean);
        const isMultiOrUnclear = parts.length > 1 || /\(\d+\)|\dx\s|x\d+/i.test(cellText);
        const classStudents = students.filter((s) => s.classId === matchedClass!.id);
        const exactStudent = classStudents.find(
          (s) => removeVietnameseTones(s.fullName) === removeVietnameseTones(cellText)
        );

        const needsConfirmation = !exactStudent || isMultiOrUnclear;
        if (needsConfirmation) pendingConfirmationCount += 1;

        extractedViolations.push({
          id: makeSafeId(`hist_${weekId}_${matchedClass.name}_r${r}_c${c}`),
          date: weekObj.activeDays[0] || firstDate,
          weekId,
          session: 'morning',
          grade: matchedClass.grade,
          classId: matchedClass.id,
          className: matchedClass.name,
          studentId: exactStudent?.id || '',
          studentCode: exactStudent?.studentCode || '',
          studentName: exactStudent ? exactStudent.fullName : cellText.slice(0, 150),
          violationTypeName: 'Ghi nhận từ Excel lịch sử (chưa xác định lỗi)',
          count: 1,
          pointsPerUnit: 0,
          totalPoints: 0, // Never double-count against historical day summary!
          notes: `Nội dung gốc: ${cellText}`.slice(0, 390),
          recordedByUid: actorUid,
          recordedByName: 'Import Excel lịch sử',
          source: 'excel_import',
          needsConfirmation,
          rawText: cellText.slice(0, 390),
          includedInDayTotal: false,
          deleted: false,
        });
      }
    }

    sheets.push({
      sheetName,
      type: 'week',
      weekNumber: weekNum,
      statusNote: isWeek15
        ? `Tuần đang thực hiện (${foundClassesInSheet} lớp) — chưa tổng kết chính thức.`
        : `Đã nhận diện ${foundClassesInSheet} lớp (cấu trúc ${weekNum <= 2 ? 'tổng hợp riêng' : weekNum === 3 ? '4 khối ngày' : '6 khối ngày'}).`,
      detectedColumns:
        weekNum >= 4
          ? 'O, AD, AS, BH, BW, CL · CN, CO, CQ, CR, CS, CT'
          : `${detectedDayCols.length} cột ngày`,
      rowCount: matrix.length,
      selected: true,
    });
  }

  return {
    fileName,
    sheets,
    weeks,
    weeklyResults,
    extractedViolations,
    teachers,
    warnings,
    duplicateSkippedCount,
    pendingConfirmationCount,
  };
}
