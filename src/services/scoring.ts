import {
  ActivityParticipation,
  BonusRecord,
  CleaningRecord,
  CompetitionWeek,
  GradeLevel,
  LessonRecord,
  SchoolClass,
  ViolationRecord,
  WeeklyResult,
  WeeklyTheme,
} from '../types';
import { assignExcelRanks } from '../utils/vietnamese';

export interface ClassWeeklyScoreInput {
  cls: SchoolClass;
  week: CompetitionWeek;
  violations: ViolationRecord[];
  lessonRecords: LessonRecord[];
  cleaningRecords: CleaningRecord[];
  participations: ActivityParticipation[];
  bonusRecords: BonusRecord[];
  theme?: WeeklyTheme;
  existingFrozenResult?: WeeklyResult;
}

/**
 * Computes weekly score breakdown for a single class.
 * Respects historical snapshots and finalized/locked weeks so rule changes never alter past locked weeks.
 */
export function computeClassWeeklyResult(input: ClassWeeklyScoreInput): WeeklyResult {
  const {
    cls,
    week,
    violations,
    lessonRecords,
    cleaningRecords,
    participations,
    bonusRecords,
    theme,
    existingFrozenResult,
  } = input;

  // If week is finalized/locked or historical snapshot already locked, preserve frozen snapshot!
  if (
    week.status === 'finalized' &&
    existingFrozenResult &&
    existingFrozenResult.weekId === week.id &&
    existingFrozenResult.classId === cls.id
  ) {
    return existingFrozenResult;
  }

  // If this is an imported historical snapshot without live breakdown override, keep snapshot scores
  if (existingFrozenResult?.isHistoricalSnapshot && week.isHistorical) {
    return existingFrozenResult;
  }

  const startScore = week.startScore ?? 200;
  const activeDays = week.activeDays || [];

  // 1. Daily points (sum of violations + daily adjustments on active days)
  // Avoid double-counting: skip records marked includedInDayTotal === false
  const dayScores: Record<string, number> = {};
  for (const d of activeDays) {
    dayScores[d] = 0;
  }

  let dailyViolationTotal = 0;
  const classViolations = violations.filter(
    (v) => !v.deleted && v.weekId === week.id && v.classId === cls.id
  );
  for (const v of classViolations) {
    if (v.includedInDayTotal === false) continue;
    if (dayScores[v.date] !== undefined) {
      dayScores[v.date] += v.totalPoints;
    } else {
      dayScores[v.date] = (dayScores[v.date] || 0) + v.totalPoints;
    }
    dailyViolationTotal += v.totalPoints;
  }

  const classBonuses = bonusRecords.filter(
    (b) => !b.deleted && b.weekId === week.id && b.classId === cls.id
  );
  for (const b of classBonuses) {
    if (b.category === 'daily_adjustment') {
      if (b.date) {
        dayScores[b.date] = (dayScores[b.date] || 0) + b.points;
      }
      dailyViolationTotal += b.points;
    }
  }

  // 2. Lesson book (Sổ đầu bài): A=0, B=-5, C=-10, D=-15
  const classLessons = lessonRecords.filter(
    (l) => !l.deleted && l.weekId === week.id && l.classId === cls.id
  );
  const lessonPenalty = classLessons.reduce((acc, item) => acc + (item.totalPenalty || 0), 0);

  // 3. Cleaning (Vệ sinh cuối tuần & Bồn hoa) + daily cleaning adjustments
  const classCleaning = cleaningRecords.filter(
    (c) => !c.deleted && c.weekId === week.id && c.classId === cls.id
  );
  const weekendCleaningScore = classCleaning
    .filter((c) => c.category === 'weekend_cleaning')
    .reduce((acc, c) => acc + (c.status === 'not_checked' ? 0 : c.points), 0);

  const flowerbedScore = classCleaning
    .filter((c) => c.category === 'flowerbed')
    .reduce((acc, c) => acc + (c.status === 'not_checked' ? 0 : c.points), 0);

  // Daily cleaning categories (classroom, hallway, assigned_area, campus_landscape) apply to dayScores & dailyViolationTotal
  const dailyCleaningRecords = classCleaning.filter(
    (c) =>
      c.category !== 'weekend_cleaning' &&
      c.category !== 'flowerbed' &&
      c.category !== 'volunteer_labor' &&
      c.status !== 'not_checked'
  );
  for (const c of dailyCleaningRecords) {
    if (c.date) {
      if (dayScores[c.date] !== undefined) {
        dayScores[c.date] += c.points;
      } else {
        dayScores[c.date] = (dayScores[c.date] || 0) + c.points;
      }
    }
    dailyViolationTotal += c.points;
  }

  // 4. Volunteer labor (bonus records + cleaning module's volunteer_labor category)
  const volunteerBonusScore = classBonuses
    .filter((b) => b.category === 'volunteer')
    .reduce((acc, b) => acc + b.points, 0);
  const volunteerCleaningScore = classCleaning
    .filter((c) => c.category === 'volunteer_labor' && c.status !== 'not_checked')
    .reduce((acc, c) => acc + c.points, 0);
  const volunteerScore = volunteerBonusScore + volunteerCleaningScore;

  // 5. Movements / Activities ("4. Phong trào và hội thi") — enabled from Week 15 onward
  const classParticipations = participations.filter(
    (p) => !p.deleted && p.weekId === week.id && p.classId === cls.id
  );
  const movementScore = classParticipations.reduce((acc, p) => acc + (p.points || 0), 0);

  // 6. Weekly theme score
  const useLiveThemeRules = week.weekNumber >= 15 && !week.isHistorical;
  let themeScore = 0;
  const manualThemeBonuses = classBonuses.filter((b) => b.category === 'theme');
  if (manualThemeBonuses.length > 0) {
    themeScore = manualThemeBonuses.reduce((acc, b) => acc + b.points, 0);
  } else if (theme && theme.evaluationMode === 'auto') {
    themeScore = evaluateAutoThemeScore(
      theme,
      classViolations,
      classLessons,
      classCleaning,
      useLiveThemeRules
    );
  }

  // 7. Other adjustments
  const otherBonus = classBonuses
    .filter((b) => b.category === 'other')
    .reduce((acc, b) => acc + b.points, 0);
  const otherScore = otherBonus;

  // Total (NO artificial 0 or 200 cap!)
  const totalScore =
    startScore +
    dailyViolationTotal +
    lessonPenalty +
    weekendCleaningScore +
    flowerbedScore +
    volunteerScore +
    movementScore +
    themeScore +
    otherScore;

  const threshold = week.laborPenaltyThreshold ?? 150;
  const needsLaborPenalty = (week.laborPenaltyEnabled ?? true) && totalScore < threshold;

  return {
    id: `${week.id}_${cls.id}`,
    weekId: week.id,
    weekNumber: week.weekNumber,
    classId: cls.id,
    className: cls.name,
    grade: cls.grade,
    studentCount: cls.studentCount,
    startScore,
    dayScores,
    dailyViolationTotal,
    lessonPenalty,
    weekendCleaningScore,
    flowerbedScore,
    volunteerScore,
    movementScore,
    themeScore,
    otherScore,
    totalScore,
    rank: 1,
    isTopOfGrade: false,
    needsLaborPenalty,
    published: week.published,
    isHistoricalSnapshot: false,
  };
}

