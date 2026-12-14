import {
  CompetitionWeek,
  GradeLevel,
  SchoolClass,
  SchoolYear,
  SettingPublic,
  ViolationType,
  WeeklyTheme,
} from '../types';
import { buildCompetitionWeekDays } from '../utils/vietnamese';

export const BOOTSTRAP_ADMIN_EMAIL = 'th_dien.c3vinhthanh@cantho.edu.vn';
export const DEFAULT_SCHOOL_YEAR_ID = 'sy_2026_2027';
export const DEFAULT_SCHOOL_YEAR_LABEL = '2026 - 2027';

export const PRESET_SCHOOL_YEARS: SchoolYear[] = [
  { id: 'sy_2026_2027', name: '2026 - 2027', startDate: '2026-09-05', endDate: '2027-05-31', isActive: true },
  { id: 'sy_2027_2028', name: '2027 - 2028', startDate: '2027-09-05', endDate: '2028-05-31', isActive: false },
  { id: 'sy_2028_2029', name: '2028 - 2029', startDate: '2028-09-05', endDate: '2029-05-31', isActive: false },
  { id: 'sy_2029_2030', name: '2029 - 2030', startDate: '2029-09-05', endDate: '2030-05-31', isActive: false },
  { id: 'sy_2030_2031', name: '2030 - 2031', startDate: '2030-09-05', endDate: '2031-05-31', isActive: false },
  { id: 'sy_2031_2032', name: '2031 - 2032', startDate: '2031-09-05', endDate: '2032-05-31', isActive: false },
];

export const DEFAULT_PUBLIC_SETTINGS: SettingPublic = {
  id: 'public_config',
  schoolName: 'TRƯỜNG THPT VĨNH THẠNH',
  managingUnit: 'ĐOÀN THANH NIÊN',
  systemTitle: 'HỆ THỐNG QUẢN LÝ NỀ NẾP VÀ THI ĐUA HỌC SINH',
  currentSchoolYearId: DEFAULT_SCHOOL_YEAR_ID,
  currentSchoolYearLabel: DEFAULT_SCHOOL_YEAR_LABEL,
  activeWeekId: 'week_15',
  logoDataUrl: '',
  defaultStartScore: 200,
  warningThreshold: 150,
  announcements: [
    {
      id: 'ann_welcome_2026',
      title: 'Triển khai hệ thống quản lý nề nếp trực tuyến năm học 2026 – 2027',
      content:
        'Đoàn trường THPT Vĩnh Thạnh chính thức áp dụng hệ thống theo dõi nề nếp, điểm danh vi phạm, sổ đầu bài, vệ sinh trường lớp và tổng kết thi đua tuần trực tuyến.',
      date: '2026-12-11',
      pinned: true,
    },
  ],
};

const RAW_CLASSES: Array<{ name: string; grade: GradeLevel }> = [
  // Khối 10 - 10 lớp
  { name: '10A1', grade: '10' },
  { name: '10A2', grade: '10' },
  { name: '10A3', grade: '10' },
  { name: '10A4', grade: '10' },
  { name: '10A5', grade: '10' },
  { name: '10A6', grade: '10' },
  { name: '10A7', grade: '10' },
  { name: '10B', grade: '10' },
  { name: '10C1', grade: '10' },
  { name: '10C2', grade: '10' },
  // Khối 11 - 10 lớp
  { name: '11A1', grade: '11' },
  { name: '11A2', grade: '11' },
  { name: '11A3', grade: '11' },
  { name: '11A4', grade: '11' },
  { name: '11A5', grade: '11' },
  { name: '11A6', grade: '11' },
  { name: '11B1', grade: '11' },
  { name: '11B2', grade: '11' },
  { name: '11C1', grade: '11' },
  { name: '11C2', grade: '11' },
  // Khối 12 - 11 lớp
  { name: '12A1', grade: '12' },
  { name: '12A2', grade: '12' },
  { name: '12A3', grade: '12' },
  { name: '12A4', grade: '12' },
  { name: '12A5', grade: '12' },
  { name: '12B1', grade: '12' },
  { name: '12B2', grade: '12' },
  { name: '12C1', grade: '12' },
  { name: '12C2', grade: '12' },
  { name: '12C3', grade: '12' },
  { name: '12C4', grade: '12' },
];

export const DEFAULT_31_CLASSES: SchoolClass[] = RAW_CLASSES.map((c, idx) => ({
  id: `class_${c.name}`,
  name: c.name,
  grade: c.grade,
  studentCount: 0,
  homeroomTeacherName: '',
  homeroomTeacherId: '',
  active: true,
  schoolYearId: DEFAULT_SCHOOL_YEAR_ID,
  order: idx + 1,
}));

