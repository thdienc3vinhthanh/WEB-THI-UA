import * as XLSX from 'xlsx';
import {
  BonusRecord,
  CleaningRecord,
  CompetitionWeek,
  GradeLevel,
  LessonRecord,
  SchoolClass,
  Student,
  StudentStatus,
  Teacher,
  ViolationRecord,
  WeeklyResult,
} from '../types';
import {
  addDaysISO,
  assignExcelRanks,
  buildCompetitionWeekDays,
  formatDateDDMMYYYY,
  getDayOfWeekNumber,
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
    return {
      rows: [],
      validStudents: [],
      errors: ['File Excel không có sheet dữ liệu.'],
      sameNameWarnings: [],
    };
  }

  const sheet = wb.Sheets[firstSheetName];
  const rawMatrix = XLSX.utils.sheet_to_json<(string | number | null)[]>(sheet, { header: 1, defval: '' });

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
  const existingById = new Map(existingStudents.map((s) => [s.id, s]));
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
      const safeCode = rawCode.slice(0, 40);
      const safeName = fullName.slice(0, 120);
      const safeNorm = (removeVietnameseTones(safeName) || safeName).slice(0, 120);
      const safeStudentId = makeSafeId(`stu_${safeCode}`);
      const existingMatch = existingById.get(safeStudentId);

      validStudents.push({
        id: safeStudentId,
        studentCode: safeCode,
        fullName: safeName,
        normalizedName: safeNorm,
        dateOfBirth: (dateOfBirth || '').slice(0, 20),
        classId: matchedClass.id,
        className: matchedClass.name.slice(0, 20),
        grade: matchedClass.grade,
        status,
        schoolYearId: makeSafeId(schoolYearId || 'sy_2026_2027'),
        deleted: false,
        ...(existingMatch?.createdAt ? { createdAt: existingMatch.createdAt } : {}),
      });
    }
  }

  return { rows, validStudents, errors, sameNameWarnings };
}

export interface SheetAnalysis {
  sheetName: string;
  type: 'week' | 'gvcn' | 'duplicate_ignored' | 'live_protected' | 'unknown';
  weekNumber?: number;
  structureType?: 'summary_w1_w2' | 'daily_4_w3' | 'daily_6_w4_14' | 'summary_matrix';
  statusNote: string;
  detectedColumns: string;
  rowCount: number;
  classRowsCount: number;
  selected: boolean;
}

export interface DateIssueItem {
  id: string;
  sheetName: string;
  weekId: string;
  weekNumber: number;
  blockIndex: number;
  blockLabel: string;
  rawHeader: string;
  parsedDateISO: string | null;
  suggestedDateISO: string;
  selectedDateISO: string;
  reason: string;
  confirmed: boolean;
}

export interface PendingStudentConfirmation {
  violationId: string;
  weekId: string;
  weekNumber: number;
  classId: string;
  className: string;
  date: string;
  violationTypeName: string;
  rawText: string;
  sourceCell: string;
  reason: string;
  candidateStudentIds: string[];
}

export interface ReconciliationItem {
  weekId: string;
  weekNumber: number;
  classId: string;
  className: string;
  grade: GradeLevel;
  excelTotalScore: number;
  computedSumScore: number;
  scoreDiff: number;
  excelRank: number;
  computedRank: number;
  rankDiff: number;
  hasDiscrepancy: boolean;
  note?: string;
}

export interface ConflictItem {
  weekId: string;
  weekNumber: number;
  classId: string;
  className: string;
  existingTotal: number;
  excelTotal: number;
  existingRank: number;
  excelRank: number;
  differs: boolean;
}

export interface GvcnCrossRefItem {
  classId: string;
  className: string;
  excelTeacherName: string;
  existingTeacherName: string;
  status: 'matched' | 'differs' | 'new_from_excel' | 'missing_in_excel';
}

export interface HistoricalImportPreview {
  fileName: string;
  sheets: SheetAnalysis[];
  weeks: CompetitionWeek[];
  weeklyResults: WeeklyResult[];
  extractedViolations: ViolationRecord[];
  extractedLessons: LessonRecord[];
  extractedCleaning: CleaningRecord[];
  extractedBonuses: BonusRecord[];
  teachers: Teacher[];
  warnings: string[];
  dateIssues: DateIssueItem[];
  pendingStudentConfirmations: PendingStudentConfirmation[];
  reconciliation: ReconciliationItem[];
  conflicts: ConflictItem[];
  gvcnCrossRef: GvcnCrossRefItem[];
  missingWeek9Notice: boolean;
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

function indexToColLetter(idx: number): string {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function parseNumericCell(val: unknown): number {
  if (typeof val === 'number' && !Number.isNaN(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/\s+/g, '').replace(',', '.');
    if (!cleaned) return 0;
    const n = Number(cleaned);
    if (!Number.isNaN(n)) return n;
  }
  return 0;
}

function hasValue(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === 'number') return !Number.isNaN(val);
  return String(val).trim() !== '';
}

function hasNumericValue(val: unknown): boolean {
  if (typeof val === 'number') return !Number.isNaN(val);
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/\s+/g, '').replace(',', '.');
    if (!cleaned || cleaned === '-' || cleaned === '—') return false;
    return !Number.isNaN(Number(cleaned));
  }
  return false;
}

function parseRankCell(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 1) {
    return Math.round(val);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return 0;
    const norm = removeVietnameseTones(trimmed);
    const numMatch = norm.match(/\d+/);
    if (numMatch) {
      const n = Number(numMatch[0]);
      if (Number.isFinite(n) && n >= 1) return n;
    }
    const wordMap: Record<string, number> = {
      nhat: 1,
      nhi: 2,
      ba: 3,
      tu: 4,
      nam: 5,
      sau: 6,
      bay: 7,
      tam: 8,
      chin: 9,
      muoi: 10,
    };
    for (const [word, rank] of Object.entries(wordMap)) {
      if (norm === word || norm.endsWith(` ${word}`)) return rank;
    }
  }
  return 0;
}

/**
 * Exact historical calendar mapping for THPT Vĩnh Thạnh (2026-2027),
 * anchored to Week 10 (30/10/2026 - 12/11/2026) and Week 15 (11/12/2026 - 17/12/2026).
 * Week 09 is absent.
 */
export function computeExpectedWeekCalendar(weekNum: number): {
  startDate: string;
  endDate: string;
  expectedDays: string[];
} {
  if (weekNum === 10) {
    return {
      startDate: '2026-10-30',
      endDate: '2026-11-12',
      expectedDays: [
        '2026-10-30',
        '2026-10-31',
        '2026-11-09',
        '2026-11-10',
        '2026-11-11',
        '2026-11-12',
      ],
    };
  }
  let startDate: string;
  if (weekNum <= 8) {
    startDate = addDaysISO('2026-09-04', (weekNum - 1) * 7);
  } else {
    // Weeks 11..15+ anchored from Week 11 = 2026-11-13
    startDate = addDaysISO('2026-11-13', (weekNum - 11) * 7);
  }
  const { endDate, activeDays } = buildCompetitionWeekDays(startDate);
  return { startDate, endDate, expectedDays: activeDays };
}

function fillMissingRanksByGrade(weekResults: WeeklyResult[]): WeeklyResult[] {
  const grades: GradeLevel[] = ['10', '11', '12'];
  const resultMap = new Map<string, WeeklyResult>();
  for (const r of weekResults) {
    resultMap.set(r.id, r);
  }

  for (const grade of grades) {
    const gradeItems = weekResults.filter((r) => r.grade === grade);
    if (gradeItems.length === 0) continue;
    const allHaveImportedRank = gradeItems.every((r) => r.rank >= 1);
    if (allHaveImportedRank) continue;

    const computed = assignExcelRanks(gradeItems);
    for (const item of computed) {
      const target = resultMap.get(item.id);
      if (target && target.rank < 1) {
        resultMap.set(item.id, {
          ...target,
          rank: item.rank,
          isTopOfGrade: item.rank === 1,
        });
      }
    }
  }

  return Array.from(resultMap.values());
}