function evaluateAutoThemeScore(
  theme: WeeklyTheme,
  violations: ViolationRecord[],
  lessons: LessonRecord[],
  cleaning: CleaningRecord[],
  useLiveThemeRules: boolean
): number {
  const code = theme.ruleCode || '';
  const bonus = theme.bonusPoints ?? 20;

  if (code === 'max_excused_3') {
    const excusedCount = violations
      .filter(
        (v) =>
          v.violationTypeName.includes('(P)') ||
          v.violationTypeId === 'vt_vang_p' ||
          v.violationTypeName.toLowerCase().includes('vắng có phép')
      )
      .reduce((acc, v) => acc + (v.count || 0), 0);
    const unexcusedCount = violations
      .filter(
        (v) =>
          v.violationTypeName.includes('(K)') ||
          v.violationTypeId === 'vt_vang_k' ||
          v.violationTypeName.toLowerCase().includes('không phép')
      )
      .reduce((acc, v) => acc + (v.count || 0), 0);
    const maxAllowed = theme.maxExcusedAbsences ?? 3;
    return excusedCount <= maxAllowed && unexcusedCount === 0 ? bonus : 0;
  }

  if (code === 'good_cleaning') {
    if (useLiveThemeRules) {
      // Week 15+: based ONLY on "1. Vệ sinh lớp học hằng ngày" (classroom) & "2. Vệ sinh cuối tuần" (weekend_cleaning).
      // Only "not_ensured" disqualifies; "ensured" or "not_checked" earns +20.
      const relevant = cleaning.filter(
        (c) => c.category === 'classroom' || c.category === 'weekend_cleaning'
      );
      const hasFail = relevant.some((c) => c.status === 'not_ensured');
      return hasFail ? 0 : bonus;
    }
    const checked = cleaning.filter((c) => c.status !== 'not_checked');
    if (checked.length === 0) return 0; // Historical weeks preserve prior rule
    const hasFail = checked.some((c) => c.status === 'not_ensured');
    return hasFail ? 0 : bonus;
  }

  if (code === 'uniform_and_punctuality') {
    if (useLiveThemeRules) {
      // Week 15+: based ONLY on "Đi học trễ" and "Không đúng đồng phục".
      const hasViol = violations.some((v) => {
        const name = (v.violationTypeName || '').toLowerCase();
        return (
          v.violationTypeId === 'vt_dong_phuc' ||
          v.violationTypeId === 'vt_di_tre' ||
          name.includes('không đúng đồng phục') ||
          name.includes('đi học trễ') ||
          name.includes('đi trễ')
        );
      });
      return hasViol ? 0 : bonus;
    }
    const hasViol = violations.some(
      (v) =>
        v.violationTypeId === 'vt_dong_phuc' ||
        v.violationTypeId === 'vt_di_tre' ||
        v.violationTypeId === 'vt_phu_hieu' ||
        v.violationTypeId === 'vt_giay_dep' ||
        v.violationTypeName.toLowerCase().includes('đồng phục') ||
        v.violationTypeName.toLowerCase().includes('phù hiệu') ||
        v.violationTypeName.toLowerCase().includes('giày dép') ||
        v.violationTypeName.toLowerCase().includes('trễ') ||
        v.violationTypeName.toLowerCase().includes('giờ giấc')
    );
    return hasViol ? 0 : bonus;
  }

  if (code === 'lesson_book_tiered') {
    if (lessons.length === 0) return 0;
    const totalB = lessons.reduce((acc, l) => acc + (l.countB || 0), 0);
    const totalCD = lessons.reduce((acc, l) => acc + (l.countC || 0) + (l.countD || 0), 0);
    const totalA = lessons.reduce((acc, l) => acc + (l.countA || 0), 0);
    if (totalA === 0 && totalB === 0 && totalCD === 0) return 0;
    if (totalCD > 0) return 0;
    if (totalB === 0) return bonus; // 100% tiết A: +20
    if (totalB === 1) return Math.max(0, bonus - 5); // 1 tiết B: +15
    if (totalB === 2) return Math.max(0, bonus - 10); // 2 tiết B: +10
    return 0;
  }

  return 0;
}