export const DEFAULT_VIOLATION_TYPES: ViolationType[] = [
  {
    id: 'vt_vang_p',
    code: 'P',
    name: 'Vắng có phép (P)',
    defaultPoints: -2,
    isAbsenceExcused: true,
    active: true,
    order: 1,
  },
  {
    id: 'vt_vang_k',
    code: 'K',
    name: 'Vắng không phép (K)',
    defaultPoints: -10,
    isAbsenceUnexcused: true,
    active: true,
    order: 2,
  },
  {
    id: 'vt_xin_ve',
    code: 'XV',
    name: 'Xin về',
    defaultPoints: -1,
    pointsOptions: [-1, -2],
    active: true,
    order: 3,
  },
  {
    id: 'vt_di_tre',
    code: 'DT',
    name: 'Đi học trễ',
    defaultPoints: -1,
    isLate: true,
    active: true,
    order: 4,
  },
  {
    id: 'vt_dong_phuc',
    code: 'DP',
    name: 'Không đúng đồng phục',
    defaultPoints: -3,
    active: true,
    order: 5,
  },
  {
    id: 'vt_dien_thoai',
    code: 'DTDD',
    name: 'Sử dụng điện thoại',
    defaultPoints: -20,
    active: true,
    order: 6,
  },
  {
    id: 'vt_cup_tiet',
    code: 'CT',
    name: 'Cúp tiết',
    defaultPoints: -10,
    active: true,
    order: 7,
  },
  {
    id: 'vt_phu_hieu',
    code: 'PH',
    name: 'Không đeo phù hiệu',
    defaultPoints: -2,
    active: true,
    order: 8,
  },
  {
    id: 'vt_giay_dep',
    code: 'GD',
    name: 'Vi phạm giày dép',
    defaultPoints: -2,
    active: true,
    order: 9,
  },
  {
    id: 'vt_khac',
    code: 'KHAC',
    name: 'Vi phạm khác',
    defaultPoints: -2,
    active: true,
    order: 10,
  },
];

export const DEFAULT_WEEKLY_THEMES: WeeklyTheme[] = [
  {
    id: 'theme_1',
    title: '1. Vắng không quá 3p + 20 điểm/tuần',
    description: 'Vắng không quá 3 lượt có phép (P) trong tuần và không vắng không phép (K): +20 điểm/tuần.',
    conditionSummary: 'Vắng không quá 3p + 20 điểm/tuần',
    bonusPoints: 20,
    evaluationMode: 'auto',
    ruleCode: 'max_excused_3',
    maxExcusedAbsences: 3,
  },
  {
    id: 'theme_2',
    title: '2. Thực hiện tốt vệ sinh + 20 điểm/tuần',
    description: 'Thực hiện tốt vệ sinh lớp học hằng ngày, cuối tuần, làm cỏ chăm sóc bồn hoa và lao động tình nguyện: +20 điểm/tuần.',
    conditionSummary: 'Thực hiện tốt vệ sinh + 20 điểm/tuần',
    bonusPoints: 20,
    evaluationMode: 'auto',
    ruleCode: 'good_cleaning',
  },
  {
    id: 'theme_3',
    title: '3. Thực hiện tốt đồng phục, giờ giấc + 20 điểm/ tuần',
    description: 'Thực hiện tốt đồng phục, phù hiệu, giày dép và giờ giấc đến trường (không đi trễ): +20 điểm/tuần.',
    conditionSummary: 'Thực hiện tốt đồng phục, giờ giấc + 20 điểm/ tuần',
    bonusPoints: 20,
    evaluationMode: 'auto',
    ruleCode: 'uniform_and_punctuality',
  },
  {
    id: 'theme_4',
    title: '4. 100% tiết A + 20 điểm/ tuần; 1 tiết B + 15 điểm/ tuần; 2 tiết B + 10 điểm/ tuần',
    description: '100% tiết A: +20 điểm/tuần; 1 tiết B: +15 điểm/tuần; 2 tiết B: +10 điểm/tuần (từ 3 tiết B hoặc có tiết C/D: 0 điểm).',
    conditionSummary: '100% tiết A + 20 điểm/ tuần; 1 tiết B + 15 điểm/ tuần; 2 tiết B + 10 điểm/ tuần',
    bonusPoints: 20,
    evaluationMode: 'auto',
    ruleCode: 'lesson_book_tiered',
  },
];

const week15Dates = buildCompetitionWeekDays('2026-12-11', '2026-12-17');

export const DEFAULT_WEEK_15: CompetitionWeek = {
  id: 'week_15',
  weekNumber: 15,
  name: 'TUẦN 15',
  schoolYearId: DEFAULT_SCHOOL_YEAR_ID,
  startDate: '2026-12-11',
  endDate: week15Dates.endDate,
  activeDays: week15Dates.activeDays,
  holidays: [],
  startScore: 200,
  themeId: 'theme_1',
  themeName: '1. Vắng không quá 3p + 20 điểm/tuần',
  status: 'in_progress',
  published: false,
  isHistorical: false,
  laborPenaltyEnabled: true,
  laborPenaltyThreshold: 150,
  requireLastPlaceLaborIfNoneBelow: false,
  cleaningPointsEnsured: 10,
  cleaningPointsNotEnsured: -10,
  flowerbedPointsEnsured: 10,
  flowerbedPointsNotEnsured: -10,
  tieWinnerOverrides: {},
  lastPlaceOverrides: {},
  notes: 'Tuần thi đua theo quy ước T6 tuần trước đến T5 tuần sau (không tính Chủ nhật).',
};
