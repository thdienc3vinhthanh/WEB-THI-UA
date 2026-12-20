import ExcelJS from 'exceljs';
import {
  ActivityParticipation,
  BonusRecord,
  CleaningRecord,
  CompetitionWeek,
  GradeLevel,
  HistoricalSheetSnapshot,
  LessonRecord,
  SchoolClass,
  SettingPublic,
  Student,
  ViolationRecord,
  WeeklyResult,
  WeeklyTheme,
} from '../types';
import {
  buildCompetitionWeekDays,
  buildDuplicateStudentNameKeys,
  formatDateDDMMYYYY,
  formatStudentNameWithDobIfDuplicate,
  getDayOfWeekNumber,
  removeVietnameseTones,
} from '../utils/vietnamese';
import { applyHistoricalSheetSnapshotToWorkbook } from './historicalSheetSnapshot';
import { computeClassWeeklyResult, rankWeeklyResultsByGrade } from './scoring';

const FONT_NAME = 'Times New Roman';

// Exact 31-class sequence matching attached template (Section 3)
export const LEGACY_ORDERED_CLASSES: Array<{ name: string; grade: GradeLevel; stt: number; row: number }> = [
  // KHỐI 12: Rows 9-19
  ...['12A1', '12A2', '12A3', '12A4', '12A5', '12B1', '12B2', '12C1', '12C2', '12C3', '12C4'].map(
    (name, idx) => ({ name, grade: '12' as GradeLevel, stt: idx + 1, row: 9 + idx })
  ),
  // Row 20: Grade 11 separator
  // KHỐI 11: Rows 21-30
  ...['11A1', '11A2', '11A3', '11A4', '11A5', '11A6', '11B1', '11B2', '11C1', '11C2'].map(
    (name, idx) => ({ name, grade: '11' as GradeLevel, stt: idx + 1, row: 21 + idx })
  ),
  // Row 31: Grade 10 separator
  // KHỐI 10: Rows 32-41
  ...['10A1', '10A2', '10A3', '10A4', '10A5', '10A6', '10A7', '10B', '10C1', '10C2'].map(
    (name, idx) => ({ name, grade: '10' as GradeLevel, stt: idx + 1, row: 32 + idx })
  ),
];

const BORDER_THIN: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF475569' } },
  left: { style: 'thin', color: { argb: 'FF475569' } },
  bottom: { style: 'thin', color: { argb: 'FF475569' } },
  right: { style: 'thin', color: { argb: 'FF475569' } },
};

const BORDER_MED_OUTLINE: Partial<ExcelJS.Borders> = {
  top: { style: 'medium', color: { argb: 'FF1E293B' } },
  left: { style: 'thin', color: { argb: 'FF475569' } },
  bottom: { style: 'medium', color: { argb: 'FF1E293B' } },
  right: { style: 'thin', color: { argb: 'FF475569' } },
};

const DAY_BLOCK_THEMES: Array<{ label: string; expectedDow: number; headerFill: string; subFill: string }> = [
  { label: 'THỨ SÁU', expectedDow: 5, headerFill: 'FFE0F2FE', subFill: 'FFF0F9FF' },
  { label: 'THỨ BẢY', expectedDow: 6, headerFill: 'FFDCFCE7', subFill: 'FFF0FDF4' },
  { label: 'THỨ HAI', expectedDow: 1, headerFill: 'FFFEF9C3', subFill: 'FFFEFCE8' },
  { label: 'THỨ BA', expectedDow: 2, headerFill: 'FFFCE7F3', subFill: 'FFFDF2F8' },
  { label: 'THỨ TƯ', expectedDow: 3, headerFill: 'FFEDE9FE', subFill: 'FFF5F3FF' },
  { label: 'THỨ NĂM', expectedDow: 4, headerFill: 'FFFFEDD5', subFill: 'FFFFF7ED' },
];

const WEEK3_DAY_THEMES = DAY_BLOCK_THEMES.slice(2, 6); // Thứ Hai .. Thứ Năm

function colLetter(colNum: number): string {
  let n = colNum;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function safeLineHeight(texts: Array<string | null | undefined>, colWidths: number[], baseHeight = 22): number {
  let maxLines = 1;
  texts.forEach((txt, idx) => {
    if (!txt) return;
    const width = Math.max(10, colWidths[idx] || 22);
    const paragraphs = String(txt).split('\n');
    let lines = 0;
    for (const p of paragraphs) {
      lines += Math.max(1, Math.ceil((p.length + 1) / Math.max(8, width - 2)));
    }
    if (lines > maxLines) maxLines = lines;
  });
  return Math.max(baseHeight, maxLines * 14.5 + 6);
}

function resolveStudentFullName(
  v: ViolationRecord,
  classStudentMap: Map<string, Student>,
  duplicateNameKeys: Set<string>
): string {
  const student = v.studentId ? classStudentMap.get(v.studentId) : undefined;
  return formatStudentNameWithDobIfDuplicate(student, v.studentName || '', duplicateNameKeys);
}

function extractCleanUserNote(v: ViolationRecord): string {
  const n = (v.notes || '').trim();
  if (!n) return '';
  // Skip auto-generated Excel import provenance boilerplate
  if (n.startsWith('Nguồn:') || n.startsWith('Tổng hợp tuần')) {
    return '';
  }
  return n;
}

function getOtherViolationShortGroup(v: ViolationRecord): string {
  const id = v.violationTypeId || '';
  const norm = removeVietnameseTones(v.violationTypeName || '');
  if (id === 'vt_di_tre' || norm.includes('di tre') || norm.includes('di hoc tre')) return 'Trễ';
  if (id === 'vt_dong_phuc' || norm.includes('dong phuc')) return 'KĐP';
  if (id === 'vt_phu_hieu' || norm.includes('phu hieu')) return 'Không phù hiệu';
  if (id === 'vt_giay_dep' || norm.includes('giay dep')) return 'Giày dép';
  if (id === 'vt_dien_thoai' || norm.includes('dien thoai') || norm === 'dtdd') return 'SDĐT';
  if (id === 'vt_cup_tiet' || norm.includes('cup tiet')) return 'Cúp tiết';
  if (id === 'vt_xin_ve' || norm.includes('xin ve')) return 'Xin về';
  return (v.violationTypeName || 'Khác').trim();
}

function isAbsenceP(v: ViolationRecord): boolean {
  const norm = removeVietnameseTones(v.violationTypeName || '');
  return (
    v.violationTypeId === 'vt_vang_p' ||
    (v.violationTypeName || '').includes('(P)') ||
    norm.includes('vang co phep')
  );
}

function isAbsenceK(v: ViolationRecord): boolean {
  const norm = removeVietnameseTones(v.violationTypeName || '');
  return (
    v.violationTypeId === 'vt_vang_k' ||
    (v.violationTypeName || '').includes('(K)') ||
    norm.includes('khong phep')
  );
}

interface OtherStyledLine {
  text: string;
  color: string;
}

function getOtherLineColorArgb(lineText: string): string {
  const stripped = lineText.replace(/^-\s*/, '').trim();
  const colonIdx = stripped.indexOf(':');
  const parenIdx = stripped.indexOf('(');
  let cutIdx = stripped.length;
  if (colonIdx >= 0 && parenIdx >= 0) cutIdx = Math.min(colonIdx, parenIdx);
  else if (colonIdx >= 0) cutIdx = colonIdx;
  else if (parenIdx >= 0) cutIdx = parenIdx;
  const normLabel = removeVietnameseTones(stripped.slice(0, cutIdx));
  const normFull = removeVietnameseTones(stripped);

  if (normLabel.startsWith('xin ve')) return 'FF0000FF'; // Blue (0,0,255)
  if (normLabel === 'sddt' || normLabel.startsWith('sddt') || normLabel.includes('su dung dien thoai')) {
    return 'FF008000'; // Green (0,128,0)
  }
  if (normLabel.startsWith('ve sinh hang ngay')) return 'FFFF00FF'; // Purple (255,0,255)
  if (normLabel.includes('khong nop sdb') || normFull.startsWith('khong nop sdb')) {
    return 'FFFF0000'; // Red (255,0,0)
  }
  return 'FF0F172A';
}

function applyOtherCellRichText(
  cell: ExcelJS.Cell,
  lines: OtherStyledLine[],
  fill?: string
) {
  applyCellStyle(cell, { align: 'left', wrap: true, size: 10, fill });
  if (!lines || lines.length === 0) {
    cell.value = null;
    return;
  }
  cell.value = {
    richText: lines.map((item, idx) => ({
      text: idx < lines.length - 1 ? `${item.text}\n` : item.text,
      font: {
        name: FONT_NAME,
        size: 10,
        color: { argb: item.color },
      },
    })),
  };
}

function extractOriginalRawCellText(list: ViolationRecord[]): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const v of list) {
    const raw = (v.rawText || '').trim();
    if (raw) {
      // Strip import provenance prefix like "TUẦN 14!F9: "
      const stripped = raw.replace(/^[^!:]{1,40}![A-Z]{1,3}\d{1,4}\s*:\s*/i, '').trim();
      if (stripped && !seen.has(stripped)) {
        seen.add(stripped);
        parts.push(stripped);
        continue;
      }
    }
    const fallback = (v.studentName || '').trim();
    if (fallback && !seen.has(fallback)) {
      seen.add(fallback);
      parts.push(fallback);
    }
  }
  return parts.join('\n');
}

interface DayCellAggregation {
  ptsP: number | null;
  textP: string;
  ptsK: number | null;
  textK: string;
  countA: number | null;
  ptsB: number | null;
  ptsC: number | null;
  ptsD: number | null;
  ptsOther: number | null;
  textOther: string;
  otherRichLines: OtherStyledLine[];
  componentSum: number;
  dayTotal: number | null;
  canUseDayFormula: boolean;
}