function extractDateFromHeaderText(text: string): string | null {
  if (!text) return null;
  const m = text.match(/(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  let yyyy = m[3] || '';
  if (!yyyy) {
    yyyy = month >= 8 ? '2026' : '2027';
  } else if (yyyy.length === 2) {
    yyyy = `20${yyyy}`;
  }
  return parseDDMMYYYYToISO(`${dd}/${mm}/${yyyy}`);
}

function extractExcelSerialDate(val: unknown): string | null {
  if (typeof val === 'number' && val > 40000 && val < 55000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y >= 2024 && parsed.y <= 2030) {
      return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return `${val.getFullYear()}-${String(val.getMonth() + 1).padStart(2, '0')}-${String(val.getDate()).padStart(2, '0')}`;
  }
  return null;
}

function extractWeekNumberFromHeader(norm: string): number | null {
  const mFull = norm.match(/\btuan\s*0*(\d{1,2})\b/);
  if (mFull) {
    const n = Number(mFull[1]);
    if (n >= 1 && n <= 60) return n;
  }
  const mShort = norm.match(/\bt\s*0*(\d{1,2})\b/);
  if (mShort) {
    const n = Number(mShort[1]);
    if (n >= 1 && n <= 60) return n;
  }
  return null;
}

function extractThemeFromMatrix(matrix: Array<Array<string | number | null>>): string {
  for (let r = 0; r < Math.min(8, matrix.length); r += 1) {
    const row = matrix[r] || [];
    for (let c = 0; c < Math.min(20, row.length); c += 1) {
      const txt = String(row[c] || '').trim();
      if (!txt) continue;
      const norm = removeVietnameseTones(txt);
      if (norm.includes('chu diem') && txt.length > 10) {
        return txt.replace(/^chu\s*diem\s*:?\s*/i, '').trim().slice(0, 190);
      }
    }
  }
  return '';
}

interface ParsedStudentEntry {
  cleanName: string;
  count: number;
  countExplicit: boolean;
  rawFragment: string;
  inferredType?: { id: string; name: string; defaultPts: number };
}

function detectExplicitTypeInText(
  fragmentNorm: string,
  fallbackType: { id: string; name: string; defaultPts: number }
): { id: string; name: string; defaultPts: number; isExplicit: boolean } {
  if (fragmentNorm.includes('cup tiet') || fragmentNorm.includes('bo tiet')) {
    return { id: 'vt_cup_tiet', name: 'Cúp tiết', defaultPts: -10, isExplicit: true };
  }
  if (fragmentNorm.includes('dien thoai') || /\bdtdd\b/.test(fragmentNorm)) {
    return { id: 'vt_dien_thoai', name: 'Sử dụng điện thoại', defaultPts: -20, isExplicit: true };
  }
  if (fragmentNorm.includes('vang k') || fragmentNorm.includes('khong phep')) {
    return { id: 'vt_vang_k', name: 'Vắng không phép (K)', defaultPts: -10, isExplicit: true };
  }
  if (fragmentNorm.includes('vang p') || fragmentNorm.includes('co phep')) {
    return { id: 'vt_vang_p', name: 'Vắng có phép (P)', defaultPts: -2, isExplicit: true };
  }
  if (fragmentNorm.includes('xin ve')) {
    return { id: 'vt_xin_ve', name: 'Xin về', defaultPts: -1, isExplicit: true };
  }
  if (fragmentNorm.includes('di tre') || fragmentNorm.includes('di hoc tre')) {
    return { id: 'vt_di_tre', name: 'Đi học trễ', defaultPts: -1, isExplicit: true };
  }
  if (fragmentNorm.includes('dong phuc')) {
    return { id: 'vt_dong_phuc', name: 'Không đúng đồng phục', defaultPts: -3, isExplicit: true };
  }
  if (fragmentNorm.includes('phu hieu')) {
    return { id: 'vt_phu_hieu', name: 'Không đeo phù hiệu', defaultPts: -2, isExplicit: true };
  }
  if (fragmentNorm.includes('giay dep')) {
    return { id: 'vt_giay_dep', name: 'Vi phạm giày dép', defaultPts: -2, isExplicit: true };
  }
  return { ...fallbackType, isExplicit: false };
}

function splitCellIntoEntries(
  cellText: string,
  fallbackType: { id: string; name: string; defaultPts: number }
): ParsedStudentEntry[] {
  const cleaned = cellText.trim();
  if (!cleaned) return [];

  // Split by comma, semicolon, newline, or numbered bullet list
  const rawParts = cleaned
    .split(/(?:[,;\n]+|\s+\d+\.\s+)/)
    .map((p) => p.replace(/^\d+\.\s*/, '').trim())
    .filter((p) => p.length >= 2 && !/^[\-\d.,\s]+$/.test(p));

  const parts = rawParts.length > 0 ? rawParts : [cleaned];

  return parts.map((frag) => {
    let count = 1;
    let countExplicit = false;
    let working = frag;

    // Extract explicit count markers: "(2)", "(2 lần)", "x2", "2 lần"
    const parenCount = working.match(/\((\d+)\s*(?:lần|lan|l|tiết|tiet|t|buổi|buoi)?\)/i);
    if (parenCount) {
      const n = Number(parenCount[1]);
      if (n >= 1 && n <= 20) {
        count = n;
        countExplicit = true;
        working = working.replace(parenCount[0], ' ').trim();
      }
    } else {
      const xCount = working.match(
        /(?:\bx\s*(\d+)|(\d+)\s*x\b|\b(\d+)\s*(?:lần|lan)\b|-(\d+)\s*$)/i
      );
      if (xCount) {
        const n = Number(xCount[1] || xCount[2] || xCount[3] || xCount[4]);
        if (n >= 1 && n <= 20) {
          count = n;
          countExplicit = true;
          working = working.replace(xCount[0], ' ').trim();
        }
      }
    }

    const detectedType = detectExplicitTypeInText(removeVietnameseTones(working), fallbackType);

    // Strip known inline violation tags after '-' / '–' / ':' or inside '(...)' using tone-stripped matching
    const violTagRegex = /(?:di\s*tre|vang\s*[pk]|xin\s*ve|dong\s*phuc|dien\s*thoai|dtdd|cup\s*tiet|bo\s*tiet|phu\s*hieu|giay\s*dep|khong\s*phep|co\s*phep|^(?:p|k)$)/i;
    let nameCandidate = working.replace(/\(([^)]+)\)/g, (full, inner: string) =>
      violTagRegex.test(removeVietnameseTones(inner).trim()) ? ' ' : full
    );
    const sepMatch = nameCandidate.match(/\s*[-–:]\s*(.+)$/);
    if (sepMatch && violTagRegex.test(removeVietnameseTones(sepMatch[1]).trim())) {
      nameCandidate = nameCandidate.slice(0, sepMatch.index);
    }
    nameCandidate = nameCandidate.replace(/\s+/g, ' ').trim();

    if (!nameCandidate) nameCandidate = working;

    return {
      cleanName: nameCandidate,
      count,
      countExplicit,
      rawFragment: frag,
      inferredType: detectedType,
    };
  });
}

function matchStudentInClass(
  rawName: string,
  classStudents: Student[]
): {
  exactStudent?: Student;
  candidateStudents: Student[];
  reason: string;
} {
  const normQuery = removeVietnameseTones(rawName).replace(/\s+/g, ' ').trim();
  if (!normQuery || classStudents.length === 0) {
    return {
      candidateStudents: classStudents,
      reason: classStudents.length === 0
        ? 'Lớp chưa có danh sách học sinh trong cơ sở dữ liệu'
        : `Không khớp học sinh nào với "${rawName}"`,
    };
  }

  // 1. Exact full name match inside class
  const exactFull = classStudents.filter((s) => removeVietnameseTones(s.fullName) === normQuery);
  if (exactFull.length === 1) {
    return { exactStudent: exactFull[0], candidateStudents: [], reason: '' };
  }
  if (exactFull.length > 1) {
    return {
      candidateStudents: exactFull,
      reason: `Có ${exactFull.length} học sinh trùng họ tên "${rawName}" trong lớp`,
    };
  }

  // 2. Suffix / partial match inside class (e.g. "Văn A" or "Minh Anh" or "An")
  const tokens = normQuery.split(' ').filter(Boolean);
  const partialMatches = classStudents.filter((s) => {
    const sNorm = removeVietnameseTones(s.fullName);
    if (sNorm.endsWith(` ${normQuery}`) || sNorm === normQuery) return true;
    const sTokens = sNorm.split(' ').filter(Boolean);
    if (tokens.length === 1 && sTokens[sTokens.length - 1] === tokens[0]) return true;
    if (tokens.length >= 2 && tokens.every((t) => sTokens.includes(t))) return true;
    return false;
  });

  if (partialMatches.length === 1 && tokens.length >= 2) {
    // Only auto-match uniquely when at least 2 name tokens match unambiguously
    return { exactStudent: partialMatches[0], candidateStudents: [], reason: '' };
  }

  if (partialMatches.length >= 1) {
    return {
      candidateStudents: partialMatches,
      reason:
        partialMatches.length === 1
          ? `Tên ngắn/viết tắt "${rawName}" khớp 1 học sinh (${partialMatches[0].fullName}) — cần xác nhận`
          : `Tên ngắn/viết tắt "${rawName}" khớp ${partialMatches.length} học sinh trong lớp`,
    };
  }

  return {
    candidateStudents: classStudents,
    reason: `Không tìm thấy học sinh "${rawName}" trong danh sách lớp`,
  };
}

interface DayBlockSpec {
  label: string;
  expectedDow: number; // 5=Fri, 6=Sat, 1=Mon, 2=Tue, 3=Wed, 4=Thu
  startCol: number;
  endCol: number;
  // Standard explicit 0-based indices
  clsCol: number;
  sizeCol: number;
  pPtsCol: number;
  pTxtCol: number;
  kPtsCol: number;
  kTxtCol: number;
  aCntCol: number;
  bPtsCol: number;
  cPtsCol: number;
  dPtsCol: number;
  otherPtsCol: number;
  otherTxtCol: number;
  dayTotalCol: number;
}

function buildWeek4To14Blocks(): DayBlockSpec[] {
  const defs: Array<{ label: string; expectedDow: number; cols: string[] }> = [
    { label: 'Thứ Sáu', expectedDow: 5, cols: ['B', 'O', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'] },
    { label: 'Thứ Bảy', expectedDow: 6, cols: ['Q', 'AD', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'AB', 'AC', 'AD'] },
    { label: 'Thứ Hai', expectedDow: 1, cols: ['AF', 'AS', 'AG', 'AH', 'AI', 'AJ', 'AK', 'AL', 'AM', 'AN', 'AO', 'AP', 'AQ', 'AR', 'AS'] },
    { label: 'Thứ Ba', expectedDow: 2, cols: ['AU', 'BH', 'AV', 'AW', 'AX', 'AY', 'AZ', 'BA', 'BB', 'BC', 'BD', 'BE', 'BF', 'BG', 'BH'] },
    { label: 'Thứ Tư', expectedDow: 3, cols: ['BJ', 'BW', 'BK', 'BL', 'BM', 'BN', 'BO', 'BP', 'BQ', 'BR', 'BS', 'BT', 'BU', 'BV', 'BW'] },
    { label: 'Thứ Năm', expectedDow: 4, cols: ['BY', 'CL', 'BZ', 'CA', 'CB', 'CC', 'CD', 'CE', 'CF', 'CG', 'CH', 'CI', 'CJ', 'CK', 'CL'] },
  ];
  return defs.map((d) => ({
    label: d.label,
    expectedDow: d.expectedDow,
    startCol: colLetterToIndex(d.cols[0]),
    endCol: colLetterToIndex(d.cols[1]),
    clsCol: colLetterToIndex(d.cols[2]),
    sizeCol: colLetterToIndex(d.cols[3]),
    pPtsCol: colLetterToIndex(d.cols[4]),
    pTxtCol: colLetterToIndex(d.cols[5]),
    kPtsCol: colLetterToIndex(d.cols[6]),
    kTxtCol: colLetterToIndex(d.cols[7]),
    aCntCol: colLetterToIndex(d.cols[8]),
    bPtsCol: colLetterToIndex(d.cols[9]),
    cPtsCol: colLetterToIndex(d.cols[10]),
    dPtsCol: colLetterToIndex(d.cols[11]),
    otherPtsCol: colLetterToIndex(d.cols[12]),
    otherTxtCol: colLetterToIndex(d.cols[13]),
    dayTotalCol: colLetterToIndex(d.cols[14]),
  }));
}

function buildWeek3Blocks(
  matrix: Array<Array<string | number | null>>,
  classByName: Map<string, SchoolClass>
): DayBlockSpec[] {
  const ranges: Array<{ label: string; expectedDow: number; start: string; end: string }> = [
    { label: 'Thứ Hai', expectedDow: 1, start: 'A', end: 'N' },
    { label: 'Thứ Ba', expectedDow: 2, start: 'P', end: 'AC' },
    { label: 'Thứ Tư', expectedDow: 3, start: 'AE', end: 'AR' },
    { label: 'Thứ Năm', expectedDow: 4, start: 'AT', end: 'BG' },
  ];

  return ranges.map((r) => {
    const startCol = colLetterToIndex(r.start);
    const endCol = colLetterToIndex(r.end);

    // Detect whether Lớp is at startCol (no STT) or startCol+1 (STT at startCol)
    let clsCol = startCol + 1;
    let foundClassAtStart = 0;
    let foundClassAtNext = 0;
    for (let rowIdx = 0; rowIdx < Math.min(45, matrix.length); rowIdx += 1) {
      const row = matrix[rowIdx] || [];
      const k0 = String(row[startCol] || '').trim().toUpperCase().replace(/\s+/g, '');
      const k1 = String(row[startCol + 1] || '').trim().toUpperCase().replace(/\s+/g, '');
      if (classByName.has(k0)) foundClassAtStart += 1;
      if (classByName.has(k1)) foundClassAtNext += 1;
    }
    if (foundClassAtStart > foundClassAtNext) {
      clsCol = startCol;
    }

    // 12 or 13 columns relative to clsCol
    const offset = clsCol;
    return {
      label: r.label,
      expectedDow: r.expectedDow,
      startCol,
      endCol,
      clsCol: offset,
      sizeCol: offset + 1,
      pPtsCol: offset + 2,
      pTxtCol: offset + 3,
      kPtsCol: offset + 4,
      kTxtCol: offset + 5,
      aCntCol: offset + 6,
      bPtsCol: offset + 7,
      cPtsCol: offset + 8,
      dPtsCol: offset + 9,
      otherPtsCol: offset + 10,
      otherTxtCol: offset + 11,
      dayTotalCol: Math.min(endCol, offset + 12),
    };
  });
}

function inspectBlockDate(
  matrix: Array<Array<string | number | null>>,
  block: DayBlockSpec
): { rawHeader: string; parsedDateISO: string | null } {
  let rawHeader = '';
  for (let r = 0; r < Math.min(8, matrix.length); r += 1) {
    const row = matrix[r] || [];
    for (let c = block.startCol; c <= block.endCol; c += 1) {
      const cell = row[c];
      if (!hasValue(cell)) continue;
      const serialIso = extractExcelSerialDate(cell);
      if (serialIso) {
        return {
          rawHeader: formatDateDDMMYYYY(serialIso),
          parsedDateISO: serialIso,
        };
      }
      const txt = String(cell).trim();
      const iso = extractDateFromHeaderText(txt);
      if (iso) {
        return { rawHeader: txt, parsedDateISO: iso };
      }
      if (!rawHeader && removeVietnameseTones(txt).includes('thu')) {
        rawHeader = txt;
      }
    }
  }
  return { rawHeader, parsedDateISO: null };
}

function normalizeLessonCountFromPointsOrCount(val: number, unitPenalty: number): number {
  if (!Number.isFinite(val) || val === 0) return 0;
  const abs = Math.abs(val);
  if (abs >= unitPenalty && abs % unitPenalty === 0) {
    return Math.round(abs / unitPenalty);
  }
  if (abs < unitPenalty) {
    return Math.round(abs);
  }
  return Math.max(1, Math.round(abs / unitPenalty));
}

function computeLessonPenaltyFromDayValue(val: number, unitPenalty: number): number {
  if (!Number.isFinite(val) || val === 0) return 0;
  const abs = Math.abs(val);
  if (abs >= unitPenalty && abs % unitPenalty === 0) {
    return -abs;
  }
  if (abs < unitPenalty) {
    return -(Math.round(abs) * unitPenalty);
  }
  return -abs;
}

/**
 * Parses the school's historical Excel workbook (`1. SỔ ĐIỂM DANH_ĐẦY ĐỦ TÊN(2).xlsx`
 * and multi-week summary sheets) with full support for:
 * - Sheet name week detection (skipping missing TUẦN 09, ignoring `điểm T14`, locking `TUẦN 15`)
 * - TUẦN 01 & 02 summary structure (positive deduction sign normalization + no fabricated dates)
 * - TUẦN 03 (4 daily blocks A-N, P-AC, AE-AR, AT-BG + BI-BL)
 * - TUẦN 04-14 (6 daily blocks B-O..BY-CL + CN-CT)
 * - Date validation queue (TUẦN 03, TUẦN 05, TUẦN 10, TUẦN 13)
 * - Multi-student cell splitting, same-class matching & ambiguity confirmation queue
 * - Full score/rank reconciliation against existing & Excel totals
 */
export function analyzeHistoricalExcelWorkbook(
  buffer: ArrayBuffer,
  fileName: string,
  classes: SchoolClass[],
  students: Student[],
  schoolYearId: string,
  existingResults: WeeklyResult[],
  actorUid: string,
  existingWeeks: CompetitionWeek[] = [],
  existingViolations: ViolationRecord[] = []
): HistoricalImportPreview {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  const classByName = new Map<string, SchoolClass>();
  for (const c of classes) {
    classByName.set(c.name.toUpperCase().replace(/\s+/g, ''), c);
  }

  const existingResultById = new Map(existingResults.map((r) => [r.id, r]));
  const existingViolationById = new Map(existingViolations.map((v) => [v.id, v]));
  const liveWeek15Exists = existingWeeks.some((w) => w.weekNumber === 15 && !w.isHistorical);

  const sheets: SheetAnalysis[] = [];
  const weeks: CompetitionWeek[] = [];
  const weeklyResults: WeeklyResult[] = [];
  const extractedViolations: ViolationRecord[] = [];
  const extractedLessons: LessonRecord[] = [];
  const extractedCleaning: CleaningRecord[] = [];
  const extractedBonuses: BonusRecord[] = [];
  const teachers: Teacher[] = [];
  const warnings: string[] = [];
  const dateIssues: DateIssueItem[] = [];
  const pendingStudentConfirmations: PendingStudentConfirmation[] = [];
  const reconciliation: ReconciliationItem[] = [];
  const conflicts: ConflictItem[] = [];
  const gvcnCrossRef: GvcnCrossRefItem[] = [];

  let duplicateSkippedCount = 0;
  let pendingConfirmationCount = 0;

  const hasTuan14 = wb.SheetNames.some((n) =>
    removeVietnameseTones(n).replace(/\s+/g, '').includes('tuan14')
  );
  const hasTuan9Sheet = wb.SheetNames.some((n) =>
    /\btuan\s*0*9\b|^t\s*0*9$/.test(removeVietnameseTones(n).trim())
  );
  const missingWeek9Notice = !hasTuan9Sheet;

  const recordViolationEntry = (params: {
    violId: string;
    date: string;
    weekId: string;
    weekNumber: number;
    cls: SchoolClass;
    fallbackType: { id: string; name: string; defaultPts: number };
    cellText: string;
    cellPointsRaw?: number;
    sourceCell: string;
    weeklyNotePrefix?: string;
  }) => {
    const classStudents = students.filter((s) => !s.deleted && s.classId === params.cls.id);
    const entries = splitCellIntoEntries(params.cellText, params.fallbackType);
    if (entries.length === 0) return;

    entries.forEach((entry, idx) => {
      const vType = entry.inferredType || params.fallbackType;
      const match = matchStudentInClass(entry.cleanName, classStudents);
      const needsConfirmation = !match.exactStudent;
      if (needsConfirmation) pendingConfirmationCount += 1;

      const safeViolId = makeSafeId(
        entries.length === 1 ? params.violId : `${params.violId}_p${idx + 1}`
      );
      const existingViol = existingViolationById.get(safeViolId);

      // Determine safe unit points without guessing
      let pointsPerUnit = 0;
      let totalPoints = 0;
      if (entries.length === 1 && params.cellPointsRaw && params.cellPointsRaw !== 0) {
        totalPoints = -Math.abs(params.cellPointsRaw);
        pointsPerUnit = entry.count > 0 ? Number((totalPoints / entry.count).toFixed(2)) : totalPoints;
      } else if (vType.id !== 'vt_khac' && vType.defaultPts !== 0) {
        pointsPerUnit = vType.defaultPts;
        totalPoints = vType.defaultPts * entry.count;
      }

      const prefix = params.weeklyNotePrefix ? `${params.weeklyNotePrefix} · ` : '';
      const notes = `${prefix}Nguồn: ${params.sourceCell} · Nội dung gốc: ${entry.rawFragment}`.slice(0, 390);

      extractedViolations.push({
        id: safeViolId,
        date: params.date,
        weekId: params.weekId,
        session: 'morning',
        grade: params.cls.grade,
        classId: params.cls.id,
        className: params.cls.name,
        studentId: match.exactStudent?.id || '',
        studentCode: match.exactStudent?.studentCode || '',
        studentName: match.exactStudent ? match.exactStudent.fullName : entry.cleanName.slice(0, 150),
        violationTypeId: vType.id,
        violationTypeName: vType.name,
        count: entry.count,
        pointsPerUnit,
        totalPoints,
        notes,
        recordedByUid: actorUid,
        recordedByName: 'Import Excel lịch sử',
        source: 'excel_import',
        needsConfirmation,
        rawText: `${params.sourceCell}: ${params.cellText}`.slice(0, 390),
        includedInDayTotal: false, // Never double-count against historical summary
        deleted: false,
        ...(existingViol?.createdAt ? { createdAt: existingViol.createdAt } : {}),
      });

      if (needsConfirmation) {
        pendingStudentConfirmations.push({
          violationId: safeViolId,
          weekId: params.weekId,
          weekNumber: params.weekNumber,
          classId: params.cls.id,
          className: params.cls.name,
          date: params.date,
          violationTypeName: vType.name,
          rawText: entry.rawFragment,
          sourceCell: params.sourceCell,
          reason: match.reason,
          candidateStudentIds: match.candidateStudents.slice(0, 15).map((s) => s.id),
        });
      }
    });
  };

  for (const sheetName of wb.SheetNames) {
    const norm = removeVietnameseTones(sheetName).trim();
    const compact = norm.replace(/\s+/g, '');
    const ws = wb.Sheets[sheetName];
    const matrix = XLSX.utils.sheet_to_json<(string | number | null)[]>(ws, {
      header: 1,
      defval: '',
    });

    // 1. Ignore duplicate sheet "điểm T14"
    if ((compact.includes('diemt14') || compact.includes('diem_t14')) && hasTuan14) {
      sheets.push({
        sheetName,
        type: 'duplicate_ignored',
        statusNote: 'Bỏ qua tự động — trùng dữ liệu các lớp với sheet TUẦN 14 (không nhập 2 lần).',
        detectedColumns: 'Trùng lặp T14',
        rowCount: matrix.length,
        classRowsCount: 0,
        selected: false,
      });
      warnings.push(`Sheet "${sheetName}" trùng dữ liệu với TUẦN 14 và bị loại trừ tự động.`);
      continue;
    }

    // 2. GVCN sheet cross-reference
    if (compact.includes('gvcn')) {
      let count = 0;
      const excelTeacherByClassId = new Map<string, string>();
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
          } else if (
            val.length >= 4 &&
            !/^\d+$/.test(val) &&
            !removeVietnameseTones(val).includes('giao vien') &&
            !removeVietnameseTones(val).includes('chu nhiem')
          ) {
            if (!teacherName) teacherName = val;
          }
        }
        if (matchedClass && teacherName) {
          excelTeacherByClassId.set(matchedClass.id, teacherName);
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

      for (const cls of classes) {
        const excelName = excelTeacherByClassId.get(cls.id) || '';
        const existingName = cls.homeroomTeacherName || '';
        let status: GvcnCrossRefItem['status'] = 'matched';
        if (!excelName) {
          status = 'missing_in_excel';
        } else if (!existingName) {
          status = 'new_from_excel';
        } else if (removeVietnameseTones(excelName) !== removeVietnameseTones(existingName)) {
          status = 'differs';
        }
        gvcnCrossRef.push({
          classId: cls.id,
          className: cls.name,
          excelTeacherName: excelName,
          existingTeacherName: existingName,
          status,
        });
      }

      sheets.push({
        sheetName,
        type: 'gvcn',
        statusNote: `Đối chiếu Giáo viên chủ nhiệm (${count} lớp tìm thấy trong sheet GVCN).`,
        detectedColumns: 'Lớp · Họ tên GVCN',
        rowCount: matrix.length,
        classRowsCount: count,
        selected: true,
      });
      continue;
    }

    // 3. Determine week number STRICTLY from sheet name (Requirement III)
    const isRangeSheetName = /tuan\s*0*\d+\s*[\-_–]\s*0*\d+/.test(norm);
    const singleWeekMatch = !isRangeSheetName
      ? norm.match(/\btuan\s*0*(\d{1,2})\b/) || norm.match(/^t\s*0*(\d{1,2})$/)
      : null;

    if (!singleWeekMatch) {
      // Fallback: Multi-Week Summary Matrix Sheet
      let parsedSummaryWeeks = false;
      let summaryHeaderRow = -1;
      let colSummaryClass = -1;
      let colSummaryWeek = -1;
      let colSummaryScore = -1;
      let colSummaryRank = -1;

      for (let r = 0; r < Math.min(12, matrix.length); r += 1) {
        const row = matrix[r];
        let foundClassCol = -1;
        let foundWeekCol = -1;
        let foundScoreCol = -1;
        let foundRankCol = -1;
        let weekHeaderColsCount = 0;

        for (let c = 0; c < row.length; c += 1) {
          const tNorm = removeVietnameseTones(String(row[c] || '')).trim();
          if (!tNorm) continue;
          if (tNorm === 'lop' || tNorm === 'ten lop') foundClassCol = c;
          if (tNorm === 'tuan' || tNorm === 'tuan thu') foundWeekCol = c;
          if (
            tNorm.includes('tong diem') ||
            tNorm.includes('diem tong') ||
            tNorm === 'diem' ||
            tNorm === 'diem so'
          ) {
            foundScoreCol = c;
          }
          if (
            tNorm === 'hang' ||
            tNorm.includes('xep hang') ||
            tNorm.includes('thu hang') ||
            tNorm.includes('vi thu')
          ) {
            foundRankCol = c;
          }
          if (extractWeekNumberFromHeader(tNorm) !== null) {
            weekHeaderColsCount += 1;
          }
        }

        if (foundClassCol >= 0 && (foundWeekCol >= 0 || weekHeaderColsCount >= 1)) {
          summaryHeaderRow = r;
          colSummaryClass = foundClassCol;
          colSummaryWeek = foundWeekCol;
          colSummaryScore = foundScoreCol;
          colSummaryRank = foundRankCol;
          break;
        }
      }

      if (summaryHeaderRow >= 0 && colSummaryClass >= 0) {
        const weekBuckets = new Map<number, WeeklyResult[]>();

        if (colSummaryWeek >= 0 && colSummaryScore >= 0) {
          for (let r = summaryHeaderRow + 1; r < matrix.length; r += 1) {
            const row = matrix[r];
            const rawWeekVal = removeVietnameseTones(String(row[colSummaryWeek] || '')).trim();
            const wNumMatch = rawWeekVal.match(/\d+/);
            if (!wNumMatch) continue;
            const wNum = Number(wNumMatch[0]);
            if (wNum < 1 || wNum > 60 || wNum === 9) continue;

            const clsKey = String(row[colSummaryClass] || '').trim().toUpperCase().replace(/\s+/g, '');
            const matchedClass = classByName.get(clsKey);
            if (!matchedClass || !hasNumericValue(row[colSummaryScore])) continue;

            const totalScore = parseNumericCell(row[colSummaryScore]);
            const rawRank = colSummaryRank >= 0 ? parseRankCell(row[colSummaryRank]) : 0;
            const weekId = `week_${wNum}`;
            const resId = makeSafeId(`${weekId}_${matchedClass.id}`);
            if (existingResultById.has(resId)) duplicateSkippedCount += 1;

            const bucket = weekBuckets.get(wNum) || [];
            bucket.push({
              id: resId,
              weekId,
              weekNumber: wNum,
              classId: matchedClass.id,
              className: matchedClass.name,
              grade: matchedClass.grade,
              studentCount: matchedClass.studentCount,
              startScore: 200,
              dayScores: {},
              dailyViolationTotal: 0,
              lessonPenalty: 0,
              weekendCleaningScore: 0,
              flowerbedScore: 0,
              volunteerScore: 0,
              movementScore: 0,
              themeScore: 0,
              otherScore: totalScore - 200,
              totalScore,
              rank: rawRank,
              isTopOfGrade: rawRank === 1,
              needsLaborPenalty: totalScore < 150,
              published: wNum < 15,
              isHistoricalSnapshot: true,
            });
            weekBuckets.set(wNum, bucket);
          }
        } else {
          const headerRow = matrix[summaryHeaderRow];
          const subHeaderRow = matrix[summaryHeaderRow + 1] || [];
          const hasSubHeader = subHeaderRow.some((cell) => {
            const s = removeVietnameseTones(String(cell || ''));
            return s === 'diem' || s === 'hang' || s.includes('tong diem') || s.includes('xep hang');
          });

          const colMap = new Map<number, { scoreCol: number; rankCol: number }>();
          let currentWeekGroup: number | null = null;

          for (let c = 0; c < headerRow.length; c += 1) {
            if (c === colSummaryClass) continue;
            const hNorm = removeVietnameseTones(String(headerRow[c] || '')).trim();
            const subNorm = hasSubHeader
              ? removeVietnameseTones(String(subHeaderRow[c] || '')).trim()
              : '';
            const detectedW = extractWeekNumberFromHeader(hNorm);
            if (detectedW !== null) currentWeekGroup = detectedW;

            if (hasSubHeader) {
              if (currentWeekGroup === null) continue;
              const entry = colMap.get(currentWeekGroup) || { scoreCol: -1, rankCol: -1 };
              if (subNorm.includes('hang') || subNorm.includes('xep thu') || subNorm.includes('vi thu')) {
                entry.rankCol = c;
              } else if (subNorm.includes('diem') || subNorm === 'tong') {
                entry.scoreCol = c;
              } else if (detectedW !== null && entry.scoreCol === -1) {
                entry.scoreCol = c;
              }
              colMap.set(currentWeekGroup, entry);
            } else if (detectedW !== null) {
              const entry = colMap.get(detectedW) || { scoreCol: -1, rankCol: -1 };
              if (hNorm.includes('hang') || hNorm.includes('xep thu') || hNorm.includes('vi thu')) {
                entry.rankCol = c;
              } else {
                entry.scoreCol = c;
              }
              colMap.set(detectedW, entry);
            }
          }

          const dataStartRow = summaryHeaderRow + (hasSubHeader ? 2 : 1);
          for (let r = dataStartRow; r < matrix.length; r += 1) {
            const row = matrix[r];
            const clsKey = String(row[colSummaryClass] || '').trim().toUpperCase().replace(/\s+/g, '');
            const matchedClass = classByName.get(clsKey);
            if (!matchedClass) continue;

            for (const [wNum, cols] of colMap.entries()) {
              if (wNum === 9) continue;
              if (cols.scoreCol < 0 || !hasNumericValue(row[cols.scoreCol])) continue;
              const totalScore = parseNumericCell(row[cols.scoreCol]);
              const rawRank = cols.rankCol >= 0 ? parseRankCell(row[cols.rankCol]) : 0;
              const weekId = `week_${wNum}`;
              const resId = makeSafeId(`${weekId}_${matchedClass.id}`);
              if (existingResultById.has(resId)) duplicateSkippedCount += 1;

              const bucket = weekBuckets.get(wNum) || [];
              bucket.push({
                id: resId,
                weekId,
                weekNumber: wNum,
                classId: matchedClass.id,
                className: matchedClass.name,
                grade: matchedClass.grade,
                studentCount: matchedClass.studentCount,
                startScore: 200,
                dayScores: {},
                dailyViolationTotal: 0,
                lessonPenalty: 0,
                weekendCleaningScore: 0,
                flowerbedScore: 0,
                volunteerScore: 0,
                movementScore: 0,
                themeScore: 0,
                otherScore: totalScore - 200,
                totalScore,
                rank: rawRank,
                isTopOfGrade: rawRank === 1,
                needsLaborPenalty: totalScore < 150,
                published: wNum < 15,
                isHistoricalSnapshot: true,
              });
              weekBuckets.set(wNum, bucket);
            }
          }
        }

        const sortedWeekNums = Array.from(weekBuckets.keys()).sort((a, b) => a - b);
        for (const wNum of sortedWeekNums) {
          const rawBucket = weekBuckets.get(wNum) || [];
          if (rawBucket.length === 0) continue;
          parsedSummaryWeeks = true;

          const finalizedResults = fillMissingRanksByGrade(rawBucket);
          const weekId = `week_${wNum}`;
          const cal = computeExpectedWeekCalendar(wNum);
          const isWeek15Protected = wNum >= 15;

          const weekObj: CompetitionWeek = {
            id: weekId,
            weekNumber: wNum,
            name: `TUẦN ${String(wNum).padStart(2, '0')}`,
            schoolYearId,
            startDate: cal.startDate,
            endDate: cal.endDate,
            activeDays: cal.expectedDays,
            holidays: [],
            startScore: 200,
            themeName: '',
            status: isWeek15Protected ? 'in_progress' : 'finalized',
            published: !isWeek15Protected,
            isHistorical: !isWeek15Protected,
            laborPenaltyEnabled: true,
            laborPenaltyThreshold: 150,
            notes: `Đồng bộ điểm & hạng từ sheet "${sheetName}"`,
          };

          if (!isWeek15Protected) {
            weeks.push(weekObj);
            weeklyResults.push(...finalizedResults);
          }

          sheets.push({
            sheetName: `${sheetName} · TUẦN ${String(wNum).padStart(2, '0')}`,
            type: isWeek15Protected ? 'live_protected' : 'week',
            weekNumber: wNum,
            structureType: 'summary_matrix',
            statusNote: isWeek15Protected
              ? `Tuần ${wNum} đang thực hiện trực tiếp — bị khóa không ghi đè.`
              : `Bảng tổng hợp điểm & hạng (${finalizedResults.length} lớp).`,
            detectedColumns: 'Lớp · Tổng điểm · Hạng',
            rowCount: finalizedResults.length,
            classRowsCount: finalizedResults.length,
            selected: !isWeek15Protected,
          });
        }
      }

      if (!parsedSummaryWeeks) {
        sheets.push({
          sheetName,
          type: 'unknown',
          statusNote: 'Không thuộc cấu trúc tuần lịch sử — bỏ qua.',
          detectedColumns: 'Không xác định',
          rowCount: matrix.length,
          classRowsCount: 0,
          selected: false,
        });
      }
      continue;
    }

    const weekNum = Number(singleWeekMatch[1]);
    const weekId = `week_${weekNum}`;

    // Requirement III: Never import TUẦN 09 (doesn't exist) or TUẦN 15 (live data protection)
    if (weekNum === 9) {
      sheets.push({
        sheetName,
        type: 'unknown',
        weekNumber: 9,
        statusNote: 'Tuần 09 không có trong phạm vi dữ liệu hợp lệ — bỏ qua.',
        detectedColumns: 'Bỏ qua',
        rowCount: matrix.length,
        classRowsCount: 0,
        selected: false,
      });
      continue;
    }

    if (weekNum >= 15) {
      sheets.push({
        sheetName,
        type: 'live_protected',
        weekNumber: weekNum,
        statusNote: `TUẦN ${weekNum} đang theo dõi trực tiếp trên website — khóa bảo vệ, không nhập đè.`,
        detectedColumns: 'Bảo vệ dữ liệu trực tiếp',
        rowCount: matrix.length,
        classRowsCount: 0,
        selected: false,
      });
      warnings.push(
        `Sheet "${sheetName}" (Tuần ${weekNum}) được bảo vệ tự động để không ảnh hưởng dữ liệu đang vận hành trên website.`
      );
      continue;
    }

    const expectedCal = computeExpectedWeekCalendar(weekNum);
    const extractedThemeName = extractThemeFromMatrix(matrix);
    const sheetResults: WeeklyResult[] = [];
    const seenClassIdsInSheet = new Set<string>();

    // Determine structure strictly by sheet structure & week number
    const maxCols = Math.max(...matrix.slice(0, 20).map((r) => r.length), 0);
    const isSummaryW1W2 = weekNum <= 2 && maxCols <= 35;
    const isDailyW3 = weekNum === 3 && maxCols > 35;
    const isDailyW4To14 = weekNum >= 4 && maxCols > 50;

    if (isSummaryW1W2) {
      // ============================================================
      // STRUCTURE 1: TUẦN 01 & TUẦN 02 (Weekly Summary Table B..AB)
      // ============================================================
      let headerRowIdx = -1;
      let colLop = colLetterToIndex('B');
      for (let r = 0; r < Math.min(12, matrix.length); r += 1) {
        const row = matrix[r] || [];
        for (let c = 0; c < Math.min(10, row.length); c += 1) {
          const t = removeVietnameseTones(String(row[c] || '')).trim();
          if (t === 'lop' || t === 'ten lop') {
            headerRowIdx = r;
            colLop = c;
            break;
          }
        }
        if (headerRowIdx >= 0) break;
      }

      const shift = colLop - colLetterToIndex('B');
      const idx = (letter: string) => colLetterToIndex(letter) + shift;

      const cClass = idx('B');
      const cSize = idx('C');
      const cPPts = idx('D');
      const cPTxt = idx('E');
      const cKPts = idx('F');
      const cKTxt = idx('G');
      const cXinVePts = idx('H');
      const cXinVeTxt = idx('I');
      const cTietA = idx('J');
      const cTietB = idx('K');
      const cTietC = idx('L');
      const cTietD = idx('M');
      const cLatePts = idx('N');
      const cLateTxt = idx('O');
      const cUniPts = idx('P');
      const cUniTxt = idx('Q');
      const cPhonePts = idx('R');
      const cPhoneTxt = idx('S');
      const cSkipPts = idx('T');
      const cSkipTxt = idx('U');
      const cOtherPts = idx('V');
      const cOtherTxt = idx('W');
      const cCleanPts = idx('X');
      const cCleanTxt = idx('Y');
      const cTheme = idx('Z');
      const cTotal = idx('AA');
      const cRank = idx('AB');

      const weekObj: CompetitionWeek = {
        id: weekId,
        weekNumber: weekNum,
        name: `TUẦN ${String(weekNum).padStart(2, '0')}`,
        schoolYearId,
        startDate: expectedCal.startDate,
        endDate: expectedCal.endDate,
        activeDays: expectedCal.expectedDays,
        holidays: [],
        startScore: 200,
        themeName: extractedThemeName,
        status: 'finalized',
        published: true,
        isHistorical: true,
        laborPenaltyEnabled: true,
        laborPenaltyThreshold: 150,
        notes: `Tổng hợp theo tuần từ sheet "${sheetName}" (không tách buổi/ngày chi tiết)`,
      };
      weeks.push(weekObj);

      const startScanRow = Math.max(0, headerRowIdx + 1);
      for (let r = startScanRow; r < matrix.length; r += 1) {
        const row = matrix[r] || [];
        const clsKey = String(row[cClass] || '').trim().toUpperCase().replace(/\s+/g, '');
        const matchedClass = classByName.get(clsKey);
        if (!matchedClass || seenClassIdsInSheet.has(matchedClass.id)) continue;
        seenClassIdsInSheet.add(matchedClass.id);

        const studentCount = hasNumericValue(row[cSize])
          ? Math.round(parseNumericCell(row[cSize]))
          : matchedClass.studentCount;

        // TUẦN 01-02 stores positive numbers to subtract from 200 -> normalize sign to negative
        const normDeduct = (c: number) => (hasNumericValue(row[c]) ? -Math.abs(parseNumericCell(row[c])) : 0);

        const ptsP = normDeduct(cPPts);
        const ptsK = normDeduct(cKPts);
        const ptsXinVe = normDeduct(cXinVePts);
        const ptsLate = normDeduct(cLatePts);
        const ptsUni = normDeduct(cUniPts);
        const ptsPhone = normDeduct(cPhonePts);
        const ptsSkip = normDeduct(cSkipPts);
        const ptsOther = normDeduct(cOtherPts);

        const dailyViolationTotal =
          ptsP + ptsK + ptsXinVe + ptsLate + ptsUni + ptsPhone + ptsSkip + ptsOther;

        // Lesson counts J, K, L, M -> convert B=-5, C=-10, D=-15 (original formula, no double count)
        const countA = hasNumericValue(row[cTietA]) ? Math.max(0, Math.round(Math.abs(parseNumericCell(row[cTietA])))) : 0;
        const countB = hasNumericValue(row[cTietB]) ? Math.max(0, Math.round(Math.abs(parseNumericCell(row[cTietB])))) : 0;
        const countC = hasNumericValue(row[cTietC]) ? Math.max(0, Math.round(Math.abs(parseNumericCell(row[cTietC])))) : 0;
        const countD = hasNumericValue(row[cTietD]) ? Math.max(0, Math.round(Math.abs(parseNumericCell(row[cTietD])))) : 0;
        const lessonPenalty = -(countB * 5 + countC * 10 + countD * 15);

        if (
          hasNumericValue(row[cTietA]) ||
          hasNumericValue(row[cTietB]) ||
          hasNumericValue(row[cTietC]) ||
          hasNumericValue(row[cTietD])
        ) {
          extractedLessons.push({
            id: makeSafeId(`les_${weekId}_${matchedClass.id}_sum`),
            date: weekObj.endDate,
            weekId,
            classId: matchedClass.id,
            className: matchedClass.name,
            grade: matchedClass.grade,
            countA,
            countB,
            countC,
            countD,
            totalPenalty: lessonPenalty,
            notes: `Tổng hợp sổ đầu bài cả tuần từ ${sheetName} (không tách ngày)`,
            recordedByUid: actorUid,
            deleted: false,
          });
        }

        // Cleaning X–Y (do NOT fabricate if both blank)
        const hasClean = hasNumericValue(row[cCleanPts]) || hasValue(row[cCleanTxt]);
        const cleanPts = hasNumericValue(row[cCleanPts]) ? parseNumericCell(row[cCleanPts]) : 0;
        const cleanTxt = String(row[cCleanTxt] || '').trim();
        if (hasClean) {
          const cleanStatus: CleaningRecord['status'] =
            cleanPts > 0 || removeVietnameseTones(cleanTxt).includes('dat')
              ? 'ensured'
              : cleanPts < 0 || removeVietnameseTones(cleanTxt).includes('chua')
              ? 'not_ensured'
              : 'not_checked';
          extractedCleaning.push({
            id: makeSafeId(`cln_${weekId}_${matchedClass.id}_wknd`),
            date: weekObj.endDate,
            weekId,
            classId: matchedClass.id,
            className: matchedClass.name,
            grade: matchedClass.grade,
            category: 'weekend_cleaning',
            status: cleanStatus,
            points: cleanPts,
            notes: cleanTxt ? `${sheetName}!${indexToColLetter(cCleanTxt)}${r + 1}: ${cleanTxt}` : `Nguồn ${sheetName}`,
            recordedByUid: actorUid,
            deleted: false,
          });
        }

        // Theme Z
        const hasThemeVal = hasNumericValue(row[cTheme]);
        const themeScore = hasThemeVal ? parseNumericCell(row[cTheme]) : 0;
        if (hasThemeVal && themeScore !== 0) {
          extractedBonuses.push({
            id: makeSafeId(`bon_${weekId}_${matchedClass.id}_theme`),
            weekId,
            classId: matchedClass.id,
            className: matchedClass.name,
            grade: matchedClass.grade,
            category: 'theme',
            date: weekObj.endDate,
            points: themeScore,
            reason: `Điểm chủ điểm tuần (${sheetName}!${indexToColLetter(cTheme)}${r + 1})`,
            recordedByUid: actorUid,
            deleted: false,
          });
        }

        const computedTotal =
          200 + dailyViolationTotal + lessonPenalty + cleanPts + themeScore;
        const hasTotalCol = hasNumericValue(row[cTotal]);
        const totalScore = hasTotalCol ? parseNumericCell(row[cTotal]) : computedTotal;
        const rawRank = hasValue(row[cRank]) ? parseRankCell(row[cRank]) : 0;

        const resId = makeSafeId(`${weekId}_${matchedClass.id}`);
        if (existingResultById.has(resId)) duplicateSkippedCount += 1;

        const existingRes = existingResultById.get(resId);
        if (existingRes) {
          conflicts.push({
            weekId,
            weekNumber: weekNum,
            classId: matchedClass.id,
            className: matchedClass.name,
            existingTotal: existingRes.totalScore,
            excelTotal: totalScore,
            existingRank: existingRes.rank,
            excelRank: rawRank,
            differs: existingRes.totalScore !== totalScore || existingRes.rank !== rawRank,
          });
        }

        sheetResults.push({
          id: resId,
          weekId,
          weekNumber: weekNum,
          classId: matchedClass.id,
          className: matchedClass.name,
          grade: matchedClass.grade,
          studentCount,
          startScore: 200,
          dayScores: {},
          dailyViolationTotal,
          lessonPenalty,
          weekendCleaningScore: cleanPts,
          flowerbedScore: 0,
          volunteerScore: 0,
          movementScore: 0,
          themeScore,
          otherScore: totalScore - computedTotal,
          totalScore,
          rank: rawRank,
          isTopOfGrade: rawRank === 1,
          needsLaborPenalty: totalScore < 150,
          published: true,
          isHistoricalSnapshot: true,
        });

        // Extract typed weekly summary violation items without fabricating daily dates/sessions
        const violationCols: Array<{
          ptsCol: number;
          txtCol: number;
          type: { id: string; name: string; defaultPts: number };
        }> = [
          { ptsCol: cPPts, txtCol: cPTxt, type: { id: 'vt_vang_p', name: 'Vắng có phép (P)', defaultPts: -2 } },
          { ptsCol: cKPts, txtCol: cKTxt, type: { id: 'vt_vang_k', name: 'Vắng không phép (K)', defaultPts: -10 } },
          { ptsCol: cXinVePts, txtCol: cXinVeTxt, type: { id: 'vt_xin_ve', name: 'Xin về', defaultPts: -1 } },
          { ptsCol: cLatePts, txtCol: cLateTxt, type: { id: 'vt_di_tre', name: 'Đi học trễ', defaultPts: -1 } },
          { ptsCol: cUniPts, txtCol: cUniTxt, type: { id: 'vt_dong_phuc', name: 'Không đúng đồng phục', defaultPts: -3 } },
          { ptsCol: cPhonePts, txtCol: cPhoneTxt, type: { id: 'vt_dien_thoai', name: 'Sử dụng điện thoại', defaultPts: -20 } },
          { ptsCol: cSkipPts, txtCol: cSkipTxt, type: { id: 'vt_cup_tiet', name: 'Cúp tiết', defaultPts: -10 } },
          { ptsCol: cOtherPts, txtCol: cOtherTxt, type: { id: 'vt_khac', name: 'Vi phạm khác', defaultPts: -2 } },
        ];

        for (const vc of violationCols) {
          const txt = String(row[vc.txtCol] || '').trim();
          if (!txt || /^[\-\d.,\s]+$/.test(txt)) continue;
          const ptsRaw = hasNumericValue(row[vc.ptsCol]) ? parseNumericCell(row[vc.ptsCol]) : 0;
          recordViolationEntry({
            violId: `hist_${weekId}_${matchedClass.name}_r${r}_c${vc.txtCol}`,
            date: weekObj.endDate,
            weekId,
            weekNumber: weekNum,
            cls: matchedClass,
            fallbackType: vc.type,
            cellText: txt,
            cellPointsRaw: ptsRaw,
            sourceCell: `${sheetName}!${indexToColLetter(vc.txtCol)}${r + 1}`,
            weeklyNotePrefix: `Tổng hợp tuần (${sheetName}, không có ngày/buổi chi tiết)`,
          });
        }
      }

      const finalizedSheetResults = fillMissingRanksByGrade(sheetResults);
      weeklyResults.push(...finalizedSheetResults);

      // Compute reconciliation for TUẦN 01-02
      const calcRankedById = new Map<string, number>();
      (['10', '11', '12'] as GradeLevel[]).forEach((g) => {
        assignExcelRanks(finalizedSheetResults.filter((x) => x.grade === g)).forEach((x) =>
          calcRankedById.set(x.id, x.rank)
        );
      });
      for (const r of finalizedSheetResults) {
        const compSum =
          r.startScore +
          (r.dailyViolationTotal || 0) +
          (r.lessonPenalty || 0) +
          (r.weekendCleaningScore || 0) +
          (r.themeScore || 0);
        const sDiff = Number((r.totalScore - compSum).toFixed(2));
        const cRank = calcRankedById.get(r.id) || r.rank;
        const rDiff = r.rank - cRank;
        reconciliation.push({
          weekId: r.weekId,
          weekNumber: r.weekNumber,
          classId: r.classId,
          className: r.className,
          grade: r.grade,
          excelTotalScore: r.totalScore,
          computedSumScore: compSum,
          scoreDiff: sDiff,
          excelRank: r.rank,
          computedRank: cRank,
          rankDiff: rDiff,
          hasDiscrepancy: Math.abs(sDiff) > 0.01 || rDiff !== 0,
        });
      }

      sheets.push({
        sheetName,
        type: 'week',
        weekNumber: weekNum,
        structureType: 'summary_w1_w2',
        statusNote: `Tổng hợp theo tuần (${finalizedSheetResults.length} lớp) — đã chuẩn hóa dấu điểm trừ & số tiết B/C/D.`,
        detectedColumns: 'B–AB (Tổng hợp tuần · AA Tổng điểm · AB Hạng)',
        rowCount: matrix.length,
        classRowsCount: finalizedSheetResults.length,
        selected: true,
      });
      continue;
    }

    if (isDailyW3 || isDailyW4To14) {
      // ============================================================
      // STRUCTURE 2 & 3: TUẦN 03 (4 blocks) & TUẦN 04-14 (6 blocks)
      // ============================================================
      const blocks = isDailyW3
        ? buildWeek3Blocks(matrix, classByName)
        : buildWeek4To14Blocks();

      const sumColClean = isDailyW3 ? -1 : colLetterToIndex('CN');
      const sumColFlower = isDailyW3 ? -1 : colLetterToIndex('CO');
      const sumColFlowerNote = isDailyW3 ? -1 : colLetterToIndex('CP');
      const sumColVolunteer = colLetterToIndex(isDailyW3 ? 'BI' : 'CQ');
      const sumColTheme = colLetterToIndex(isDailyW3 ? 'BJ' : 'CR');
      const sumColTotal = colLetterToIndex(isDailyW3 ? 'BK' : 'CS');
      const sumColRank = colLetterToIndex(isDailyW3 ? 'BL' : 'CT');

      // Inspect dates across all day blocks & build confirmation queue for anomalies (Req V)
      const blockDates: Array<{
        block: DayBlockSpec;
        dateISO: string;
        parsedRaw: string | null;
        rawHeader: string;
      }> = [];
      const seenDatesInSheet = new Map<string, number>();

      blocks.forEach((blk, bIdx) => {
        const inspected = inspectBlockDate(matrix, blk);
        const suggestedDateISO = isDailyW3
          ? expectedCal.expectedDays[Math.min(bIdx + 2, expectedCal.expectedDays.length - 1)] ||
            expectedCal.startDate
          : expectedCal.expectedDays[Math.min(bIdx, expectedCal.expectedDays.length - 1)] ||
            expectedCal.startDate;

        const rawDate = inspected.parsedDateISO;
        let issueReason = '';
        if (!rawDate) {
          issueReason = `Không đọc được ngày trên tiêu đề khối ${blk.label}`;
        } else {
          const prevIdx = seenDatesInSheet.get(rawDate);
          if (prevIdx !== undefined) {
            issueReason = `Ngày ${formatDateDDMMYYYY(rawDate)} bị lặp từ khối trước (${blocks[prevIdx].label})`;
          } else {
            seenDatesInSheet.set(rawDate, bIdx);
          }

          if (!issueReason && (rawDate < expectedCal.startDate || rawDate > expectedCal.endDate)) {
            issueReason = `Ngày ${formatDateDDMMYYYY(rawDate)} nằm ngoài khoảng ${formatDateDDMMYYYY(expectedCal.startDate)} – ${formatDateDDMMYYYY(expectedCal.endDate)}`;
          }

          if (!issueReason && getDayOfWeekNumber(rawDate) !== blk.expectedDow) {
            issueReason = `Ngày ${formatDateDDMMYYYY(rawDate)} không khớp thứ (${blk.label})`;
          }

          if (!issueReason && weekNum === 10 && bIdx === 0) {
            issueReason =
              'Tuần 10 kéo dài 30/10/2026 – 12/11/2026 (6 ngày học thực tế: 30/10, 31/10, 09/11, 10/11, 11/11, 12/11) — xác nhận đúng lịch thực tế';
          }
        }

        // Preserve raw date until Admin confirms (never silently overwrite without confirmation!)
        const activeDate = rawDate || suggestedDateISO;
        blockDates.push({
          block: blk,
          dateISO: activeDate,
          parsedRaw: rawDate,
          rawHeader: inspected.rawHeader,
        });

        if (issueReason) {
          dateIssues.push({
            id: makeSafeId(`date_${weekId}_b${bIdx}`),
            sheetName,
            weekId,
            weekNumber: weekNum,
            blockIndex: bIdx,
            blockLabel: blk.label,
            rawHeader: inspected.rawHeader || '(Trống)',
            parsedDateISO: rawDate,
            suggestedDateISO,
            selectedDateISO: rawDate || suggestedDateISO,
            reason: issueReason,
            confirmed: false,
          });
        }
      });

      const validParsedDates = blockDates.map((b) => b.dateISO).filter(Boolean);
      const weekStartDate =
        validParsedDates.length > 0 ? validParsedDates[0] : expectedCal.startDate;
      const weekEndDate =
        validParsedDates.length > 0
          ? validParsedDates[validParsedDates.length - 1]
          : expectedCal.endDate;

      const weekObj: CompetitionWeek = {
        id: weekId,
        weekNumber: weekNum,
        name: `TUẦN ${String(weekNum).padStart(2, '0')}`,
        schoolYearId,
        startDate: weekStartDate,
        endDate: weekEndDate,
        activeDays: blockDates.map((b) => b.dateISO),
        holidays: [],
        startScore: 200,
        themeName: extractedThemeName,
        status: 'finalized',
        published: true,
        isHistorical: true,
        laborPenaltyEnabled: true,
        laborPenaltyThreshold: 150,
        notes: `Nhập từ sheet "${sheetName}" (${blocks.length} khối ngày)`,
      };
      weeks.push(weekObj);

      // Scan rows strictly matching the 31 school classes
      for (let r = 0; r < matrix.length; r += 1) {
        const row = matrix[r] || [];
        const firstBlkClsKey = String(row[blocks[0].clsCol] || '')
          .trim()
          .toUpperCase()
          .replace(/\s+/g, '');
        const matchedClass = classByName.get(firstBlkClsKey);
        if (!matchedClass || seenClassIdsInSheet.has(matchedClass.id)) continue;
        seenClassIdsInSheet.add(matchedClass.id);

        const studentCount = hasNumericValue(row[blocks[0].sizeCol])
          ? Math.round(parseNumericCell(row[blocks[0].sizeCol]))
          : matchedClass.studentCount;

        const dayScores: Record<string, number> = {};
        let dailyTotal = 0;

        blockDates.forEach((bd, bIdx) => {
          const blk = bd.block;
          const dayKey = bd.dateISO;

          // Day total score (O, AD, AS, BH, BW, CL or T3 endCol)
          const dayVal = hasNumericValue(row[blk.dayTotalCol])
            ? parseNumericCell(row[blk.dayTotalCol])
            : 0;
          dayScores[dayKey] = dayVal;
          dailyTotal += dayVal;

          // Lesson book cells (A count, B/C/D points -> convert to counts without double-counting)
          const hasAnyLesson =
            hasNumericValue(row[blk.aCntCol]) ||
            hasNumericValue(row[blk.bPtsCol]) ||
            hasNumericValue(row[blk.cPtsCol]) ||
            hasNumericValue(row[blk.dPtsCol]);

          if (hasAnyLesson) {
            const countA = hasNumericValue(row[blk.aCntCol])
              ? Math.max(0, Math.round(Math.abs(parseNumericCell(row[blk.aCntCol]))))
              : 0;
            const rawB = hasNumericValue(row[blk.bPtsCol]) ? parseNumericCell(row[blk.bPtsCol]) : 0;
            const rawC = hasNumericValue(row[blk.cPtsCol]) ? parseNumericCell(row[blk.cPtsCol]) : 0;
            const rawD = hasNumericValue(row[blk.dPtsCol]) ? parseNumericCell(row[blk.dPtsCol]) : 0;
            const countB = normalizeLessonCountFromPointsOrCount(rawB, 5);
            const countC = normalizeLessonCountFromPointsOrCount(rawC, 10);
            const countD = normalizeLessonCountFromPointsOrCount(rawD, 15);
            const totalLessonPenalty =
              computeLessonPenaltyFromDayValue(rawB, 5) +
              computeLessonPenaltyFromDayValue(rawC, 10) +
              computeLessonPenaltyFromDayValue(rawD, 15);

            extractedLessons.push({
              id: makeSafeId(`les_${weekId}_${matchedClass.id}_b${bIdx}`),
              date: dayKey,
              weekId,
              classId: matchedClass.id,
              className: matchedClass.name,
              grade: matchedClass.grade,
              countA,
              countB,
              countC,
              countD,
              totalPenalty: totalLessonPenalty,
              notes: `Nguồn: ${sheetName}!${indexToColLetter(blk.aCntCol)}${r + 1}:${indexToColLetter(blk.dPtsCol)}${r + 1}`,
              recordedByUid: actorUid,
              deleted: false,
            });
          }

          // Extract Vắng P, Vắng K, Vi phạm khác text entries
          const dayViolCells: Array<{
            ptsCol: number;
            txtCol: number;
            type: { id: string; name: string; defaultPts: number };
          }> = [
            { ptsCol: blk.pPtsCol, txtCol: blk.pTxtCol, type: { id: 'vt_vang_p', name: 'Vắng có phép (P)', defaultPts: -2 } },
            { ptsCol: blk.kPtsCol, txtCol: blk.kTxtCol, type: { id: 'vt_vang_k', name: 'Vắng không phép (K)', defaultPts: -10 } },
            { ptsCol: blk.otherPtsCol, txtCol: blk.otherTxtCol, type: { id: 'vt_khac', name: 'Vi phạm khác', defaultPts: -2 } },
          ];

          for (const dvc of dayViolCells) {
            const cellText = String(row[dvc.txtCol] || '').trim();
            if (!cellText || /^[\-\d.,\s]+$/.test(cellText)) continue;
            const ptsRaw = hasNumericValue(row[dvc.ptsCol]) ? parseNumericCell(row[dvc.ptsCol]) : 0;
            recordViolationEntry({
              violId: `hist_${weekId}_${matchedClass.name}_b${bIdx}_r${r}_c${dvc.txtCol}`,
              date: dayKey,
              weekId,
              weekNumber: weekNum,
              cls: matchedClass,
              fallbackType: dvc.type,
              cellText,
              cellPointsRaw: ptsRaw,
              sourceCell: `${sheetName}!${indexToColLetter(dvc.txtCol)}${r + 1}`,
            });
          }
        });

        // Summary cols CN, CO, CP, CQ, CR, CS, CT
        const hasClean = sumColClean >= 0 && hasNumericValue(row[sumColClean]);
        const weekendCleaningScore = hasClean ? parseNumericCell(row[sumColClean]) : 0;
        if (hasClean) {
          extractedCleaning.push({
            id: makeSafeId(`cln_${weekId}_${matchedClass.id}_wknd`),
            date: weekEndDate,
            weekId,
            classId: matchedClass.id,
            className: matchedClass.name,
            grade: matchedClass.grade,
            category: 'weekend_cleaning',
            status: weekendCleaningScore > 0 ? 'ensured' : weekendCleaningScore < 0 ? 'not_ensured' : 'not_checked',
            points: weekendCleaningScore,
            notes: `Vệ sinh cuối tuần (${sheetName}!${indexToColLetter(sumColClean)}${r + 1})`,
            recordedByUid: actorUid,
            deleted: false,
          });
        }

        const flowerNote = sumColFlowerNote >= 0 ? String(row[sumColFlowerNote] || '').trim() : '';
        const hasFlower =
          sumColFlower >= 0 && (hasNumericValue(row[sumColFlower]) || Boolean(flowerNote));
        const flowerbedScore =
          sumColFlower >= 0 && hasNumericValue(row[sumColFlower])
            ? parseNumericCell(row[sumColFlower])
            : 0;
        if (hasFlower) {
          extractedCleaning.push({
            id: makeSafeId(`cln_${weekId}_${matchedClass.id}_flw`),
            date: weekEndDate,
            weekId,
            classId: matchedClass.id,
            className: matchedClass.name,
            grade: matchedClass.grade,
            category: 'flowerbed',
            status:
              flowerbedScore > 0
                ? 'ensured'
                : flowerbedScore < 0
                ? 'not_ensured'
                : 'not_checked',
            points: flowerbedScore,
            notes: flowerNote
              ? `${sheetName}!${indexToColLetter(sumColFlowerNote)}${r + 1}: ${flowerNote}`.slice(0, 390)
              : `Bồn hoa (${sheetName}!${indexToColLetter(sumColFlower)}${r + 1})`,
            evidenceNote: flowerNote.slice(0, 290),
            recordedByUid: actorUid,
            deleted: false,
          });
        }

        const hasVol = hasNumericValue(row[sumColVolunteer]);
        const volunteerScore = hasVol ? parseNumericCell(row[sumColVolunteer]) : 0;
        if (hasVol && volunteerScore !== 0) {
          extractedBonuses.push({
            id: makeSafeId(`bon_${weekId}_${matchedClass.id}_vol`),
            weekId,
            classId: matchedClass.id,
            className: matchedClass.name,
            grade: matchedClass.grade,
            category: 'volunteer',
            date: weekEndDate,
            points: volunteerScore,
            reason: `Lao động tình nguyện (${sheetName}!${indexToColLetter(sumColVolunteer)}${r + 1})`,
            recordedByUid: actorUid,
            deleted: false,
          });
        }

        const hasTheme = hasNumericValue(row[sumColTheme]);
        const themeScore = hasTheme ? parseNumericCell(row[sumColTheme]) : 0;
        if (hasTheme && themeScore !== 0) {
          extractedBonuses.push({
            id: makeSafeId(`bon_${weekId}_${matchedClass.id}_thm`),
            weekId,
            classId: matchedClass.id,
            className: matchedClass.name,
            grade: matchedClass.grade,
            category: 'theme',
            date: weekEndDate,
            points: themeScore,
            reason: `Điểm chủ điểm tuần (${sheetName}!${indexToColLetter(sumColTheme)}${r + 1})`,
            recordedByUid: actorUid,
            deleted: false,
          });
        }

        const componentTotal =
          200 + dailyTotal + weekendCleaningScore + flowerbedScore + volunteerScore + themeScore;
        const totalScore = hasNumericValue(row[sumColTotal])
          ? parseNumericCell(row[sumColTotal])
          : componentTotal;
        const rawRank = hasValue(row[sumColRank]) ? parseRankCell(row[sumColRank]) : 0;

        const resId = makeSafeId(`${weekId}_${matchedClass.id}`);
        if (existingResultById.has(resId)) duplicateSkippedCount += 1;

        const existingRes = existingResultById.get(resId);
        if (existingRes) {
          conflicts.push({
            weekId,
            weekNumber: weekNum,
            classId: matchedClass.id,
            className: matchedClass.name,
            existingTotal: existingRes.totalScore,
            excelTotal: totalScore,
            existingRank: existingRes.rank,
            excelRank: rawRank,
            differs: existingRes.totalScore !== totalScore || existingRes.rank !== rawRank,
          });
        }

        sheetResults.push({
          id: resId,
          weekId,
          weekNumber: weekNum,
          classId: matchedClass.id,
          className: matchedClass.name,
          grade: matchedClass.grade,
          studentCount,
          startScore: 200,
          dayScores,
          dailyViolationTotal: dailyTotal,
          lessonPenalty: 0, // Already embedded inside daily totals O/AD/AS/BH/BW/CL
          weekendCleaningScore,
          flowerbedScore,
          volunteerScore,
          movementScore: 0,
          themeScore,
          otherScore: 0,
          totalScore,
          rank: rawRank,
          isTopOfGrade: rawRank === 1,
          needsLaborPenalty: totalScore < 150,
          published: true,
          isHistoricalSnapshot: true,
        });
      }

      const finalizedSheetResults = fillMissingRanksByGrade(sheetResults);
      weeklyResults.push(...finalizedSheetResults);

      // Reconciliation check against Excel totals & ranks
      const calcRankedById = new Map<string, number>();
      (['10', '11', '12'] as GradeLevel[]).forEach((g) => {
        assignExcelRanks(finalizedSheetResults.filter((x) => x.grade === g)).forEach((x) =>
          calcRankedById.set(x.id, x.rank)
        );
      });
      for (const r of finalizedSheetResults) {
        const compSum =
          r.startScore +
          (r.dailyViolationTotal || 0) +
          (r.weekendCleaningScore || 0) +
          (r.flowerbedScore || 0) +
          (r.volunteerScore || 0) +
          (r.themeScore || 0);
        const sDiff = Number((r.totalScore - compSum).toFixed(2));
        const cRank = calcRankedById.get(r.id) || r.rank;
        const rDiff = r.rank - cRank;
        reconciliation.push({
          weekId: r.weekId,
          weekNumber: r.weekNumber,
          classId: r.classId,
          className: r.className,
          grade: r.grade,
          excelTotalScore: r.totalScore,
          computedSumScore: compSum,
          scoreDiff: sDiff,
          excelRank: r.rank,
          computedRank: cRank,
          rankDiff: rDiff,
          hasDiscrepancy: Math.abs(sDiff) > 0.01 || rDiff !== 0,
        });
      }

      sheets.push({
        sheetName,
        type: 'week',
        weekNumber: weekNum,
        structureType: isDailyW3 ? 'daily_4_w3' : 'daily_6_w4_14',
        statusNote: `Đã phân tích ${finalizedSheetResults.length} lớp (${
          isDailyW3 ? '4 khối ngày A–BG + BI–BL' : '6 khối ngày B–CL + CN–CT'
        }).`,
        detectedColumns: isDailyW3
          ? 'A–N, P–AC, AE–AR, AT–BG · BI–BL'
          : 'B–O..BY–CL · CN, CO, CP, CQ, CR, CS, CT',
        rowCount: matrix.length,
        classRowsCount: finalizedSheetResults.length,
        selected: true,
      });
      continue;
    }

    // Fallback simple summary table for a single-week sheet if columns < threshold
    let headerRowIndex = -1;
    let colClass = -1;
    let colTotal = -1;
    let colRank = -1;
    for (let r = 0; r < Math.min(10, matrix.length); r += 1) {
      const row = matrix[r] || [];
      for (let c = 0; c < row.length; c += 1) {
        const tNorm = removeVietnameseTones(String(row[c] || '')).trim();
        if (tNorm === 'lop' || tNorm === 'ten lop') {
          colClass = c;
          headerRowIndex = r;
        }
        if (tNorm.includes('tong diem') || tNorm === 'diem' || tNorm === 'diem so') colTotal = c;
        if (tNorm === 'hang' || tNorm.includes('thu hang') || tNorm.includes('xep hang')) colRank = c;
      }
    }

    const weekObj: CompetitionWeek = {
      id: weekId,
      weekNumber: weekNum,
      name: `TUẦN ${String(weekNum).padStart(2, '0')}`,
      schoolYearId,
      startDate: expectedCal.startDate,
      endDate: expectedCal.endDate,
      activeDays: expectedCal.expectedDays,
      holidays: [],
      startScore: 200,
      themeName: extractedThemeName,
      status: 'finalized',
      published: true,
      isHistorical: true,
      laborPenaltyEnabled: true,
      laborPenaltyThreshold: 150,
      notes: `Nhập từ sheet "${sheetName}"`,
    };

    for (let r = Math.max(0, headerRowIndex + 1); r < matrix.length; r += 1) {
      const row = matrix[r] || [];
      const clsKey = colClass >= 0 ? String(row[colClass] || '').trim().toUpperCase().replace(/\s+/g, '') : '';
      const matchedClass = classByName.get(clsKey);
      if (!matchedClass || colTotal < 0 || !hasNumericValue(row[colTotal])) continue;
      if (seenClassIdsInSheet.has(matchedClass.id)) continue;
      seenClassIdsInSheet.add(matchedClass.id);

      const totalScore = parseNumericCell(row[colTotal]);
      const rawRank = colRank >= 0 ? parseRankCell(row[colRank]) : 0;
      const resId = makeSafeId(`${weekId}_${matchedClass.id}`);
      if (existingResultById.has(resId)) duplicateSkippedCount += 1;

      sheetResults.push({
        id: resId,
        weekId,
        weekNumber: weekNum,
        classId: matchedClass.id,
        className: matchedClass.name,
        grade: matchedClass.grade,
        studentCount: matchedClass.studentCount,
        startScore: 200,
        dayScores: {},
        dailyViolationTotal: 0,
        lessonPenalty: 0,
        weekendCleaningScore: 0,
        flowerbedScore: 0,
        volunteerScore: 0,
        movementScore: 0,
        themeScore: 0,
        otherScore: totalScore - 200,
        totalScore,
        rank: rawRank,
        isTopOfGrade: rawRank === 1,
        needsLaborPenalty: totalScore < 150,
        published: true,
        isHistoricalSnapshot: true,
      });
    }

    if (sheetResults.length > 0) {
      weeks.push(weekObj);
      const finalized = fillMissingRanksByGrade(sheetResults);
      weeklyResults.push(...finalized);
      sheets.push({
        sheetName,
        type: 'week',
        weekNumber: weekNum,
        structureType: 'summary_matrix',
        statusNote: `Đã phân tích ${finalized.length} lớp từ bảng rút gọn.`,
        detectedColumns: 'Lớp · Tổng điểm · Hạng',
        rowCount: matrix.length,
        classRowsCount: finalized.length,
        selected: true,
      });
    } else {
      sheets.push({
        sheetName,
        type: 'unknown',
        weekNumber: weekNum,
        statusNote: 'Không tìm thấy dòng lớp hợp lệ.',
        detectedColumns: 'Không xác định',
        rowCount: matrix.length,
        classRowsCount: 0,
        selected: false,
      });
    }
  }

  return {
    fileName,
    sheets,
    weeks,
    weeklyResults,
    extractedViolations,
    extractedLessons,
    extractedCleaning,
    extractedBonuses,
    teachers,
    warnings,
    dateIssues,
    pendingStudentConfirmations,
    reconciliation,
    conflicts,
    gvcnCrossRef,
    missingWeek9Notice,
    duplicateSkippedCount,
    pendingConfirmationCount,
  };
}

/**
 * Applies Admin-confirmed date corrections onto weeks, results, violations, and lessons
 * only AFTER the Admin explicitly reviews & confirms the date issue items.
 */
export function applyConfirmedDateOverrides(
  preview: HistoricalImportPreview,
  confirmedDateIssues: DateIssueItem[]
): HistoricalImportPreview {
  const overrideByWeekBlock = new Map<string, string>();
  const oldDateToNewDateByWeek = new Map<string, Map<string, string>>();

  for (const issue of confirmedDateIssues) {
    if (!issue.confirmed || !issue.selectedDateISO) continue;
    overrideByWeekBlock.set(`${issue.weekId}__b${issue.blockIndex}`, issue.selectedDateISO);
    if (issue.parsedDateISO && issue.parsedDateISO !== issue.selectedDateISO) {
      const m = oldDateToNewDateByWeek.get(issue.weekId) || new Map<string, string>();
      m.set(issue.parsedDateISO, issue.selectedDateISO);
      oldDateToNewDateByWeek.set(issue.weekId, m);
    }
  }

  if (overrideByWeekBlock.size === 0) return preview;

  const updatedWeeks = preview.weeks.map((wk) => {
    const newDays = wk.activeDays.map((d, bIdx) => {
      const direct = overrideByWeekBlock.get(`${wk.id}__b${bIdx}`);
      return direct || d;
    });
    return {
      ...wk,
      activeDays: newDays,
      startDate: newDays[0] || wk.startDate,
      endDate: newDays[newDays.length - 1] || wk.endDate,
    };
  });

  const updatedResults = preview.weeklyResults.map((res) => {
    const dateMap = oldDateToNewDateByWeek.get(res.weekId);
    if (!dateMap || !res.dayScores) return res;
    const nextDayScores: Record<string, number> = {};
    for (const [k, v] of Object.entries(res.dayScores)) {
      nextDayScores[dateMap.get(k) || k] = v;
    }
    return { ...res, dayScores: nextDayScores };
  });

  const updatedLessons = preview.extractedLessons.map((les) => {
    const blockMatch = les.id.match(/_b(\d+)$/);
    if (blockMatch) {
      const direct = overrideByWeekBlock.get(`${les.weekId}__b${blockMatch[1]}`);
      if (direct) return { ...les, date: direct };
    }
    return les;
  });

  const updatedViolations = preview.extractedViolations.map((viol) => {
    const blockMatch = viol.id.match(/_b(\d+)_r/);
    if (blockMatch) {
      const direct = overrideByWeekBlock.get(`${viol.weekId}__b${blockMatch[1]}`);
      if (direct) return { ...viol, date: direct };
    }
    return viol;
  });

  return {
    ...preview,
    weeks: updatedWeeks,
    weeklyResults: updatedResults,
    extractedLessons: updatedLessons,
    extractedViolations: updatedViolations,
    dateIssues: confirmedDateIssues,
  };
}

/**
 * Exports an Excel workbook listing all dates & student records that require Admin confirmation
 * ("Nút tải danh sách dữ liệu cần xác nhận").
 */
export function exportConfirmationListExcel(preview: HistoricalImportPreview, schoolName: string) {
  const wb = XLSX.utils.book_new();

  const dateRows = [
    [`${schoolName} — DANH SÁCH NGÀY THÁNG CẦN XÁC NHẬN`],
    [`File nguồn: ${preview.fileName}`],
    [],
    ['Tuần', 'Sheet', 'Khối ngày', 'Tiêu đề gốc trong Excel', 'Ngày đề xuất', 'Lý do cần xác nhận', 'Trạng thái'],
    ...preview.dateIssues.map((d) => [
      `Tuần ${String(d.weekNumber).padStart(2, '0')}`,
      d.sheetName,
      d.blockLabel,
      d.rawHeader,
      formatDateDDMMYYYY(d.selectedDateISO),
      d.reason,
      d.confirmed ? 'Đã xác nhận' : 'Chờ xác nhận',
    ]),
  ];
  const wsDates = XLSX.utils.aoa_to_sheet(dateRows);
  XLSX.utils.book_append_sheet(wb, wsDates, 'Ngay_thang_can_xac_nhan');

  const studentRows = [
    [`${schoolName} — DANH SÁCH BẢN GHI HỌC SINH CẦN XÁC NHẬN`],
    [`File nguồn: ${preview.fileName}`],
    [],
    ['Tuần', 'Lớp', 'Ngày', 'Loại vi phạm', 'Nội dung gốc', 'Ô Excel nguồn', 'Lý do cần xác nhận'],
    ...preview.pendingStudentConfirmations.map((p) => [
      `Tuần ${String(p.weekNumber).padStart(2, '0')}`,
      p.className,
      formatDateDDMMYYYY(p.date),
      p.violationTypeName,
      p.rawText,
      p.sourceCell,
      p.reason,
    ]),
  ];
  const wsStudents = XLSX.utils.aoa_to_sheet(studentRows);
  XLSX.utils.book_append_sheet(wb, wsStudents, 'Hoc_sinh_can_xac_nhan');

  XLSX.writeFile(wb, `Can_xac_nhan_${preview.fileName.replace(/\.xlsx?$/i, '')}.xlsx`);
}