/**
 * Ranks all 31 classes separated by grade (10, 11, 12) using Excel RANK rules,
 * applying tie-breaker confirmations and labor penalty flags.
 */
export function rankWeeklyResultsByGrade(
  rawResults: WeeklyResult[],
  week: CompetitionWeek
): Record<GradeLevel, WeeklyResult[]> {
  const grades: GradeLevel[] = ['10', '11', '12'];
  const grouped: Record<GradeLevel, WeeklyResult[]> = {
    '10': [],
    '11': [],
    '12': [],
  };

  for (const grade of grades) {
    const gradeItems = rawResults.filter((r) => r.grade === grade);
    const useImportedHistoricalRanks =
      Boolean(week.isHistorical) &&
      gradeItems.length > 0 &&
      gradeItems.every((r) => r.isHistoricalSnapshot && Number.isFinite(r.rank) && r.rank >= 1);

    const ranked = useImportedHistoricalRanks
      ? [...gradeItems].sort(
          (a, b) =>
            a.rank - b.rank ||
            b.totalScore - a.totalScore ||
            a.className.localeCompare(b.className)
        )
      : assignExcelRanks(gradeItems);

    const threshold = week.laborPenaltyThreshold ?? 150;
    const penaltyEnabled = week.laborPenaltyEnabled ?? true;
    const noneBelowThreshold =
      penaltyEnabled &&
      ranked.length > 0 &&
      ranked.every((r) => r.totalScore >= threshold);

    const maxRank = ranked.length > 0 ? Math.max(...ranked.map((r) => r.rank)) : 1;
    const topTieCount = ranked.filter((r) => r.rank === 1).length;
    const lastTieCount = ranked.filter((r) => r.rank === maxRank).length;

    const tieWinnerId = week.tieWinnerOverrides?.[grade];
    const lastPlaceOverrideId = week.lastPlaceOverrides?.[grade];

    grouped[grade] = ranked.map((r) => {
      const isTopOfGrade =
        topTieCount > 1 && tieWinnerId ? r.classId === tieWinnerId : r.rank === 1;

      let needsLaborPenalty = penaltyEnabled && r.totalScore < threshold;
      if (penaltyEnabled && noneBelowThreshold && week.requireLastPlaceLaborIfNoneBelow) {
        if (lastTieCount > 1 && lastPlaceOverrideId) {
          needsLaborPenalty = r.classId === lastPlaceOverrideId;
        } else {
          needsLaborPenalty = r.rank === maxRank;
        }
      }

      return {
        ...r,
        isTopOfGrade,
        needsLaborPenalty,
      };
    });
  }

  return grouped;
}