function aggregateClassDayData(params: {
  dayISO: string;
  clsId: string;
  weekViolations: ViolationRecord[];
  weekLessons: LessonRecord[];
  weekBonuses: BonusRecord[];
  weekCleaning?: CleaningRecord[];
  classStudentMap: Map<string, Student>;
  websiteDayScore?: number;
  isHistoricalSnapshot?: boolean;
  useLiveWeekRules: boolean;
  allowPersonalDetails: boolean;
}): DayCellAggregation {
  const {
    dayISO,
    clsId,
    weekViolations,
    weekLessons,
    weekBonuses,
    weekCleaning = [],
    classStudentMap,
    websiteDayScore,
    isHistoricalSnapshot,
    useLiveWeekRules,
    allowPersonalDetails,
  } = params;

  const dayViols = weekViolations.filter(
    (v) =>
      !v.deleted &&
      v.classId === clsId &&
      v.date === dayISO &&
      (!useLiveWeekRules || v.includedInDayTotal !== false)
  );
  const dayLessons = weekLessons.filter(
    (l) => !l.deleted && l.classId === clsId && l.date === dayISO
  );
  const dayAdjustments = weekBonuses.filter(
    (b) => !b.deleted && b.classId === clsId && b.category === 'daily_adjustment' && b.date === dayISO
  );
  const dayDailyCleaning = weekCleaning.filter(
    (c) =>
      !c.deleted &&
      c.classId === clsId &&
      c.date === dayISO &&
      c.category !== 'weekend_cleaning' &&
      c.category !== 'flowerbed' &&
      c.category !== 'volunteer_labor' &&
      c.status !== 'not_checked'
  );

  // Separate P, K, and Other violations
  const pViols = dayViols.filter(isAbsenceP);
  const kViols = dayViols.filter(isAbsenceK);
  const otherViols = dayViols.filter((v) => !isAbsenceP(v) && !isAbsenceK(v));

  const duplicateNameKeys = buildDuplicateStudentNameKeys(classStudentMap.values());

  const formatStudentListSemicolon = (list: ViolationRecord[]): string => {
    if (!allowPersonalDetails || list.length === 0) return '';
    // Merge counts if the same resolved student appears multiple times in the same error
    const grouped = new Map<string, { name: string; count: number; extraNotes: string[] }>();
    for (const v of list) {
      const name = resolveStudentFullName(v, classStudentMap, duplicateNameKeys);
      if (!name) continue;
      const key = v.studentId && classStudentMap.has(v.studentId) ? v.studentId : `raw:${name}`;
      const existing = grouped.get(key) || { name, count: 0, extraNotes: [] };
      existing.count += v.count || 1;
      const note = extractCleanUserNote(v);
      if (note && !existing.extraNotes.includes(note)) {
        existing.extraNotes.push(note);
      }
      grouped.set(key, existing);
    }
    return Array.from(grouped.values())
      .map((item) => {
        const countPart = item.count > 1 ? `-${item.count}` : '';
        const notePart = item.extraNotes.length > 0 ? ` [${item.extraNotes.join('; ')}]` : '';
        return `${item.name}${countPart}${notePart}`;
      })
      .join('; ');
  };

  const sumViolationPts = (list: ViolationRecord[]): number | null => {
    if (list.length === 0) return null;
    const sum = list.reduce((acc, v) => acc + (v.totalPoints || 0), 0);
    return sum;
  };

  const rawPtsP = sumViolationPts(pViols);
  const ptsP = useLiveWeekRules && rawPtsP === 0 ? null : rawPtsP;
  const textP = !allowPersonalDetails
    ? ''
    : useLiveWeekRules
    ? formatStudentListSemicolon(pViols)
    : extractOriginalRawCellText(pViols);

  const rawPtsK = sumViolationPts(kViols);
  const ptsK = useLiveWeekRules && rawPtsK === 0 ? null : rawPtsK;
  const textK = !allowPersonalDetails
    ? ''
    : useLiveWeekRules
    ? formatStudentListSemicolon(kViols)
    : extractOriginalRawCellText(kViols);

  // Sổ đầu bài
  let countA: number | null = null;
  let ptsB: number | null = null;
  let ptsC: number | null = null;
  let ptsD: number | null = null;
  let dayLessonPenalty = 0;
  if (dayLessons.length > 0) {
    const sumA = dayLessons.reduce((a, l) => a + (l.countA || 0), 0);
    const sumB = dayLessons.reduce((a, l) => a + (l.countB || 0), 0);
    const sumC = dayLessons.reduce((a, l) => a + (l.countC || 0), 0);
    const sumD = dayLessons.reduce((a, l) => a + (l.countD || 0), 0);
    countA = sumA;
    ptsB = sumB > 0 ? -(sumB * 5) : null;
    ptsC = sumC > 0 ? -(sumC * 10) : null;
    ptsD = sumD > 0 ? -(sumD * 15) : null;
    dayLessonPenalty = dayLessons.reduce(
      (a, l) =>
        a + (l.totalPenalty ?? -((l.countB || 0) * 5 + (l.countC || 0) * 10 + (l.countD || 0) * 15)),
      0
    );
  }

  // Group other violations by error type + daily cleaning (Week 15+ rules ONLY; Weeks 1-14 preserve uploaded text)
  const adjSum = useLiveWeekRules ? dayAdjustments.reduce((a, b) => a + (b.points || 0), 0) : 0;
  const rawOtherViolSum = otherViols.reduce((a, v) => a + (v.totalPoints || 0), 0);
  const dailyCleaningSum = useLiveWeekRules
    ? dayDailyCleaning.reduce((a, c) => a + (c.points || 0), 0)
    : 0;
  const significantDailyCleaning = useLiveWeekRules
    ? dayDailyCleaning.filter(
        (c) =>
          (c.points || 0) !== 0 ||
          c.status === 'not_ensured' ||
          Boolean((c.notes || '').trim()) ||
          Boolean((c.evidenceNote || '').trim())
      )
    : [];
  const hasOtherData = useLiveWeekRules
    ? otherViols.length > 0 || dayAdjustments.length > 0 || significantDailyCleaning.length > 0
    : otherViols.length > 0;
  const combinedOtherPts = rawOtherViolSum + adjSum + dailyCleaningSum;
  const ptsOther: number | null = hasOtherData
    ? useLiveWeekRules && combinedOtherPts === 0
      ? null
      : combinedOtherPts
    : null;

  let textOther = '';
  let otherRichLines: OtherStyledLine[] = [];
  if (allowPersonalDetails && hasOtherData) {
    if (!useLiveWeekRules) {
      textOther = extractOriginalRawCellText(otherViols);
    } else {
      const groupOrder = ['Trễ', 'KĐP', 'Không phù hiệu', 'Giày dép', 'SDĐT', 'Cúp tiết', 'Xin về'];
      const byGroup = new Map<string, ViolationRecord[]>();
      for (const v of otherViols) {
        const grp = getOtherViolationShortGroup(v);
        const arr = byGroup.get(grp) || [];
        arr.push(v);
        byGroup.set(grp, arr);
      }
      const sortedGroupNames = Array.from(byGroup.keys()).sort((a, b) => {
        const ia = groupOrder.indexOf(a);
        const ib = groupOrder.indexOf(b);
        if (ia >= 0 && ib >= 0) return ia - ib;
        if (ia >= 0) return -1;
        if (ib >= 0) return 1;
        return a.localeCompare(b, 'vi');
      });

      const lines: string[] = sortedGroupNames
        .map((grp) => {
          const names = formatStudentListSemicolon(byGroup.get(grp) || []);
          return names ? `- ${grp}: ${names}.` : '';
        })
        .filter(Boolean);

      const dailyCleaningLabels: Record<string, string> = {
        classroom: 'Vệ sinh hằng ngày',
        hallway: 'Vệ sinh hành lang',
        assigned_area: 'Khu vực phân công',
        campus_landscape: 'Cảnh quan trường học',
      };
      for (const c of significantDailyCleaning) {
        const catLabel = dailyCleaningLabels[c.category] || 'Vệ sinh hằng ngày';
        const statusLabel = c.status === 'not_ensured' ? 'Chưa đảm bảo' : 'Đảm bảo';
        const noteParts = [c.notes?.trim(), c.evidenceNote?.trim()].filter((x): x is string => Boolean(x));
        const uniqueNotes = Array.from(new Set(noteParts));
        const noteText = uniqueNotes.length > 0 ? ` (${uniqueNotes.join('; ')})` : '';
        const ptsText = c.points !== 0 ? ` (${c.points > 0 ? `+${c.points}` : c.points}đ)` : '';
        lines.push(`- ${catLabel}: ${statusLabel}${ptsText}${noteText}`);
      }

      for (const b of dayAdjustments) {
        if (b.reason) {
          const sign = b.points > 0 ? `+${b.points}` : `${b.points}`;
          const normReason = removeVietnameseTones(b.reason);
          if (normReason.includes('khong nop sdb')) {
            lines.push(`- ${b.reason} (${sign}đ)`);
          } else {
            lines.push(`- Điều chỉnh (${sign}đ): ${b.reason}`);
          }
        }
      }
      textOther = lines.join('\n');
      otherRichLines = lines.map((line) => ({
        text: line,
        color: getOtherLineColorArgb(line),
      }));
    }
  }

  const componentSum =
    (ptsP ?? 0) + (ptsK ?? 0) + (ptsB ?? 0) + (ptsC ?? 0) + (ptsD ?? 0) + (ptsOther ?? 0);
  const hasAnyCellData =
    ptsP !== null ||
    ptsK !== null ||
    countA !== null ||
    ptsB !== null ||
    ptsC !== null ||
    ptsD !== null ||
    ptsOther !== null;

  // In historical snapshots, dayScores[dayISO] already includes lesson penalties;
  // in live computed WeeklyResults, dayScores[dayISO] only holds violations + daily_adjustments + daily cleaning.
  const effectiveWebsiteDayScore =
    websiteDayScore !== undefined
      ? isHistoricalSnapshot
        ? websiteDayScore
        : websiteDayScore + dayLessonPenalty
      : undefined;

  let dayTotal: number | null = null;
  if (useLiveWeekRules) {
    dayTotal = componentSum;
  } else if (effectiveWebsiteDayScore !== undefined) {
    dayTotal = effectiveWebsiteDayScore;
  } else if (hasAnyCellData) {
    dayTotal = componentSum;
  }

  const canUseDayFormula = useLiveWeekRules
    ? true
    : dayTotal !== null && hasAnyCellData && Math.abs(componentSum - dayTotal) < 0.001;

  return {
    ptsP,
    textP,
    ptsK,
    textK,
    countA,
    ptsB,
    ptsC,
    ptsD,
    ptsOther,
    textOther,
    otherRichLines,
    componentSum,
    dayTotal,
    canUseDayFormula,
  };
}

/**
 * Resolves the 6 actual dates matching Fri, Sat, Mon, Tue, Wed, Thu for a week
 * (respecting special schedules like Week 10: 30/10, 31/10, 09/11, 10/11, 11/11, 12/11).
 */
export function resolveWeekDaysForBlocks(
  week: CompetitionWeek,
  dayScoresExamples: Array<Record<string, number> | undefined>,
  blockCount: 6 | 4
): string[] {
  const expectedDows = blockCount === 6 ? [5, 6, 1, 2, 3, 4] : [1, 2, 3, 4];
  const candidatePool: string[] = [];

  const pushUnique = (d: string) => {
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !candidatePool.includes(d)) {
      candidatePool.push(d);
    }
  };

  for (const d of week.activeDays || []) pushUnique(d);
  for (const ds of dayScoresExamples) {
    if (!ds) continue;
    for (const k of Object.keys(ds)) pushUnique(k);
  }
  if (candidatePool.length < blockCount && week.startDate) {
    const generated = buildCompetitionWeekDays(week.startDate, week.endDate).activeDays;
    for (const d of generated) pushUnique(d);
  }

  const assigned: Array<string | null> = new Array(blockCount).fill(null);
  const used = new Set<string>();

  // Pass 1: Match by actual day-of-week
  for (let i = 0; i < blockCount; i += 1) {
    const dow = expectedDows[i];
    const found = candidatePool.find((d) => !used.has(d) && getDayOfWeekNumber(d) === dow);
    if (found) {
      assigned[i] = found;
      used.add(found);
    }
  }

  // Pass 2: Fill remaining unassigned slots sequentially from unused candidates (handles special imported dates)
  const remaining = candidatePool.filter((d) => !used.has(d));
  for (let i = 0; i < blockCount; i += 1) {
    if (!assigned[i] && remaining.length > 0) {
      assigned[i] = remaining.shift()!;
    }
  }

  // Pass 3: Fallback from week.startDate if still incomplete
  if (assigned.some((x) => !x) && week.startDate) {
    const fallback = buildCompetitionWeekDays(week.startDate).activeDays;
    for (let i = 0; i < blockCount; i += 1) {
      if (!assigned[i]) {
        assigned[i] = fallback[i] || week.startDate;
      }
    }
  }

  return assigned.map((d) => d || week.startDate);
}

/**
 * Checks if a week has any real data on the website ("Không tự tạo sheet cho tuần không có dữ liệu").
 */
export function weekHasExportableData(params: {
  week: CompetitionWeek;
  weeklyResults: WeeklyResult[];
  violations: ViolationRecord[];
  lessonRecords: LessonRecord[];
  cleaningRecords: CleaningRecord[];
  bonusRecords: BonusRecord[];
  participations: ActivityParticipation[];
}): boolean {
  const { week, weeklyResults, violations, lessonRecords, cleaningRecords, bonusRecords, participations } =
    params;
  const wId = week.id;
  return (
    weeklyResults.some((r) => r.weekId === wId) ||
    violations.some((v) => !v.deleted && v.weekId === wId) ||
    lessonRecords.some((l) => !l.deleted && l.weekId === wId) ||
    cleaningRecords.some((c) => !c.deleted && c.weekId === wId) ||
    bonusRecords.some((b) => !b.deleted && b.weekId === wId) ||
    participations.some((p) => !p.deleted && p.weekId === wId)
  );
}

/**
 * Resolves final WeeklyResults for all 31 classes in a given week,
 * preserving finalized/historical snapshot totals & ranks 100%, or computing live results for active weeks.
 */
function resolveWeekResultsByClassId(params: {
  week: CompetitionWeek;
  classesByName: Map<string, SchoolClass>;
  weeklyResults: WeeklyResult[];
  violations: ViolationRecord[];
  lessonRecords: LessonRecord[];
  cleaningRecords: CleaningRecord[];
  participations: ActivityParticipation[];
  bonusRecords: BonusRecord[];
  themes: WeeklyTheme[];
  isAdmin: boolean;
  isPublic?: boolean;
}): Map<string, WeeklyResult> {
  const {
    week,
    classesByName,
    weeklyResults,
    violations,
    lessonRecords,
    cleaningRecords,
    participations,
    bonusRecords,
    themes,
    isAdmin,
    isPublic = false,
  } = params;

  const theme = themes.find((t) => t.id === week.themeId);
  const rawList: WeeklyResult[] = [];

  for (const spec of LEGACY_ORDERED_CLASSES) {
    const cls = classesByName.get(spec.name) || {
      id: `class_${spec.name}`,
      name: spec.name,
      grade: spec.grade,
      studentCount: 0,
      active: true,
      schoolYearId: week.schoolYearId,
    };
    const existing = weeklyResults.find((r) => r.weekId === week.id && r.classId === cls.id);
    if (isPublic) {
      if (existing && existing.published) {
        rawList.push(existing);
      }
      continue;
    }
    if ((week.status === 'finalized' || week.isHistorical || !isAdmin) && existing) {
      rawList.push(existing);
    } else {
      rawList.push(
        computeClassWeeklyResult({
          cls,
          week,
          violations,
          lessonRecords,
          cleaningRecords,
          participations,
          bonusRecords,
          theme,
          existingFrozenResult: existing,
        })
      );
    }
  }

  const ranked = rankWeeklyResultsByGrade(rawList, week);
  const map = new Map<string, WeeklyResult>();
  (['10', '11', '12'] as GradeLevel[]).forEach((g) => {
    for (const r of ranked[g]) {
      map.set(r.classId, r);
    }
  });
  return map;
}

function getFlowerbedAndCleaningNotes(
  clsId: string,
  weekId: string,
  cleaningRecords: CleaningRecord[]
): string {
  const recs = cleaningRecords.filter(
    (c) =>
      !c.deleted &&
      c.weekId === weekId &&
      c.classId === clsId &&
      (c.category === 'flowerbed' || c.category === 'weekend_cleaning')
  );
  const pieces: string[] = [];
  for (const c of recs) {
    const ev = (c.evidenceNote || '').trim();
    const nt = (c.notes || '').trim();
    if (ev) {
      if (!pieces.includes(ev)) pieces.push(ev);
    } else if (
      nt &&
      !nt.startsWith('Vệ sinh cuối tuần (TUẦN') &&
      !nt.startsWith('Bồn hoa (TUẦN') &&
      !nt.startsWith('Nguồn TUẦN')
    ) {
      if (!pieces.includes(nt)) pieces.push(nt);
    }
  }
  return pieces.join('\n');
}

function getFlowerbedNotes(
  clsId: string,
  weekId: string,
  cleaningRecords: CleaningRecord[]
): string {
  const recs = cleaningRecords.filter(
    (c) =>
      !c.deleted &&
      c.weekId === weekId &&
      c.classId === clsId &&
      c.category === 'flowerbed'
  );
  const pieces: string[] = [];
  for (const c of recs) {
    const nt = (c.notes || '').trim();
    const ev = (c.evidenceNote || '').trim();
    if (
      nt &&
      !nt.startsWith('Vệ sinh cuối tuần (TUẦN') &&
      !nt.startsWith('Bồn hoa (TUẦN') &&
      !nt.startsWith('Nguồn TUẦN') &&
      !pieces.includes(nt)
    ) {
      pieces.push(nt);
    }
    if (ev && !pieces.includes(ev)) {
      pieces.push(ev);
    }
  }
  return pieces.join('\n');
}

function writeBannerHeaderBlock(
  sheet: ExcelJS.Worksheet,
  settings: SettingPublic,
  week: CompetitionWeek,
  actualStartDate: string,
  actualEndDate: string,
  mergeSpanCols: number
) {
  const schoolTitle = (settings.schoolName || 'TRƯỜNG THPT VĨNH THẠNH').toUpperCase();
  const unionTitle = schoolTitle.includes('VĨNH THẠNH')
    ? 'ĐOÀN TRƯỜNG THPT VĨNH THẠNH'
    : `${settings.managingUnit || 'ĐOÀN TRƯỜNG'} — ${schoolTitle}`.toUpperCase();

  sheet.mergeCells(1, 1, 1, mergeSpanCols);
  const c1 = sheet.getCell(1, 1);
  c1.value = schoolTitle;
  c1.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: 'FF0F172A' } };
  c1.alignment = { horizontal: 'left', vertical: 'middle' };
  sheet.getRow(1).height = 19;

  sheet.mergeCells(2, 1, 2, mergeSpanCols);
  const c2 = sheet.getCell(2, 1);
  c2.value = unionTitle;
  c2.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: 'FF1E3A8A' } };
  c2.alignment = { horizontal: 'left', vertical: 'middle' };
  sheet.getRow(2).height = 19;

  sheet.mergeCells(3, 1, 3, mergeSpanCols);
  const c3 = sheet.getCell(3, 1);
  c3.value = 'ĐIỂM DANH VÀ VI PHẠM HỌC SINH HẰNG NGÀY (ĐTN ghi nhận)';
  c3.font = { name: FONT_NAME, size: 13, bold: true, color: { argb: 'FF0F172A' } };
  c3.alignment = { horizontal: 'left', vertical: 'middle' };
  sheet.getRow(3).height = 23;

  sheet.mergeCells(4, 1, 4, mergeSpanCols);
  const c4 = sheet.getCell(4, 1);
  c4.value = `Từ ngày: ${formatDateDDMMYYYY(actualStartDate)} đến ${formatDateDDMMYYYY(actualEndDate)}`;
  c4.font = { name: FONT_NAME, size: 11, italic: true, bold: true, color: { argb: 'FF334155' } };
  c4.alignment = { horizontal: 'left', vertical: 'middle' };
  sheet.getRow(4).height = 19;

  sheet.mergeCells(5, 1, 5, mergeSpanCols);
  const c5 = sheet.getCell(5, 1);
  const themeLabel = week.themeName ? week.themeName : 'Thực hiện nề nếp, thi đua tuần';
  c5.value = `CHỦ ĐIỂM TUẦN ${pad2(week.weekNumber)}: ${themeLabel}`;
  c5.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: 'FF991B1B' } };
  c5.alignment = { horizontal: 'left', vertical: 'middle' };
  sheet.getRow(5).height = 20;
}

function styleGradeSeparatorRow(sheet: ExcelJS.Worksheet, rowNum: number, label: string, maxCol: number) {
  sheet.mergeCells(rowNum, 1, rowNum, maxCol);
  const row = sheet.getRow(rowNum);
  row.height = 19;
  const cell = sheet.getCell(rowNum, 1);
  cell.value = label;
  for (let c = 1; c <= maxCol; c += 1) {
    const rc = sheet.getCell(rowNum, c);
    rc.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF1E3A8A' } };
    rc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    rc.border = BORDER_MED_OUTLINE;
    rc.alignment = { horizontal: 'left', vertical: 'middle' };
  }
}

function applyCellStyle(
  cell: ExcelJS.Cell,
  opts: {
    bold?: boolean;
    italic?: boolean;
    size?: number;
    color?: string;
    fill?: string;
    align?: 'left' | 'center' | 'right';
    wrap?: boolean;
    numFmt?: string;
  }
) {
  cell.font = {
    name: FONT_NAME,
    size: opts.size ?? 11,
    bold: opts.bold ?? false,
    italic: opts.italic ?? false,
    color: { argb: opts.color ?? 'FF0F172A' },
  };
  if (opts.fill) {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.fill } };
  }
  cell.border = BORDER_THIN;
  cell.alignment = {
    horizontal: opts.align ?? 'left',
    vertical: 'middle',
    wrapText: opts.wrap ?? true,
  };
  if (opts.numFmt) {
    cell.numFmt = opts.numFmt;
  }
}

/**
 * Populates a standard TUẦN 04+ (Template = TUẦN 14) sheet with exact coordinates:
 * - Col A: Lớp (sticky)
 * - Blocks: B-O (Fri), Q-AD (Sat), AF-AS (Mon), AU-BH (Tue), BJ-BW (Wed), BY-CL (Thu)
 * - Spacers: P, AE, AT, BI, BX, CM
 * - Weekly Summary: CN (VS cuối tuần), CO (Bồn hoa điểm), CP (Nhận xét bồn hoa),
 *                   CQ (LĐTN), CR (Chủ điểm), CS (Tổng điểm), CT (Hạng)
 * - Optional extra adjustment columns CU-CV ONLY if website has non-zero movementScore/otherScore
 *   so CS strictly matches website totalScore while preserving CN..CT column positions!
 */
function buildStandardWeek4PlusSheet(params: {
  wb: ExcelJS.Workbook;
  settings: SettingPublic;
  week: CompetitionWeek;
  resultsMap: Map<string, WeeklyResult>;
  classesByName: Map<string, SchoolClass>;
  studentsByClassId: Map<string, Map<string, Student>>;
  violations: ViolationRecord[];
  lessonRecords: LessonRecord[];
  cleaningRecords: CleaningRecord[];
  bonusRecords: BonusRecord[];
  participations: ActivityParticipation[];
  allowedClassIds: Set<string>;
}) {
  const {
    wb,
    settings,
    week,
    resultsMap,
    classesByName,
    studentsByClassId,
    violations,
    lessonRecords,
    cleaningRecords,
    bonusRecords,
    participations,
    allowedClassIds,
  } = params;

  const useLiveWeekRules = week.weekNumber >= 15 && !week.isHistorical;
  const sheetName = `TUẦN ${pad2(week.weekNumber)}`;
  const sheet = wb.addWorksheet(sheetName, {
    views: [{ state: 'frozen', xSplit: 1, ySplit: 8, topLeftCell: 'B9', activeCell: 'B9', showGridLines: true }],
  });

  const weekDates = resolveWeekDaysForBlocks(
    week,
    Array.from(resultsMap.values()).map((r) => r.dayScores),
    6
  );

  // Detect whether any class has non-zero adjustments outside standard template columns.
  // For Week 15+ (useLiveWeekRules), CS is dedicated to "PHONG TRÀO" (from "4. Phong trào và hội thi"),
  // Total moves to CT (98), and Rank moves to CU (99).
  const startScore = week.startScore ?? 200;
  let hasExtraAdjustments = false;
  for (const spec of LEGACY_ORDERED_CLASSES) {
    const cls = classesByName.get(spec.name);
    const res = cls ? resultsMap.get(cls.id) : resultsMap.get(`class_${spec.name}`);
    if (!res) continue;
    const sumDays = weekDates.reduce((acc, d) => acc + (res.dayScores?.[d] ?? 0), 0);
    const lessonInBlocks = res.isHistoricalSnapshot ? 0 : (res.lessonPenalty ?? 0);
    const expectedFromTemplate =
      (res.startScore ?? startScore) +
      sumDays +
      lessonInBlocks +
      (res.weekendCleaningScore ?? 0) +
      (res.flowerbedScore ?? 0) +
      (res.volunteerScore ?? 0) +
      (res.themeScore ?? 0) +
      (useLiveWeekRules ? (res.movementScore ?? 0) : 0);
    if (Math.abs(res.totalScore - expectedFromTemplate) > 0.01) {
      hasExtraAdjustments = true;
      break;
    }
  }

  const baseMaxCol = useLiveWeekRules ? 99 : 98; // Live Week 15+: CU=99; Weeks 4-14: CT=98
  const maxCol = hasExtraAdjustments ? baseMaxCol + 2 : baseMaxCol;

  sheet.pageSetup = {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.25, right: 0.25, top: 0.35, bottom: 0.35, header: 0.15, footer: 0.15 },
  };

  const actualStart = weekDates[0] || week.startDate;
  const actualEnd = weekDates[weekDates.length - 1] || week.endDate;
  writeBannerHeaderBlock(sheet, settings, week, actualStart, actualEnd, 30);

  // Table Headers: Rows 6, 7, 8
  sheet.getRow(6).height = 24;
  sheet.getRow(7).height = 22;
  sheet.getRow(8).height = 30;

  // Col A: Sticky Lớp
  sheet.mergeCells(6, 1, 8, 1);
  const aHdr = sheet.getCell(6, 1);
  aHdr.value = 'LỚP';
  for (let r = 6; r <= 8; r += 1) {
    applyCellStyle(sheet.getCell(r, 1), {
      bold: true,
      size: 11,
      fill: 'FFDBEAFE',
      align: 'center',
    });
  }

  // Exact day block starting columns: Fri=2(B), Sat=17(Q), Mon=32(AF), Tue=47(AU), Wed=62(BJ), Thu=77(BY)
  const blockStarts = [2, 17, 32, 47, 62, 77];
  const spacerCols = [16, 31, 46, 61, 76, 91]; // P, AE, AT, BI, BX, CM

  blockStarts.forEach((sc, bIdx) => {
    const theme = DAY_BLOCK_THEMES[bIdx];
    const dateISO = weekDates[bIdx];
    const endCol = sc + 13;

    // Row 6: Day banner
    sheet.mergeCells(6, sc, 6, endCol);
    sheet.getCell(6, sc).value = `${theme.label} (${formatDateDDMMYYYY(dateISO)})`;
    for (let c = sc; c <= endCol; c += 1) {
      applyCellStyle(sheet.getCell(6, c), {
        bold: true,
        size: 11,
        fill: theme.headerFill,
        align: 'center',
      });
    }

    // Row 7-8 merges & labels
    const verticalMerge = (c: number, title: string) => {
      sheet.mergeCells(7, c, 8, c);
      sheet.getCell(7, c).value = title;
      applyCellStyle(sheet.getCell(7, c), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
      applyCellStyle(sheet.getCell(8, c), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    };

    verticalMerge(sc + 0, 'STT');
    verticalMerge(sc + 1, 'Lớp');
    verticalMerge(sc + 2, 'Sĩ số');

    sheet.mergeCells(7, sc + 3, 7, sc + 4);
    sheet.getCell(7, sc + 3).value = 'Vắng có phép (P)';
    applyCellStyle(sheet.getCell(7, sc + 3), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    applyCellStyle(sheet.getCell(7, sc + 4), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    sheet.getCell(8, sc + 3).value = 'Điểm';
    sheet.getCell(8, sc + 4).value = 'Họ tên HS vắng P';
    applyCellStyle(sheet.getCell(8, sc + 3), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    applyCellStyle(sheet.getCell(8, sc + 4), { bold: true, size: 10, fill: theme.subFill, align: 'center' });

    sheet.mergeCells(7, sc + 5, 7, sc + 6);
    sheet.getCell(7, sc + 5).value = 'Vắng không phép (K)';
    applyCellStyle(sheet.getCell(7, sc + 5), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    applyCellStyle(sheet.getCell(7, sc + 6), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    sheet.getCell(8, sc + 5).value = 'Điểm';
    sheet.getCell(8, sc + 6).value = 'Họ tên HS vắng K';
    applyCellStyle(sheet.getCell(8, sc + 5), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    applyCellStyle(sheet.getCell(8, sc + 6), { bold: true, size: 10, fill: theme.subFill, align: 'center' });

    sheet.mergeCells(7, sc + 7, 7, sc + 10);
    sheet.getCell(7, sc + 7).value = 'Sổ đầu bài';
    for (let k = 7; k <= 10; k += 1) {
      applyCellStyle(sheet.getCell(7, sc + k), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    }
    sheet.getCell(8, sc + 7).value = 'Tiết A';
    sheet.getCell(8, sc + 8).value = 'Điểm B';
    sheet.getCell(8, sc + 9).value = 'Điểm C';
    sheet.getCell(8, sc + 10).value = 'Điểm D';
    for (let k = 7; k <= 10; k += 1) {
      applyCellStyle(sheet.getCell(8, sc + k), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    }

    sheet.mergeCells(7, sc + 11, 7, sc + 12);
    sheet.getCell(7, sc + 11).value = 'Vi phạm khác';
    applyCellStyle(sheet.getCell(7, sc + 11), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    applyCellStyle(sheet.getCell(7, sc + 12), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    sheet.getCell(8, sc + 11).value = 'Điểm';
    sheet.getCell(8, sc + 12).value = 'Họ tên HS & nội dung vi phạm';
    applyCellStyle(sheet.getCell(8, sc + 11), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    applyCellStyle(sheet.getCell(8, sc + 12), { bold: true, size: 10, fill: theme.subFill, align: 'center' });

    verticalMerge(sc + 13, 'Tổng điểm ngày');
  });

  // Summary Columns Headers: CN(92), CO(93), CP(94), CQ(95), CR(96), CS(97), CT(98)
  const sumVertical = (col: number, title: string, fill = 'FFDBEAFE') => {
    sheet.mergeCells(6, col, 8, col);
    sheet.getCell(6, col).value = title;
    for (let r = 6; r <= 8; r += 1) {
      applyCellStyle(sheet.getCell(r, col), { bold: true, size: 10, fill, align: 'center' });
    }
  };
  sumVertical(92, 'VỆ SINH CUỐI TUẦN\n(Th. Hoàn)');
  sheet.mergeCells(6, 93, 7, 94);
  sheet.getCell(6, 93).value = 'LÀM CỎ, VỆ SINH BỒN HOA\n(Th. Việt)';
  for (let r = 6; r <= 7; r += 1) {
    applyCellStyle(sheet.getCell(r, 93), { bold: true, size: 10, fill: 'FFDBEAFE', align: 'center' });
    applyCellStyle(sheet.getCell(r, 94), { bold: true, size: 10, fill: 'FFDBEAFE', align: 'center' });
  }
  sheet.getCell(8, 93).value = 'Điểm';
  sheet.getCell(8, 94).value = 'Nội dung nhận xét';
  applyCellStyle(sheet.getCell(8, 93), { bold: true, size: 10, fill: 'FFDBEAFE', align: 'center' });
  applyCellStyle(sheet.getCell(8, 94), { bold: true, size: 10, fill: 'FFDBEAFE', align: 'center' });

  sumVertical(95, 'LAO ĐỘNG TÌNH NGUYỆN');
  sumVertical(96, 'CHỦ ĐIỂM');
  if (useLiveWeekRules) {
    sumVertical(97, 'PHONG TRÀO', 'FFE0E7FF');
    sumVertical(98, 'TỔNG ĐIỂM', 'FFFEF08A');
    sumVertical(99, 'HẠNG', 'FFBBF7D0');
    if (hasExtraAdjustments) {
      sumVertical(100, 'Đ.CHỈNH KHÁC', 'FFE0E7FF');
      sumVertical(101, 'GHI CHÚ CHÊNH LỆCH', 'FFE0E7FF');
    }
  } else {
    sumVertical(97, 'TỔNG ĐIỂM', 'FFFEF08A');
    sumVertical(98, 'HẠNG', 'FFBBF7D0');
    if (hasExtraAdjustments) {
      sumVertical(99, 'PHONG TRÀO / Đ.CHỈNH KHÁC', 'FFE0E7FF');
      sumVertical(100, 'GHI CHÚ CHÊNH LỆCH', 'FFE0E7FF');
    }
  }

  // Grade Separator Banners at exact rows 20 & 31
  styleGradeSeparatorRow(sheet, 20, 'KHỐI 11', maxCol);
  styleGradeSeparatorRow(sheet, 31, 'KHỐI 10', maxCol);

  // Determine if RANK formula matches website rank per grade block
  const gradeRanges: Array<{ grade: GradeLevel; startRow: number; endRow: number }> = [
    { grade: '12', startRow: 9, endRow: 19 },
    { grade: '11', startRow: 21, endRow: 30 },
    { grade: '10', startRow: 32, endRow: 41 },
  ];
  const gradeRankFormulaSafe = new Map<GradeLevel, boolean>();
  for (const gr of gradeRanges) {
    const items = LEGACY_ORDERED_CLASSES.filter((s) => s.grade === gr.grade).map((s) => {
      const cls = classesByName.get(s.name);
      const res = cls ? resultsMap.get(cls.id) : resultsMap.get(`class_${s.name}`);
      return {
        name: s.name,
        totalScore: res?.totalScore ?? 0,
        rank: res?.rank ?? 0,
      };
    });
    const allHaveRank = items.every((x) => x.rank >= 1);
    const stdMatch = items.every((x) => {
      const higherCount = items.filter((other) => other.totalScore > x.totalScore).length;
      return x.rank === higherCount + 1;
    });
    gradeRankFormulaSafe.set(gr.grade, allHaveRank && stdMatch);
  }

  // Populate 31 class rows (Rows 9..19, 21..30, 32..41)
  for (const spec of LEGACY_ORDERED_CLASSES) {
    const r = spec.row;
    const cls = classesByName.get(spec.name) || {
      id: `class_${spec.name}`,
      name: spec.name,
      grade: spec.grade,
      studentCount: 0,
      active: true,
      schoolYearId: week.schoolYearId,
    };
    const isAllowed = allowedClassIds.has(cls.id);
    const res = resultsMap.get(cls.id);
    const classStudentMap = studentsByClassId.get(cls.id) || new Map<string, Student>();
    const classSize = res?.studentCount ?? (cls.studentCount > 0 ? cls.studentCount : null);

    // Sticky Col A
    const colACell = sheet.getCell(r, 1);
    colACell.value = spec.name;
    applyCellStyle(colACell, { bold: true, size: 11, fill: 'FFF8FAFC', align: 'center' });

    const wrapTextsForHeight: Array<string | null | undefined> = [];
    const wrapWidthsForHeight: number[] = [];

    let sum6DaysFromCells = 0;

    blockStarts.forEach((sc, bIdx) => {
      const dayISO = weekDates[bIdx];
      const websiteDayScore = isAllowed ? res?.dayScores?.[dayISO] : undefined;

      const dayData: DayCellAggregation = isAllowed
        ? aggregateClassDayData({
            dayISO,
            clsId: cls.id,
            weekViolations: violations,
            weekLessons: lessonRecords,
            weekBonuses: bonusRecords,
            weekCleaning: cleaningRecords,
            classStudentMap,
            websiteDayScore,
            isHistoricalSnapshot: Boolean(res?.isHistoricalSnapshot),
            useLiveWeekRules,
            allowPersonalDetails: isAllowed,
          })
        : {
            ptsP: null,
            textP: '',
            ptsK: null,
            textK: '',
            countA: null,
            ptsB: null,
            ptsC: null,
            ptsD: null,
            ptsOther: null,
            textOther: '',
            otherRichLines: [],
            componentSum: 0,
            dayTotal: null,
            canUseDayFormula: false,
          };

      if (useLiveWeekRules && isAllowed) {
        sum6DaysFromCells += dayData.componentSum;
      } else if (dayData.dayTotal !== null) {
        sum6DaysFromCells += dayData.dayTotal;
      }

      const missingLessonA =
        useLiveWeekRules &&
        isAllowed &&
        !week.holidays?.includes(dayISO) &&
        (!dayData.countA || dayData.countA <= 0);
      const lessonFill = missingLessonA ? 'FFFFFF00' : undefined;

      sheet.getCell(r, sc + 0).value = spec.stt;
      applyCellStyle(sheet.getCell(r, sc + 0), { align: 'center' });

      sheet.getCell(r, sc + 1).value = spec.name;
      applyCellStyle(sheet.getCell(r, sc + 1), { bold: true, align: 'center', fill: lessonFill });

      sheet.getCell(r, sc + 2).value = isAllowed ? classSize : null;
      applyCellStyle(sheet.getCell(r, sc + 2), { align: 'center', numFmt: '0', fill: lessonFill });

      sheet.getCell(r, sc + 3).value = dayData.ptsP;
      applyCellStyle(sheet.getCell(r, sc + 3), {
        align: 'center',
        color: dayData.ptsP && dayData.ptsP < 0 ? 'FFB91C1C' : 'FF0F172A',
        numFmt: '0',
        fill: lessonFill,
      });

      sheet.getCell(r, sc + 4).value = dayData.textP || null;
      applyCellStyle(sheet.getCell(r, sc + 4), {
        align: 'left',
        wrap: true,
        size: 10,
        fill: lessonFill,
      });

      sheet.getCell(r, sc + 5).value = dayData.ptsK;
      applyCellStyle(sheet.getCell(r, sc + 5), {
        align: 'center',
        color: dayData.ptsK && dayData.ptsK < 0 ? 'FFB91C1C' : 'FF0F172A',
        numFmt: '0',
        fill: lessonFill,
      });

      sheet.getCell(r, sc + 6).value = dayData.textK || null;
      applyCellStyle(sheet.getCell(r, sc + 6), {
        align: 'left',
        wrap: true,
        size: 10,
        fill: lessonFill,
      });

      sheet.getCell(r, sc + 7).value = dayData.countA;
      applyCellStyle(sheet.getCell(r, sc + 7), {
        align: 'center',
        numFmt: '0',
        fill: lessonFill,
      });

      sheet.getCell(r, sc + 8).value = dayData.ptsB;
      applyCellStyle(sheet.getCell(r, sc + 8), {
        align: 'center',
        color: dayData.ptsB && dayData.ptsB < 0 ? 'FFB91C1C' : 'FF0F172A',
        numFmt: '0',
        fill: lessonFill,
      });

      sheet.getCell(r, sc + 9).value = dayData.ptsC;
      applyCellStyle(sheet.getCell(r, sc + 9), {
        align: 'center',
        color: dayData.ptsC && dayData.ptsC < 0 ? 'FFB91C1C' : 'FF0F172A',
        numFmt: '0',
        fill: lessonFill,
      });

      sheet.getCell(r, sc + 10).value = dayData.ptsD;
      applyCellStyle(sheet.getCell(r, sc + 10), {
        align: 'center',
        color: dayData.ptsD && dayData.ptsD < 0 ? 'FFB91C1C' : 'FF0F172A',
        numFmt: '0',
        fill: lessonFill,
      });

      sheet.getCell(r, sc + 11).value = dayData.ptsOther;
      applyCellStyle(sheet.getCell(r, sc + 11), {
        align: 'center',
        color: dayData.ptsOther && dayData.ptsOther < 0 ? 'FFB91C1C' : 'FF0F172A',
        numFmt: '0',
      });

      const otherTextCell = sheet.getCell(r, sc + 12);
      if (useLiveWeekRules) {
        applyOtherCellRichText(otherTextCell, dayData.otherRichLines);
      } else {
        otherTextCell.value = dayData.textOther || null;
        applyCellStyle(otherTextCell, { align: 'left', wrap: true, size: 10 });
      }

      const dayTotCell = sheet.getCell(r, sc + 13);
      if (useLiveWeekRules && isAllowed) {
        // Apply the exact same daily total SUM formula as 12A1 Friday (e.g. SUM(E9,G9,J9:M9))
        // uniformly across all 31 classes and all 6 days (Fri-Thu).
        dayTotCell.value = {
          formula: `SUM(${colLetter(sc + 3)}${r},${colLetter(sc + 5)}${r},${colLetter(sc + 8)}${r}:${colLetter(sc + 11)}${r})`,
          result: dayData.componentSum,
        };
      } else if (dayData.dayTotal !== null) {
        if (dayData.canUseDayFormula) {
          dayTotCell.value = {
            formula: `SUM(${colLetter(sc + 3)}${r},${colLetter(sc + 5)}${r},${colLetter(sc + 8)}${r}:${colLetter(sc + 11)}${r})`,
            result: dayData.dayTotal,
          };
        } else {
          dayTotCell.value = dayData.dayTotal;
        }
      } else {
        dayTotCell.value = null;
      }
      const displayDayTotal = useLiveWeekRules && isAllowed ? dayData.componentSum : dayData.dayTotal;
      applyCellStyle(dayTotCell, {
        bold: true,
        align: 'center',
        fill: 'FFF8FAFC',
        color: displayDayTotal && displayDayTotal < 0 ? 'FFB91C1C' : 'FF0F172A',
        numFmt: '0',
      });

      wrapTextsForHeight.push(dayData.textP, dayData.textK, dayData.textOther);
      wrapWidthsForHeight.push(20, 20, 28);
    });

    // Weekly summary CN(92)..CT(98) (and CU=99 for Week 15+ with CS=PHONG TRÀO)
    const wkndRecs = cleaningRecords.filter(
      (c) => !c.deleted && c.weekId === week.id && c.classId === cls.id && c.category === 'weekend_cleaning' && c.status !== 'not_checked'
    );
    const flwRecs = cleaningRecords.filter(
      (c) => !c.deleted && c.weekId === week.id && c.classId === cls.id && c.category === 'flowerbed' && c.status !== 'not_checked'
    );
    const wkndScore = isAllowed && res ? (res.weekendCleaningScore ?? 0) : null;
    const flwScore = isAllowed && res ? (res.flowerbedScore ?? 0) : null;
    const volScore = isAllowed && res ? (res.volunteerScore ?? 0) : null;
    const themeScore = isAllowed && res ? (res.themeScore ?? 0) : null;
    const movScore = isAllowed && res ? (res.movementScore ?? 0) : null;
    const flwNote = isAllowed
      ? useLiveWeekRules
        ? getFlowerbedNotes(cls.id, week.id, cleaningRecords)
        : getFlowerbedAndCleaningNotes(cls.id, week.id, cleaningRecords)
      : '';

    const showZeroOrNull = (val: number | null, hasExplicit: boolean): number | null => {
      if (val === null) return null;
      if (useLiveWeekRules) {
        // Week 15+: display only non-zero points (positive or negative); 0 stays blank
        return val !== 0 ? val : null;
      }
      if (val !== 0 || hasExplicit) return val;
      return null;
    };

    const hasVolExplicit =
      bonusRecords.some((b) => !b.deleted && b.weekId === week.id && b.classId === cls.id && b.category === 'volunteer') ||
      cleaningRecords.some((c) => !c.deleted && c.weekId === week.id && c.classId === cls.id && c.category === 'volunteer_labor' && c.status !== 'not_checked');

    const cnVal = showZeroOrNull(wkndScore, wkndRecs.length > 0);
    const coVal = showZeroOrNull(flwScore, flwRecs.length > 0);
    const cqVal = showZeroOrNull(volScore, hasVolExplicit);
    const crVal = showZeroOrNull(themeScore, bonusRecords.some((b) => !b.deleted && b.weekId === week.id && b.classId === cls.id && b.category === 'theme'));
    const csMovVal = useLiveWeekRules ? showZeroOrNull(movScore, false) : null;

    sheet.getCell(r, 92).value = cnVal;
    applyCellStyle(sheet.getCell(r, 92), {
      align: 'center',
      color: cnVal && cnVal < 0 ? 'FFB91C1C' : 'FF0F172A',
      numFmt: '0',
    });

    sheet.getCell(r, 93).value = coVal;
    applyCellStyle(sheet.getCell(r, 93), {
      align: 'center',
      color: coVal && coVal < 0 ? 'FFB91C1C' : 'FF0F172A',
      numFmt: '0',
    });

    sheet.getCell(r, 94).value = flwNote || null;
    applyCellStyle(sheet.getCell(r, 94), { align: 'left', wrap: true, size: 10 });
    wrapTextsForHeight.push(flwNote);
    wrapWidthsForHeight.push(24);

    sheet.getCell(r, 95).value = cqVal;
    applyCellStyle(sheet.getCell(r, 95), {
      align: 'center',
      color: cqVal && cqVal < 0 ? 'FFB91C1C' : 'FF0F172A',
      numFmt: '0',
    });

    sheet.getCell(r, 96).value = crVal;
    applyCellStyle(sheet.getCell(r, 96), {
      align: 'center',
      color: crVal && crVal < 0 ? 'FFB91C1C' : 'FF0F172A',
      numFmt: '0',
    });

    const totalColIdx = useLiveWeekRules ? 98 : 97; // CT for Week 15+, CS for Weeks 4-14
    const rankColIdx = useLiveWeekRules ? 99 : 98;  // CU for Week 15+, CT for Weeks 4-14
    const extraColIdx = useLiveWeekRules ? 100 : 99;
    const extraNoteColIdx = useLiveWeekRules ? 101 : 100;
    const totalColLtr = colLetter(totalColIdx);
    const extraColLtr = colLetter(extraColIdx);

    if (useLiveWeekRules) {
      sheet.getCell(r, 97).value = csMovVal;
      applyCellStyle(sheet.getCell(r, 97), {
        align: 'center',
        color: csMovVal && csMovVal < 0 ? 'FFB91C1C' : csMovVal && csMovVal > 0 ? 'FF15803D' : 'FF0F172A',
        numFmt: '0',
      });
    }

    const totalCell = sheet.getCell(r, totalColIdx);
    const rankCell = sheet.getCell(r, rankColIdx);

    if (isAllowed && res) {
      const baseFormulaSum =
        (res.startScore ?? startScore) +
        sum6DaysFromCells +
        (cnVal ?? 0) +
        (coVal ?? 0) +
        (cqVal ?? 0) +
        (crVal ?? 0) +
        (useLiveWeekRules ? (csMovVal ?? 0) : 0);
      const diff = Number((res.totalScore - baseFormulaSum).toFixed(2));
      const baseExpr = useLiveWeekRules
        ? `${res.startScore ?? startScore}+O${r}+AD${r}+AS${r}+BH${r}+BW${r}+CL${r}+CN${r}+CO${r}+CQ${r}+CR${r}+CS${r}`
        : `${res.startScore ?? startScore}+O${r}+AD${r}+AS${r}+BH${r}+BW${r}+CL${r}+CN${r}+CO${r}+CQ${r}+CR${r}`;

      if (hasExtraAdjustments) {
        const diffNotes: string[] = [];
        if (!useLiveWeekRules) {
          if (res.movementScore) diffNotes.push(`Phong trào: ${res.movementScore > 0 ? `+${res.movementScore}` : res.movementScore}`);
          const clsActs = participations.filter((p) => !p.deleted && p.weekId === week.id && p.classId === cls.id && p.points);
          if (clsActs.length > 0 && !res.movementScore) {
            diffNotes.push(`Hoạt động: ${clsActs.map((a) => a.achievement || a.points).join(', ')}`);
          }
        }
        if (res.otherScore) diffNotes.push(`Điều chỉnh khác: ${res.otherScore > 0 ? `+${res.otherScore}` : res.otherScore}`);
        const daySumWebsite = Object.values(res.dayScores || {}).reduce((a, b) => a + b, 0);
        const residual = Number(
          (diff - (useLiveWeekRules ? 0 : (res.movementScore ?? 0)) - (res.otherScore ?? 0)).toFixed(2)
        );
        if (Math.abs(residual) > 0.01 && Math.abs(daySumWebsite - sum6DaysFromCells) > 0.01) {
          diffNotes.push(`Ngày ngoài 6 khối: ${residual > 0 ? `+${residual}` : residual}`);
        } else if (Math.abs(residual) > 0.01) {
          diffNotes.push(`Chênh lệch khác: ${residual > 0 ? `+${residual}` : residual}`);
        }

        sheet.getCell(r, extraColIdx).value = diff !== 0 ? diff : null;
        applyCellStyle(sheet.getCell(r, extraColIdx), { align: 'center', numFmt: '0' });
        sheet.getCell(r, extraNoteColIdx).value = diffNotes.join('; ') || null;
        applyCellStyle(sheet.getCell(r, extraNoteColIdx), { align: 'left', wrap: true, size: 10 });
        wrapTextsForHeight.push(diffNotes.join('; '));
        wrapWidthsForHeight.push(24);

        totalCell.value = {
          formula: `${baseExpr}+${extraColLtr}${r}`,
          result: res.totalScore,
        };
      } else if (useLiveWeekRules || Math.abs(diff) < 0.01) {
        totalCell.value = {
          formula: baseExpr,
          result: Math.abs(diff) < 0.01 ? res.totalScore : baseFormulaSum,
        };
      } else {
        totalCell.value = res.totalScore;
      }

      const grMeta = gradeRanges.find((g) => g.grade === spec.grade)!;
      if (useLiveWeekRules || gradeRankFormulaSafe.get(spec.grade)) {
        rankCell.value = {
          formula: `RANK(${totalColLtr}${r},$${totalColLtr}$${grMeta.startRow}:$${totalColLtr}$${grMeta.endRow},0)`,
          result: res.rank,
        };
      } else {
        rankCell.value = res.rank;
      }
    } else {
      totalCell.value = null;
      rankCell.value = null;
    }

    const isLow = Boolean(res && res.totalScore < (week.laborPenaltyThreshold ?? 150));
    const isTop = Boolean(res && (res.isTopOfGrade || res.rank === 1));
    applyCellStyle(totalCell, {
      bold: true,
      fill: 'FFFEF9C3',
      align: 'center',
      color: isLow ? 'FFDC2626' : isTop ? 'FF15803D' : 'FF1E3A8A',
      numFmt: '0',
    });
    applyCellStyle(rankCell, {
      bold: true,
      fill: isTop ? 'FFDCFCE7' : 'FFF8FAFC',
      align: 'center',
      color: isTop ? 'FF15803D' : isLow ? 'FFDC2626' : 'FF0F172A',
      numFmt: '0',
    });

    sheet.getRow(r).height = safeLineHeight(wrapTextsForHeight, wrapWidthsForHeight, 22);
  }

  // Style spacer columns across rows 6..41
  for (const spCol of spacerCols) {
    for (let r = 6; r <= 41; r += 1) {
      if (r === 20 || r === 31) continue;
      const cell = sheet.getCell(r, spCol);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    }
  }

  // Exact Column Widths
  sheet.getColumn(1).width = 8; // A (Lớp)
  for (const sc of blockStarts) {
    sheet.getColumn(sc + 0).width = 4.5;  // STT
    sheet.getColumn(sc + 1).width = 7;    // Lớp
    sheet.getColumn(sc + 2).width = 5.5;  // Sĩ số
    sheet.getColumn(sc + 3).width = 6;    // Điểm P
    sheet.getColumn(sc + 4).width = 20;   // Tên P
    sheet.getColumn(sc + 5).width = 6;    // Điểm K
    sheet.getColumn(sc + 6).width = 20;   // Tên K
    sheet.getColumn(sc + 7).width = 6;    // Tiết A
    sheet.getColumn(sc + 8).width = 6;    // Điểm B
    sheet.getColumn(sc + 9).width = 6;    // Điểm C
    sheet.getColumn(sc + 10).width = 6;   // Điểm D
    sheet.getColumn(sc + 11).width = 7;   // Điểm VP khác
    sheet.getColumn(sc + 12).width = 28;  // Chi tiết VP khác
    sheet.getColumn(sc + 13).width = 8.5; // Tổng ngày
  }
  for (const sp of spacerCols) {
    sheet.getColumn(sp).width = 2.2;
  }
  sheet.getColumn(92).width = 11.5; // CN
  sheet.getColumn(93).width = 10;   // CO
  sheet.getColumn(94).width = 24;   // CP
  sheet.getColumn(95).width = 11.5; // CQ
  sheet.getColumn(96).width = 10;   // CR
  if (useLiveWeekRules) {
    sheet.getColumn(97).width = 11.5; // CS: PHONG TRÀO
    sheet.getColumn(98).width = 11;   // CT: TỔNG ĐIỂM
    sheet.getColumn(99).width = 7.5;  // CU: HẠNG
    if (hasExtraAdjustments) {
      sheet.getColumn(100).width = 12;
      sheet.getColumn(101).width = 24;
    }
  } else {
    sheet.getColumn(97).width = 11;   // CS: TỔNG ĐIỂM
    sheet.getColumn(98).width = 7.5;  // CT: HẠNG
    if (hasExtraAdjustments) {
      sheet.getColumn(99).width = 12;
      sheet.getColumn(100).width = 24;
    }
  }
}

/**
 * Populates TUẦN 03 historical layout (4 day blocks A..N, P..AC, AE..AR, AT..BG + BI..BL).
 */
function buildWeek3LegacySheet(params: {
  wb: ExcelJS.Workbook;
  settings: SettingPublic;
  week: CompetitionWeek;
  resultsMap: Map<string, WeeklyResult>;
  classesByName: Map<string, SchoolClass>;
  studentsByClassId: Map<string, Map<string, Student>>;
  violations: ViolationRecord[];
  lessonRecords: LessonRecord[];
  cleaningRecords: CleaningRecord[];
  bonusRecords: BonusRecord[];
  allowedClassIds: Set<string>;
}) {
  const {
    wb,
    settings,
    week,
    resultsMap,
    classesByName,
    studentsByClassId,
    violations,
    lessonRecords,
    cleaningRecords,
    bonusRecords,
    allowedClassIds,
  } = params;

  const useLiveWeekRules = week.weekNumber >= 15 && !week.isHistorical;
  const sheet = wb.addWorksheet(`TUẦN ${pad2(week.weekNumber)}`, {
    views: [{ state: 'frozen', xSplit: 2, ySplit: 8, topLeftCell: 'C9', activeCell: 'C9', showGridLines: true }],
  });

  const weekDates = resolveWeekDaysForBlocks(
    week,
    Array.from(resultsMap.values()).map((r) => r.dayScores),
    4
  );

  const startScore = week.startScore ?? 200;
  let hasExtraCols = false;
  for (const spec of LEGACY_ORDERED_CLASSES) {
    const cls = classesByName.get(spec.name);
    const res = cls ? resultsMap.get(cls.id) : resultsMap.get(`class_${spec.name}`);
    if (!res) continue;
    const sumDays = weekDates.reduce((a, d) => a + (res.dayScores?.[d] ?? 0), 0);
    const lessonInBlocks = res.isHistoricalSnapshot ? 0 : (res.lessonPenalty ?? 0);
    const base =
      (res.startScore ?? startScore) +
      sumDays +
      lessonInBlocks +
      (res.volunteerScore ?? 0) +
      (res.themeScore ?? 0);
    if (Math.abs(res.totalScore - base) > 0.01) {
      hasExtraCols = true;
      break;
    }
  }

  const maxCol = hasExtraCols ? 66 : 64; // 64 = BL, 66 = BN
  sheet.pageSetup = {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.25, right: 0.25, top: 0.35, bottom: 0.35, header: 0.15, footer: 0.15 },
  };

  writeBannerHeaderBlock(sheet, settings, week, weekDates[0] || week.startDate, weekDates[3] || week.endDate, 28);

  sheet.getRow(6).height = 24;
  sheet.getRow(7).height = 22;
  sheet.getRow(8).height = 30;

  // 4 blocks: A-N (1..14), P-AC (16..29), AE-AR (31..44), AT-BG (46..59)
  const blockStarts = [1, 16, 31, 46];
  const spacerCols = [15, 30, 45, 60]; // O, AD, AS, BH

  blockStarts.forEach((sc, bIdx) => {
    const theme = WEEK3_DAY_THEMES[bIdx];
    const dateISO = weekDates[bIdx];
    const endCol = sc + 13;

    sheet.mergeCells(6, sc, 6, endCol);
    sheet.getCell(6, sc).value = `${theme.label} (${formatDateDDMMYYYY(dateISO)})`;
    for (let c = sc; c <= endCol; c += 1) {
      applyCellStyle(sheet.getCell(6, c), { bold: true, size: 11, fill: theme.headerFill, align: 'center' });
    }

    const vMerge = (c: number, title: string) => {
      sheet.mergeCells(7, c, 8, c);
      sheet.getCell(7, c).value = title;
      applyCellStyle(sheet.getCell(7, c), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
      applyCellStyle(sheet.getCell(8, c), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    };

    vMerge(sc + 0, 'STT');
    vMerge(sc + 1, 'Lớp');
    vMerge(sc + 2, 'Sĩ số');

    sheet.mergeCells(7, sc + 3, 7, sc + 4);
    sheet.getCell(7, sc + 3).value = 'Vắng có phép (P)';
    applyCellStyle(sheet.getCell(7, sc + 3), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    applyCellStyle(sheet.getCell(7, sc + 4), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    sheet.getCell(8, sc + 3).value = 'Điểm';
    sheet.getCell(8, sc + 4).value = 'Họ tên HS vắng P';
    applyCellStyle(sheet.getCell(8, sc + 3), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    applyCellStyle(sheet.getCell(8, sc + 4), { bold: true, size: 10, fill: theme.subFill, align: 'center' });

    sheet.mergeCells(7, sc + 5, 7, sc + 6);
    sheet.getCell(7, sc + 5).value = 'Vắng không phép (K)';
    applyCellStyle(sheet.getCell(7, sc + 5), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    applyCellStyle(sheet.getCell(7, sc + 6), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    sheet.getCell(8, sc + 5).value = 'Điểm';
    sheet.getCell(8, sc + 6).value = 'Họ tên HS vắng K';
    applyCellStyle(sheet.getCell(8, sc + 5), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    applyCellStyle(sheet.getCell(8, sc + 6), { bold: true, size: 10, fill: theme.subFill, align: 'center' });

    sheet.mergeCells(7, sc + 7, 7, sc + 10);
    sheet.getCell(7, sc + 7).value = 'Sổ đầu bài';
    for (let k = 7; k <= 10; k += 1) {
      applyCellStyle(sheet.getCell(7, sc + k), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    }
    sheet.getCell(8, sc + 7).value = 'Tiết A';
    sheet.getCell(8, sc + 8).value = 'Điểm B';
    sheet.getCell(8, sc + 9).value = 'Điểm C';
    sheet.getCell(8, sc + 10).value = 'Điểm D';
    for (let k = 7; k <= 10; k += 1) {
      applyCellStyle(sheet.getCell(8, sc + k), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    }

    sheet.mergeCells(7, sc + 11, 7, sc + 12);
    sheet.getCell(7, sc + 11).value = 'Vi phạm khác';
    applyCellStyle(sheet.getCell(7, sc + 11), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    applyCellStyle(sheet.getCell(7, sc + 12), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    sheet.getCell(8, sc + 11).value = 'Điểm';
    sheet.getCell(8, sc + 12).value = 'Họ tên HS & nội dung vi phạm';
    applyCellStyle(sheet.getCell(8, sc + 11), { bold: true, size: 10, fill: theme.subFill, align: 'center' });
    applyCellStyle(sheet.getCell(8, sc + 12), { bold: true, size: 10, fill: theme.subFill, align: 'center' });

    vMerge(sc + 13, 'Tổng điểm ngày');
  });

  // Summary BI(61), BJ(62), BK(63), BL(64)
  const sumHdr = (c: number, title: string, fill = 'FFDBEAFE') => {
    sheet.mergeCells(6, c, 8, c);
    sheet.getCell(6, c).value = title;
    for (let r = 6; r <= 8; r += 1) {
      applyCellStyle(sheet.getCell(r, c), { bold: true, size: 10, fill, align: 'center' });
    }
  };
  sumHdr(61, 'LAO ĐỘNG TÌNH NGUYỆN');
  sumHdr(62, 'CHỦ ĐIỂM');
  sumHdr(63, 'TỔNG ĐIỂM', 'FFFEF08A');
  sumHdr(64, 'HẠNG', 'FFBBF7D0');
  if (hasExtraCols) {
    sumHdr(65, 'VS / Đ.CHỈNH KHÁC', 'FFE0E7FF');
    sumHdr(66, 'GHI CHÚ', 'FFE0E7FF');
  }

  styleGradeSeparatorRow(sheet, 20, 'KHỐI 11', maxCol);
  styleGradeSeparatorRow(sheet, 31, 'KHỐI 10', maxCol);

  for (const spec of LEGACY_ORDERED_CLASSES) {
    const r = spec.row;
    const cls = classesByName.get(spec.name) || {
      id: `class_${spec.name}`,
      name: spec.name,
      grade: spec.grade,
      studentCount: 0,
      active: true,
      schoolYearId: week.schoolYearId,
    };
    const isAllowed = allowedClassIds.has(cls.id);
    const res = resultsMap.get(cls.id);
    const classStudentMap = studentsByClassId.get(cls.id) || new Map<string, Student>();
    const classSize = res?.studentCount ?? (cls.studentCount > 0 ? cls.studentCount : null);

    const wrapTexts: Array<string | null | undefined> = [];
    const wrapWidths: number[] = [];
    let sumDays = 0;

    blockStarts.forEach((sc, bIdx) => {
      const dayISO = weekDates[bIdx];
      const dayData = isAllowed
        ? aggregateClassDayData({
            dayISO,
            clsId: cls.id,
            weekViolations: violations,
            weekLessons: lessonRecords,
            weekBonuses: bonusRecords,
            weekCleaning: cleaningRecords,
            classStudentMap,
            websiteDayScore: res?.dayScores?.[dayISO],
            isHistoricalSnapshot: Boolean(res?.isHistoricalSnapshot),
            useLiveWeekRules,
            allowPersonalDetails: isAllowed,
          })
        : {
            ptsP: null,
            textP: '',
            ptsK: null,
            textK: '',
            countA: null,
            ptsB: null,
            ptsC: null,
            ptsD: null,
            ptsOther: null,
            textOther: '',
            otherRichLines: [],
            componentSum: 0,
            dayTotal: null,
            canUseDayFormula: false,
          };

      if (useLiveWeekRules && isAllowed) {
        sumDays += dayData.componentSum;
      } else if (dayData.dayTotal !== null) {
        sumDays += dayData.dayTotal;
      }

      const missingLessonA =
        useLiveWeekRules &&
        isAllowed &&
        !week.holidays?.includes(dayISO) &&
        (!dayData.countA || dayData.countA <= 0);
      const lessonFill = missingLessonA ? 'FFFFFF00' : undefined;

      sheet.getCell(r, sc + 0).value = spec.stt;
      applyCellStyle(sheet.getCell(r, sc + 0), { align: 'center' });
      sheet.getCell(r, sc + 1).value = spec.name;
      applyCellStyle(sheet.getCell(r, sc + 1), { bold: true, align: 'center', fill: lessonFill });
      sheet.getCell(r, sc + 2).value = isAllowed ? classSize : null;
      applyCellStyle(sheet.getCell(r, sc + 2), { align: 'center', numFmt: '0', fill: lessonFill });
      sheet.getCell(r, sc + 3).value = dayData.ptsP;
      applyCellStyle(sheet.getCell(r, sc + 3), { align: 'center', numFmt: '0', color: dayData.ptsP && dayData.ptsP < 0 ? 'FFB91C1C' : 'FF0F172A', fill: lessonFill });
      sheet.getCell(r, sc + 4).value = dayData.textP || null;
      applyCellStyle(sheet.getCell(r, sc + 4), { align: 'left', wrap: true, size: 10, fill: lessonFill });
      sheet.getCell(r, sc + 5).value = dayData.ptsK;
      applyCellStyle(sheet.getCell(r, sc + 5), { align: 'center', numFmt: '0', color: dayData.ptsK && dayData.ptsK < 0 ? 'FFB91C1C' : 'FF0F172A', fill: lessonFill });
      sheet.getCell(r, sc + 6).value = dayData.textK || null;
      applyCellStyle(sheet.getCell(r, sc + 6), { align: 'left', wrap: true, size: 10, fill: lessonFill });

      sheet.getCell(r, sc + 7).value = dayData.countA;
      applyCellStyle(sheet.getCell(r, sc + 7), { align: 'center', numFmt: '0', fill: lessonFill });
      sheet.getCell(r, sc + 8).value = dayData.ptsB;
      applyCellStyle(sheet.getCell(r, sc + 8), { align: 'center', numFmt: '0', fill: lessonFill });
      sheet.getCell(r, sc + 9).value = dayData.ptsC;
      applyCellStyle(sheet.getCell(r, sc + 9), { align: 'center', numFmt: '0', fill: lessonFill });
      sheet.getCell(r, sc + 10).value = dayData.ptsD;
      applyCellStyle(sheet.getCell(r, sc + 10), { align: 'center', numFmt: '0', fill: lessonFill });
      sheet.getCell(r, sc + 11).value = dayData.ptsOther;
      applyCellStyle(sheet.getCell(r, sc + 11), { align: 'center', numFmt: '0' });
      const w3OtherCell = sheet.getCell(r, sc + 12);
      if (useLiveWeekRules) {
        applyOtherCellRichText(w3OtherCell, dayData.otherRichLines);
      } else {
        w3OtherCell.value = dayData.textOther || null;
        applyCellStyle(w3OtherCell, { align: 'left', wrap: true, size: 10 });
      }

      const dtCell = sheet.getCell(r, sc + 13);
      if (useLiveWeekRules && isAllowed) {
        dtCell.value = {
          formula: `SUM(${colLetter(sc + 3)}${r},${colLetter(sc + 5)}${r},${colLetter(sc + 8)}${r}:${colLetter(sc + 11)}${r})`,
          result: dayData.componentSum,
        };
      } else if (dayData.dayTotal !== null && dayData.canUseDayFormula) {
        dtCell.value = {
          formula: `SUM(${colLetter(sc + 3)}${r},${colLetter(sc + 5)}${r},${colLetter(sc + 8)}${r}:${colLetter(sc + 11)}${r})`,
          result: dayData.dayTotal,
        };
      } else {
        dtCell.value = dayData.dayTotal;
      }
      applyCellStyle(dtCell, { bold: true, fill: 'FFF8FAFC', align: 'center', numFmt: '0' });

      wrapTexts.push(dayData.textP, dayData.textK, dayData.textOther);
      wrapWidths.push(20, 20, 28);
    });

    const vol = isAllowed && res ? (res.volunteerScore ?? 0) : null;
    const thm = isAllowed && res ? (res.themeScore ?? 0) : null;
    sheet.getCell(r, 61).value = vol;
    applyCellStyle(sheet.getCell(r, 61), { align: 'center', numFmt: '0' });
    sheet.getCell(r, 62).value = thm;
    applyCellStyle(sheet.getCell(r, 62), { align: 'center', numFmt: '0' });

    const bkCell = sheet.getCell(r, 63);
    const blCell = sheet.getCell(r, 64);

    if (isAllowed && res) {
      const baseSum = (res.startScore ?? startScore) + sumDays + (vol ?? 0) + (thm ?? 0);
      const diff = Number((res.totalScore - baseSum).toFixed(2));
      if (hasExtraCols) {
        sheet.getCell(r, 65).value = diff !== 0 ? diff : null;
        applyCellStyle(sheet.getCell(r, 65), { align: 'center', numFmt: '0' });
        sheet.getCell(r, 66).value = diff !== 0 ? (getFlowerbedAndCleaningNotes(cls.id, week.id, cleaningRecords) || 'Điều chỉnh tổng hợp') : null;
        applyCellStyle(sheet.getCell(r, 66), { align: 'left', wrap: true, size: 10 });
        bkCell.value = { formula: `${res.startScore ?? startScore}+N${r}+AC${r}+AR${r}+BG${r}+BI${r}+BJ${r}+BM${r}`, result: res.totalScore };
      } else if (Math.abs(diff) < 0.01) {
        bkCell.value = { formula: `${res.startScore ?? startScore}+N${r}+AC${r}+AR${r}+BG${r}+BI${r}+BJ${r}`, result: res.totalScore };
      } else {
        bkCell.value = res.totalScore;
      }
      blCell.value = res.rank;
    } else {
      bkCell.value = null;
      blCell.value = null;
    }

    const isLow = Boolean(res && res.totalScore < (week.laborPenaltyThreshold ?? 150));
    const isTop = Boolean(res && (res.isTopOfGrade || res.rank === 1));
    applyCellStyle(bkCell, {
      bold: true,
      fill: 'FFFEF9C3',
      align: 'center',
      color: isLow ? 'FFDC2626' : isTop ? 'FF15803D' : 'FF1E3A8A',
      numFmt: '0',
    });
    applyCellStyle(blCell, {
      bold: true,
      fill: isTop ? 'FFDCFCE7' : 'FFF8FAFC',
      align: 'center',
      color: isTop ? 'FF15803D' : isLow ? 'FFDC2626' : 'FF0F172A',
      numFmt: '0',
    });

    sheet.getRow(r).height = safeLineHeight(wrapTexts, wrapWidths, 22);
  }

  for (const sp of spacerCols) {
    for (let r = 6; r <= 41; r += 1) {
      if (r === 20 || r === 31) continue;
      sheet.getCell(r, sp).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    }
    sheet.getColumn(sp).width = 2.2;
  }

  for (const sc of blockStarts) {
    sheet.getColumn(sc + 0).width = 4.5;
    sheet.getColumn(sc + 1).width = 7;
    sheet.getColumn(sc + 2).width = 5.5;
    sheet.getColumn(sc + 3).width = 6;
    sheet.getColumn(sc + 4).width = 20;
    sheet.getColumn(sc + 5).width = 6;
    sheet.getColumn(sc + 6).width = 20;
    sheet.getColumn(sc + 7).width = 6;
    sheet.getColumn(sc + 8).width = 6;
    sheet.getColumn(sc + 9).width = 6;
    sheet.getColumn(sc + 10).width = 6;
    sheet.getColumn(sc + 11).width = 7;
    sheet.getColumn(sc + 12).width = 28;
    sheet.getColumn(sc + 13).width = 8.5;
  }
  sheet.getColumn(61).width = 11.5;
  sheet.getColumn(62).width = 10;
  sheet.getColumn(63).width = 11;
  sheet.getColumn(64).width = 7.5;
  if (hasExtraCols) {
    sheet.getColumn(65).width = 12;
    sheet.getColumn(66).width = 22;
  }
}

/**
 * Populates TUẦN 01 & TUẦN 02 historical weekly summary structure (B..AB):
 * Uses positive deduction convention & integer lesson counts J/K/L/M matching the source sheets.
 */
function buildWeek1To2LegacySheet(params: {
  wb: ExcelJS.Workbook;
  settings: SettingPublic;
  week: CompetitionWeek;
  resultsMap: Map<string, WeeklyResult>;
  classesByName: Map<string, SchoolClass>;
  studentsByClassId: Map<string, Map<string, Student>>;
  violations: ViolationRecord[];
  lessonRecords: LessonRecord[];
  cleaningRecords: CleaningRecord[];
  bonusRecords: BonusRecord[];
  allowedClassIds: Set<string>;
}) {
  const {
    wb,
    settings,
    week,
    resultsMap,
    classesByName,
    studentsByClassId,
    violations,
    lessonRecords,
    cleaningRecords,
    bonusRecords,
    allowedClassIds,
  } = params;

  const useLiveWeekRules = week.weekNumber >= 15 && !week.isHistorical;
  const sheet = wb.addWorksheet(`TUẦN ${pad2(week.weekNumber)}`, {
    views: [{ state: 'frozen', xSplit: 2, ySplit: 8, topLeftCell: 'C9', activeCell: 'C9', showGridLines: true }],
  });

  const startScore = week.startScore ?? 200;
  let hasExtraAdj = false;
  for (const spec of LEGACY_ORDERED_CLASSES) {
    const cls = classesByName.get(spec.name);
    const res = cls ? resultsMap.get(cls.id) : resultsMap.get(`class_${spec.name}`);
    if (!res) continue;
    if (
      Math.abs(res.otherScore || 0) > 0.01 ||
      Math.abs(res.movementScore || 0) > 0.01 ||
      Math.abs(res.volunteerScore || 0) > 0.01 ||
      Math.abs(res.flowerbedScore || 0) > 0.01
    ) {
      hasExtraAdj = true;
      break;
    }
  }
  const maxCol = hasExtraAdj ? 29 : 28; // AB=28, AC=29

  sheet.pageSetup = {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.25, right: 0.25, top: 0.35, bottom: 0.35, header: 0.15, footer: 0.15 },
  };

  writeBannerHeaderBlock(sheet, settings, week, week.startDate, week.endDate, 28);

  sheet.getRow(6).height = 22;
  sheet.getRow(7).height = 22;
  sheet.getRow(8).height = 28;

  const vHdr = (col: number, title: string, fill = 'FFDBEAFE') => {
    sheet.mergeCells(6, col, 8, col);
    sheet.getCell(6, col).value = title;
    for (let r = 6; r <= 8; r += 1) {
      applyCellStyle(sheet.getCell(r, col), { bold: true, size: 10, fill, align: 'center' });
    }
  };
  const pairHdr = (c1: number, title: string, sub1 = 'Điểm trừ', sub2 = 'Chi tiết / Họ tên') => {
    sheet.mergeCells(6, c1, 7, c1 + 1);
    sheet.getCell(6, c1).value = title;
    for (let r = 6; r <= 7; r += 1) {
      applyCellStyle(sheet.getCell(r, c1), { bold: true, size: 10, fill: 'FFDBEAFE', align: 'center' });
      applyCellStyle(sheet.getCell(r, c1 + 1), { bold: true, size: 10, fill: 'FFDBEAFE', align: 'center' });
    }
    sheet.getCell(8, c1).value = sub1;
    sheet.getCell(8, c1 + 1).value = sub2;
    applyCellStyle(sheet.getCell(8, c1), { bold: true, size: 10, fill: 'FFF0F9FF', align: 'center' });
    applyCellStyle(sheet.getCell(8, c1 + 1), { bold: true, size: 10, fill: 'FFF0F9FF', align: 'center' });
  };

  vHdr(1, 'STT');
  vHdr(2, 'Lớp');
  vHdr(3, 'Sĩ số');
  pairHdr(4, 'Vắng có phép (P)');     // D-E
  pairHdr(6, 'Vắng không phép (K)');  // F-G
  pairHdr(8, 'Xin về');               // H-I

  // Sổ đầu bài J-M (10..13)
  sheet.mergeCells(6, 10, 7, 13);
  sheet.getCell(6, 10).value = 'Sổ đầu bài (Số tiết)';
  for (let r = 6; r <= 7; r += 1) {
    for (let c = 10; c <= 13; c += 1) {
      applyCellStyle(sheet.getCell(r, c), { bold: true, size: 10, fill: 'FFDBEAFE', align: 'center' });
    }
  }
  sheet.getCell(8, 10).value = 'Tiết A';
  sheet.getCell(8, 11).value = 'Tiết B';
  sheet.getCell(8, 12).value = 'Tiết C';
  sheet.getCell(8, 13).value = 'Tiết D';
  for (let c = 10; c <= 13; c += 1) {
    applyCellStyle(sheet.getCell(8, c), { bold: true, size: 10, fill: 'FFF0F9FF', align: 'center' });
  }

  pairHdr(14, 'Đi học trễ');          // N-O
  pairHdr(16, 'Không đúng đồng phục');// P-Q
  pairHdr(18, 'Sử dụng điện thoại');  // R-S
  pairHdr(20, 'Cúp tiết');            // T-U
  pairHdr(22, 'Vi phạm khác');        // V-W
  pairHdr(24, 'Vệ sinh', 'Điểm', 'Nội dung ghi nhận'); // X-Y
  vHdr(26, 'Chủ điểm');               // Z
  vHdr(27, 'Tổng điểm', 'FFFEF08A');  // AA
  vHdr(28, 'Thứ hạng', 'FFBBF7D0');   // AB
  if (hasExtraAdj) {
    vHdr(29, 'Điều chỉnh khác', 'FFE0E7FF');
  }

  styleGradeSeparatorRow(sheet, 20, 'KHỐI 11', maxCol);
  styleGradeSeparatorRow(sheet, 31, 'KHỐI 10', maxCol);

  for (const spec of LEGACY_ORDERED_CLASSES) {
    const r = spec.row;
    const cls = classesByName.get(spec.name) || {
      id: `class_${spec.name}`,
      name: spec.name,
      grade: spec.grade,
      studentCount: 0,
      active: true,
      schoolYearId: week.schoolYearId,
    };
    const isAllowed = allowedClassIds.has(cls.id);
    const res = resultsMap.get(cls.id);
    const classStudentMap = studentsByClassId.get(cls.id) || new Map<string, Student>();
    const classSize = res?.studentCount ?? (cls.studentCount > 0 ? cls.studentCount : null);

    const clsViols = isAllowed
      ? violations.filter((v) => !v.deleted && v.weekId === week.id && v.classId === cls.id)
      : [];
    const clsLessons = isAllowed
      ? lessonRecords.filter((l) => !l.deleted && l.weekId === week.id && l.classId === cls.id)
      : [];

    const sumA = clsLessons.length > 0 ? clsLessons.reduce((a, l) => a + (l.countA || 0), 0) : null;
    const sumB = clsLessons.length > 0 ? clsLessons.reduce((a, l) => a + (l.countB || 0), 0) : null;
    const sumC = clsLessons.length > 0 ? clsLessons.reduce((a, l) => a + (l.countC || 0), 0) : null;
    const sumD = clsLessons.length > 0 ? clsLessons.reduce((a, l) => a + (l.countD || 0), 0) : null;

    const missingLessonA12 = useLiveWeekRules && isAllowed && (!sumA || sumA <= 0);
    const lessonFill12 = missingLessonA12 ? 'FFFFFF00' : undefined;

    sheet.getCell(r, 1).value = spec.stt;
    applyCellStyle(sheet.getCell(r, 1), { align: 'center' });
    sheet.getCell(r, 2).value = spec.name;
    applyCellStyle(sheet.getCell(r, 2), { bold: true, align: 'center', fill: lessonFill12 });
    sheet.getCell(r, 3).value = isAllowed ? classSize : null;
    applyCellStyle(sheet.getCell(r, 3), { align: 'center', numFmt: '0', fill: lessonFill12 });

    const duplicateNameKeys12 = buildDuplicateStudentNameKeys(classStudentMap.values());
    const fmtList = (list: ViolationRecord[]) => {
      const grouped = new Map<string, { name: string; count: number }>();
      for (const v of list) {
        const name = resolveStudentFullName(v, classStudentMap, duplicateNameKeys12);
        if (!name) continue;
        const key = v.studentId && classStudentMap.has(v.studentId) ? v.studentId : `raw:${name}`;
        const existing = grouped.get(key) || { name, count: 0 };
        existing.count += v.count || 1;
        grouped.set(key, existing);
      }
      return Array.from(grouped.values())
        .map((item) => (item.count > 1 ? `${item.name}-${item.count}` : item.name))
        .join('; ');
    };

    const pickByPred = (pred: (v: ViolationRecord) => boolean) => {
      const list = clsViols.filter(pred);
      if (list.length === 0) return { pts: null as number | null, txt: '' };
      const sumAbs = list.reduce((a, v) => a + Math.abs(v.totalPoints || 0), 0);
      return { pts: sumAbs > 0 ? sumAbs : null, txt: fmtList(list) };
    };

    const gP = pickByPred(isAbsenceP);
    const gK = pickByPred(isAbsenceK);
    const gXV = pickByPred((v) => v.violationTypeId === 'vt_xin_ve' || removeVietnameseTones(v.violationTypeName).includes('xin ve'));
    const gLate = pickByPred((v) => v.violationTypeId === 'vt_di_tre' || removeVietnameseTones(v.violationTypeName).includes('di tre'));
    const gUni = pickByPred((v) => v.violationTypeId === 'vt_dong_phuc' || v.violationTypeId === 'vt_phu_hieu' || v.violationTypeId === 'vt_giay_dep' || removeVietnameseTones(v.violationTypeName).includes('dong phuc'));
    const gPhone = pickByPred((v) => v.violationTypeId === 'vt_dien_thoai' || removeVietnameseTones(v.violationTypeName).includes('dien thoai'));
    const gSkip = pickByPred((v) => v.violationTypeId === 'vt_cup_tiet' || removeVietnameseTones(v.violationTypeName).includes('cup tiet'));
    const usedIds = new Set(
      clsViols
        .filter((v) =>
          isAbsenceP(v) ||
          isAbsenceK(v) ||
          v.violationTypeId === 'vt_xin_ve' ||
          v.violationTypeId === 'vt_di_tre' ||
          v.violationTypeId === 'vt_dong_phuc' ||
          v.violationTypeId === 'vt_phu_hieu' ||
          v.violationTypeId === 'vt_giay_dep' ||
          v.violationTypeId === 'vt_dien_thoai' ||
          v.violationTypeId === 'vt_cup_tiet' ||
          removeVietnameseTones(v.violationTypeName).includes('xin ve') ||
          removeVietnameseTones(v.violationTypeName).includes('di tre') ||
          removeVietnameseTones(v.violationTypeName).includes('dong phuc') ||
          removeVietnameseTones(v.violationTypeName).includes('dien thoai') ||
          removeVietnameseTones(v.violationTypeName).includes('cup tiet')
        )
        .map((v) => v.id)
    );
    const gOther = pickByPred((v) => !usedIds.has(v.id));
    let gOtherRichLines: OtherStyledLine[] = [];
    if (!useLiveWeekRules) {
      gP.txt = extractOriginalRawCellText(clsViols.filter(isAbsenceP)) || gP.txt;
      gK.txt = extractOriginalRawCellText(clsViols.filter(isAbsenceK)) || gK.txt;
      gXV.txt = extractOriginalRawCellText(clsViols.filter((v) => v.violationTypeId === 'vt_xin_ve' || removeVietnameseTones(v.violationTypeName).includes('xin ve'))) || gXV.txt;
      gLate.txt = extractOriginalRawCellText(clsViols.filter((v) => v.violationTypeId === 'vt_di_tre' || removeVietnameseTones(v.violationTypeName).includes('di tre'))) || gLate.txt;
      gUni.txt = extractOriginalRawCellText(clsViols.filter((v) => v.violationTypeId === 'vt_dong_phuc' || v.violationTypeId === 'vt_phu_hieu' || v.violationTypeId === 'vt_giay_dep' || removeVietnameseTones(v.violationTypeName).includes('dong phuc'))) || gUni.txt;
      gPhone.txt = extractOriginalRawCellText(clsViols.filter((v) => v.violationTypeId === 'vt_dien_thoai' || removeVietnameseTones(v.violationTypeName).includes('dien thoai'))) || gPhone.txt;
      gSkip.txt = extractOriginalRawCellText(clsViols.filter((v) => v.violationTypeId === 'vt_cup_tiet' || removeVietnameseTones(v.violationTypeName).includes('cup tiet'))) || gSkip.txt;
      gOther.txt = extractOriginalRawCellText(clsViols.filter((v) => !usedIds.has(v.id))) || gOther.txt;
    } else {
      const gOtherLines: string[] = [];
      if (gOther.txt) {
        gOtherLines.push(`- ${gOther.txt}`);
      }

      // Include daily cleaning deductions (classroom, etc.) in "Vi phạm khác" for live weeks
      const clsDailyCleaning = isAllowed
        ? cleaningRecords.filter(
            (c) =>
              !c.deleted &&
              c.weekId === week.id &&
              c.classId === cls.id &&
              c.category !== 'weekend_cleaning' &&
              c.category !== 'flowerbed' &&
              c.category !== 'volunteer_labor' &&
              c.status !== 'not_checked'
          )
        : [];
      const dailyClnSum = clsDailyCleaning.reduce((a, c) => a + (c.points || 0), 0);
      const sigDailyCln = clsDailyCleaning.filter(
        (c) =>
          (c.points || 0) !== 0 ||
          c.status === 'not_ensured' ||
          Boolean((c.notes || '').trim()) ||
          Boolean((c.evidenceNote || '').trim())
      );
      if (dailyClnSum <= 0 && sigDailyCln.length > 0) {
        const extraDeduct = Math.abs(dailyClnSum);
        if (extraDeduct > 0) {
          gOther.pts = (gOther.pts ?? 0) + extraDeduct;
        }
        const dailyNotes = sigDailyCln.map((c) => {
          const statusLabel = c.status === 'not_ensured' ? 'Chưa đảm bảo' : 'Đảm bảo';
          const noteParts = [c.notes?.trim(), c.evidenceNote?.trim()].filter((x): x is string => Boolean(x));
          const uniqueNotes = Array.from(new Set(noteParts));
          const noteStr = uniqueNotes.length > 0 ? ` (${uniqueNotes.join('; ')})` : '';
          return `- Vệ sinh hằng ngày (${formatDateDDMMYYYY(c.date)}): ${statusLabel}${noteStr}`;
        });
        gOtherLines.push(...dailyNotes);
      }

      const clsDailyAdj = isAllowed
        ? bonusRecords.filter(
            (b) =>
              !b.deleted &&
              b.weekId === week.id &&
              b.classId === cls.id &&
              b.category === 'daily_adjustment' &&
              (b.points || 0) <= 0
          )
        : [];
      if (clsDailyAdj.length > 0) {
        const adjDeductSum = clsDailyAdj.reduce((a, b) => a + Math.abs(b.points || 0), 0);
        if (adjDeductSum > 0) {
          gOther.pts = (gOther.pts ?? 0) + adjDeductSum;
        }
        const adjNotes = clsDailyAdj
          .filter((b) => b.reason)
          .map((b) => {
            const dateStr = b.date ? ` (${formatDateDDMMYYYY(b.date)})` : '';
            return `- ${b.reason}${dateStr}: ${b.points}đ`;
          });
        gOtherLines.push(...adjNotes);
      }
      gOther.txt = gOtherLines.join('\n');
      gOtherRichLines = gOtherLines.map((line) => ({
        text: line,
        color: getOtherLineColorArgb(line),
      }));
    }

    const writePair = (c1: number, pair: { pts: number | null; txt: string }, fillColor?: string) => {
      sheet.getCell(r, c1).value = pair.pts;
      applyCellStyle(sheet.getCell(r, c1), { align: 'center', numFmt: '0', fill: fillColor });
      sheet.getCell(r, c1 + 1).value = pair.txt || null;
      applyCellStyle(sheet.getCell(r, c1 + 1), { align: 'left', wrap: true, size: 10, fill: fillColor });
    };

    writePair(4, gP, lessonFill12);
    writePair(6, gK, lessonFill12);
    writePair(8, gXV, lessonFill12);

    sheet.getCell(r, 10).value = sumA;
    applyCellStyle(sheet.getCell(r, 10), { align: 'center', numFmt: '0', fill: lessonFill12 });
    sheet.getCell(r, 11).value = sumB && sumB > 0 ? sumB : null;
    applyCellStyle(sheet.getCell(r, 11), { align: 'center', numFmt: '0', fill: lessonFill12 });
    sheet.getCell(r, 12).value = sumC && sumC > 0 ? sumC : null;
    applyCellStyle(sheet.getCell(r, 12), { align: 'center', numFmt: '0', fill: lessonFill12 });
    sheet.getCell(r, 13).value = sumD && sumD > 0 ? sumD : null;
    applyCellStyle(sheet.getCell(r, 13), { align: 'center', numFmt: '0', fill: lessonFill12 });

    writePair(14, gLate);
    writePair(16, gUni);
    writePair(18, gPhone);
    writePair(20, gSkip);
    sheet.getCell(r, 22).value = gOther.pts;
    applyCellStyle(sheet.getCell(r, 22), { align: 'center', numFmt: '0' });
    if (useLiveWeekRules) {
      applyOtherCellRichText(sheet.getCell(r, 23), gOtherRichLines);
    } else {
      sheet.getCell(r, 23).value = gOther.txt || null;
      applyCellStyle(sheet.getCell(r, 23), { align: 'left', wrap: true, size: 10 });
    }

    const clnNote = isAllowed ? getFlowerbedAndCleaningNotes(cls.id, week.id, cleaningRecords) : '';
    const clnPts = isAllowed && res ? (res.weekendCleaningScore ?? 0) : null;
    sheet.getCell(r, 24).value = clnPts !== null && (clnPts !== 0 || clnNote) ? clnPts : null;
    applyCellStyle(sheet.getCell(r, 24), { align: 'center', numFmt: '0' });
    sheet.getCell(r, 25).value = clnNote || null;
    applyCellStyle(sheet.getCell(r, 25), { align: 'left', wrap: true, size: 10 });

    const thmPts = isAllowed && res && res.themeScore ? res.themeScore : null;
    sheet.getCell(r, 26).value = thmPts;
    applyCellStyle(sheet.getCell(r, 26), { align: 'center', numFmt: '0' });

    const aaCell = sheet.getCell(r, 27);
    const abCell = sheet.getCell(r, 28);
    if (isAllowed && res) {
      const deductSum =
        (gP.pts ?? 0) +
        (gK.pts ?? 0) +
        (gXV.pts ?? 0) +
        (sumB ?? 0) * 5 +
        (sumC ?? 0) * 10 +
        (sumD ?? 0) * 15 +
        (gLate.pts ?? 0) +
        (gUni.pts ?? 0) +
        (gPhone.pts ?? 0) +
        (gSkip.pts ?? 0) +
        (gOther.pts ?? 0);
      const calcTotal = (res.startScore ?? startScore) - deductSum + (clnPts ?? 0) + (thmPts ?? 0);
      const formulaExpr = `${res.startScore ?? startScore}-D${r}-F${r}-H${r}-(K${r}*5+L${r}*10+M${r}*15)-N${r}-P${r}-R${r}-T${r}-V${r}+X${r}+Z${r}`;

      if (hasExtraAdj) {
        const adj = Number((res.totalScore - calcTotal).toFixed(2));
        sheet.getCell(r, 29).value = adj !== 0 ? adj : null;
        applyCellStyle(sheet.getCell(r, 29), { align: 'center', numFmt: '0' });
        aaCell.value = { formula: `${formulaExpr}+AC${r}`, result: res.totalScore };
      } else if (Math.abs(calcTotal - res.totalScore) < 0.01) {
        aaCell.value = { formula: formulaExpr, result: res.totalScore };
      } else {
        aaCell.value = res.totalScore;
      }
      abCell.value = res.rank;
    } else {
      aaCell.value = null;
      abCell.value = null;
    }

    const isLow = Boolean(res && res.totalScore < (week.laborPenaltyThreshold ?? 150));
    const isTop = Boolean(res && (res.isTopOfGrade || res.rank === 1));
    applyCellStyle(aaCell, {
      bold: true,
      fill: 'FFFEF9C3',
      align: 'center',
      color: isLow ? 'FFDC2626' : isTop ? 'FF15803D' : 'FF1E3A8A',
      numFmt: '0',
    });
    applyCellStyle(abCell, {
      bold: true,
      fill: isTop ? 'FFDCFCE7' : 'FFF8FAFC',
      align: 'center',
      color: isTop ? 'FF15803D' : isLow ? 'FFDC2626' : 'FF0F172A',
      numFmt: '0',
    });

    sheet.getRow(r).height = safeLineHeight(
      [gP.txt, gK.txt, gXV.txt, gLate.txt, gUni.txt, gPhone.txt, gSkip.txt, gOther.txt, clnNote],
      [18, 18, 16, 18, 18, 18, 18, 22, 18],
      22
    );
  }

  sheet.getColumn(1).width = 5;
  sheet.getColumn(2).width = 7.5;
  sheet.getColumn(3).width = 6;
  for (const c of [4, 6, 8, 14, 16, 18, 20, 22, 24, 26]) {
    sheet.getColumn(c).width = 8;
  }
  for (const c of [5, 7, 9, 15, 17, 19, 21, 23, 25]) {
    sheet.getColumn(c).width = 18;
  }
  for (const c of [10, 11, 12, 13]) {
    sheet.getColumn(c).width = 7;
  }
  sheet.getColumn(27).width = 11;
  sheet.getColumn(28).width = 9;
  if (hasExtraAdj) sheet.getColumn(29).width = 11;
}

/**
 * Pure ExcelJS workbook builder for Option 2.2 ("Danh sách vi phạm theo tuần (Mẫu cũ)").
 * Separated from DOM download so both browser export & Node verification tests reuse exact logic.
 */
export function buildLegacyWeeklyViolationsWorkbook(params: {
  settings: SettingPublic;
  selectedWeeks: CompetitionWeek[];
  classes: SchoolClass[];
  students: Student[];
  violations: ViolationRecord[];
  lessonRecords: LessonRecord[];
  cleaningRecords: CleaningRecord[];
  bonusRecords: BonusRecord[];
  participations: ActivityParticipation[];
  weeklyResults: WeeklyResult[];
  weeklyThemes: WeeklyTheme[];
  historicalSheetSnapshots?: HistoricalSheetSnapshot[];
  allowedClassIds: Set<string>;
  isAdmin: boolean;
  isPublic?: boolean;
}): {
  workbook: ExcelJS.Workbook;
  exportedWeekNumbers: number[];
  skippedWeekNumbers: number[];
  fileName: string;
} {
  const {
    settings,
    selectedWeeks,
    classes,
    students,
    violations,
    lessonRecords,
    cleaningRecords,
    bonusRecords,
    participations,
    weeklyResults,
    weeklyThemes,
    historicalSheetSnapshots = [],
    allowedClassIds,
    isAdmin,
    isPublic = false,
  } = params;

  const sortedWeeks = [...selectedWeeks].sort((a, b) => a.weekNumber - b.weekNumber);
  const snapshotByWeekId = new Map<string, HistoricalSheetSnapshot>();
  for (const snap of historicalSheetSnapshots) {
    if (snap.weekNumber >= 1 && snap.weekNumber <= 14) {
      snapshotByWeekId.set(snap.weekId, snap);
    }
  }
  const hasFullSchoolScope =
    allowedClassIds.size >= Math.min(classes.length || 31, LEGACY_ORDERED_CLASSES.length);

  const classesByName = new Map<string, SchoolClass>();
  for (const c of classes) {
    classesByName.set(c.name.toUpperCase().replace(/\s+/g, ''), c);
  }

  const studentsByClassId = new Map<string, Map<string, Student>>();
  for (const s of students) {
    if (s.deleted) continue;
    const map = studentsByClassId.get(s.classId) || new Map<string, Student>();
    map.set(s.id, s);
    studentsByClassId.set(s.classId, map);
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = settings.schoolName || 'TRƯỜNG THPT VĨNH THẠNH';
  wb.created = new Date();

  const exportedWeekNumbers: number[] = [];
  const skippedWeekNumbers: number[] = [];

  for (const week of sortedWeeks) {
    const exactSnapshot =
      week.weekNumber >= 1 && week.weekNumber <= 14 ? snapshotByWeekId.get(week.id) : undefined;
    const hasData =
      Boolean(exactSnapshot) ||
      (isPublic
        ? weeklyResults.some((r) => r.weekId === week.id && r.published)
        : weekHasExportableData({
            week,
            weeklyResults,
            violations,
            lessonRecords,
            cleaningRecords,
            bonusRecords,
            participations,
          }));
    if (!hasData) {
      skippedWeekNumbers.push(week.weekNumber);
      continue;
    }

    // For Weeks 1-14 with a saved verbatim Excel snapshot, emit the exact uploaded sheet untouched!
    if (exactSnapshot && hasFullSchoolScope && !isPublic) {
      const restored = applyHistoricalSheetSnapshotToWorkbook(
        wb,
        exactSnapshot,
        `TUẦN ${pad2(week.weekNumber)}`
      );
      if (restored) {
        exportedWeekNumbers.push(week.weekNumber);
        continue;
      }
    }

    const resultsMap = resolveWeekResultsByClassId({
      week,
      classesByName,
      weeklyResults,
      violations,
      lessonRecords,
      cleaningRecords,
      participations,
      bonusRecords,
      themes: weeklyThemes,
      isAdmin,
      isPublic,
    });

    if (week.weekNumber <= 2) {
      buildWeek1To2LegacySheet({
        wb,
        settings,
        week,
        resultsMap,
        classesByName,
        studentsByClassId,
        violations,
        lessonRecords,
        cleaningRecords,
        bonusRecords,
        allowedClassIds,
      });
    } else if (week.weekNumber === 3) {
      buildWeek3LegacySheet({
        wb,
        settings,
        week,
        resultsMap,
        classesByName,
        studentsByClassId,
        violations,
        lessonRecords,
        cleaningRecords,
        bonusRecords,
        allowedClassIds,
      });
    } else {
      buildStandardWeek4PlusSheet({
        wb,
        settings,
        week,
        resultsMap,
        classesByName,
        studentsByClassId,
        violations,
        lessonRecords,
        cleaningRecords,
        bonusRecords,
        participations,
        allowedClassIds,
      });
    }

    exportedWeekNumbers.push(week.weekNumber);
  }

  if (exportedWeekNumbers.length === 0) {
    throw new Error('Không có tuần nào có dữ liệu để xuất Excel theo mẫu cũ.');
  }

  const firstW = pad2(exportedWeekNumbers[0]);
  const lastW = pad2(exportedWeekNumbers[exportedWeekNumbers.length - 1]);
  const fileName =
    exportedWeekNumbers.length === 1
      ? `Danh_sach_vi_pham_tuan_${firstW}_Mau_cu.xlsx`
      : `Danh_sach_vi_pham_tuan_${firstW}_den_${lastW}_Mau_cu.xlsx`;

  return { workbook: wb, exportedWeekNumbers, skippedWeekNumbers, fileName };
}

/**
 * Generates an empty frame-only template (without any student/violation records)
 * matching the standard TUẦN 14 layout.
 */
export function buildEmptyLegacyTemplateWorkbook(settings: SettingPublic): ExcelJS.Workbook {
  const dummyWeek: CompetitionWeek = {
    id: 'template_week',
    weekNumber: 14,
    name: 'TUẦN MẪU',
    schoolYearId: settings.currentSchoolYearId || 'sy_2026_2027',
    startDate: '2026-12-04',
    endDate: '2026-12-10',
    activeDays: ['2026-12-04', '2026-12-05', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'],
    startScore: 200,
    themeName: '',
    status: 'not_started',
    published: false,
    laborPenaltyEnabled: true,
    laborPenaltyThreshold: 150,
  };
  const wb = new ExcelJS.Workbook();
  buildStandardWeek4PlusSheet({
    wb,
    settings,
    week: dummyWeek,
    resultsMap: new Map(),
    classesByName: new Map(),
    studentsByClassId: new Map(),
    violations: [],
    lessonRecords: [],
    cleaningRecords: [],
    bonusRecords: [],
    participations: [],
    allowedClassIds: new Set(),
  });
  return wb;
}

export async function exportLegacyWeeklyViolationsExcel(params: {
  settings: SettingPublic;
  selectedWeeks: CompetitionWeek[];
  classes: SchoolClass[];
  students: Student[];
  violations: ViolationRecord[];
  lessonRecords: LessonRecord[];
  cleaningRecords: CleaningRecord[];
  bonusRecords: BonusRecord[];
  participations: ActivityParticipation[];
  weeklyResults: WeeklyResult[];
  weeklyThemes: WeeklyTheme[];
  historicalSheetSnapshots?: HistoricalSheetSnapshot[];
  allowedClassIds: Set<string>;
  isAdmin: boolean;
  isPublic?: boolean;
}): Promise<{ exportedWeekNumbers: number[]; skippedWeekNumbers: number[]; fileName: string }> {
  const { workbook, exportedWeekNumbers, skippedWeekNumbers, fileName } =
    buildLegacyWeeklyViolationsWorkbook(params);

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return { exportedWeekNumbers, skippedWeekNumbers, fileName };
}
