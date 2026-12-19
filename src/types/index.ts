export type GradeLevel = '10' | '11' | '12';
export type UserRole = 'public' | 'gvcn' | 'admin';
export type SessionTime = 'morning' | 'afternoon';
export type StudentStatus = 'active' | 'transferred' | 'dropped';
export type WeekStatus = 'not_started' | 'in_progress' | 'finalized';
export type CleaningCategory =
  | 'classroom'
  | 'weekend_cleaning'
  | 'flowerbed'
  | 'volunteer_labor'
  | 'hallway'
  | 'assigned_area'
  | 'campus_landscape';
export type CleaningStatus = 'ensured' | 'not_ensured' | 'not_checked';
export type OrganizerType = 'school' | 'youth_union' | 'commune_union' | 'coordinated';

export interface PublicAnnouncement {
  id: string;
  title: string;
  content: string;
  date: string;
  pinned?: boolean;
}

export interface SettingPublic {
  id: string;
  schoolName: string;
  managingUnit: string;
  systemTitle: string;
  currentSchoolYearId: string;
  currentSchoolYearLabel?: string;
  activeWeekId?: string;
  logoDataUrl?: string;
  defaultStartScore: number;
  warningThreshold: number;
  announcements?: PublicAnnouncement[];
  updatedAt?: string;
}

export interface SchoolYear {
  id: string;
  name: string;
  startDate?: string;
  endDate?: string;
  isActive: boolean;
  createdAt?: string;
}

export interface SchoolClass {
  id: string;
  name: string;
  grade: GradeLevel;
  studentCount: number;
  homeroomTeacherName?: string;
  homeroomTeacherId?: string;
  active: boolean;
  schoolYearId: string;
  order?: number;
  updatedAt?: string;
}

export interface Student {
  id: string;
  studentCode: string;
  fullName: string;
  normalizedName: string;
  dateOfBirth?: string;
  classId: string;
  className: string;
  grade: GradeLevel;
  status: StudentStatus;
  schoolYearId: string;
  deleted?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface Teacher {
  id: string;
  fullName: string;
  email?: string;
  assignedClassIds: string[];
  active: boolean;
  schoolYearId: string;
  updatedAt?: string;
}

export interface UserAccount {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'gvcn';
  assignedClassIds: string[];
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface StaffInvite {
  id: string;
  email: string;
  displayName: string;
  role: 'admin' | 'gvcn';
  assignedClassIds: string[];
  active: boolean;
  updatedAt?: string;
}

export interface CompetitionWeek {
  id: string;
  weekNumber: number;
  name: string;
  schoolYearId: string;
  startDate: string; // YYYY-MM-DD (Friday)
  endDate: string;   // YYYY-MM-DD (Thursday)
  activeDays: string[]; // Array of YYYY-MM-DD (up to 6 days)
  holidays?: string[];
  startScore: number;
  themeId?: string;
  themeName?: string;
  status: WeekStatus;
  published: boolean;
  isHistorical?: boolean;
  laborPenaltyEnabled?: boolean;
  laborPenaltyThreshold?: number;
  requireLastPlaceLaborIfNoneBelow?: boolean;
  cleaningPointsEnsured?: number;
  cleaningPointsNotEnsured?: number;
  flowerbedPointsEnsured?: number;
  flowerbedPointsNotEnsured?: number;
  tieWinnerOverrides?: Record<string, string>; // grade -> classId
  lastPlaceOverrides?: Record<string, string>; // grade -> classId
  notes?: string;
  updatedAt?: string;
}

export interface ViolationType {
  id: string;
  code: string;
  name: string;
  defaultPoints: number;
  pointsOptions?: number[];
  isAbsenceExcused?: boolean;
  isAbsenceUnexcused?: boolean;
  isLate?: boolean;
  active: boolean;
  order?: number;
}

export interface ViolationRecord {
  id: string;
  date: string; // YYYY-MM-DD
  weekId: string;
  session: SessionTime;
  isOffSession?: boolean;
  grade: GradeLevel;
  classId: string;
  className: string;
  studentId?: string;
  studentCode?: string;
  studentName: string;
  violationTypeId?: string;
  violationTypeName: string;
  count: number;
  pointsPerUnit: number;
  totalPoints: number;
  notes?: string;
  recordedByUid: string;
  recordedByName?: string;
  source?: 'manual' | 'excel_import';
  needsConfirmation?: boolean;
  rawText?: string;
  includedInDayTotal?: boolean;
  deleted?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface LessonRecord {
  id: string;
  date: string; // YYYY-MM-DD
  weekId: string;
  classId: string;
  className: string;
  grade: GradeLevel;
  countA: number;
  countB: number;
  countC: number;
  countD: number;
  totalPenalty: number;
  notes?: string;
  recordedByUid: string;
  deleted?: boolean;
  updatedAt?: string;
}

export interface CleaningRecord {
  id: string;
  date: string;
  weekId: string;
  classId: string;
  className: string;
  grade: GradeLevel;
  category: CleaningCategory;
  status: CleaningStatus;
  points: number;
  notes?: string;
  evidenceNote?: string;
  inspectorName?: string;
  recordedByUid: string;
  deleted?: boolean;
  updatedAt?: string;
}

export interface Activity {
  id: string;
  name: string;
  organizer: OrganizerType;
  organizerLabel?: string;
  startDate: string;
  deadline: string;
  weekId: string;
  minParticipationRate: number;
  rewardPoints: number;
  notes?: string;
  deleted?: boolean;
  updatedAt?: string;
}

export interface ActivityParticipation {
  id: string;
  activityId: string;
  weekId: string;
  classId: string;
  className: string;
  grade: GradeLevel;
  participated: boolean;
  studentCount: number;
  classSize?: number;
  participationRate: number;
  result?: string;
  achievement?: string;
  points: number;
  notes?: string;
  deleted?: boolean;
  updatedAt?: string;
}

export interface WeeklyTheme {
  id: string;
  title: string;
  description: string;
  conditionSummary?: string;
  bonusPoints: number;
  weekId?: string;
  evaluationMode: 'auto' | 'manual';
  ruleCode?: string;
  maxExcusedAbsences?: number;
  deleted?: boolean;
  updatedAt?: string;
}

export interface BonusRecord {
  id: string;
  weekId: string;
  classId: string;
  className: string;
  grade: GradeLevel;
  category: 'volunteer' | 'theme' | 'other' | 'daily_adjustment';
  date?: string;
  points: number;
  reason: string;
  recordedByUid: string;
  deleted?: boolean;
  updatedAt?: string;
}

export interface WeeklyResult {
  id: string;
  weekId: string;
  weekNumber: number;
  classId: string;
  className: string;
  grade: GradeLevel;
  studentCount?: number;
  startScore: number;
  dayScores?: Record<string, number>; // YYYY-MM-DD or day key -> points
  dailyViolationTotal?: number;
  lessonPenalty?: number;
  weekendCleaningScore?: number;
  flowerbedScore?: number;
  volunteerScore?: number;
  movementScore?: number;
  themeScore?: number;
  otherScore?: number;
  totalScore: number;
  rank: number;
  isTopOfGrade?: boolean;
  needsLaborPenalty?: boolean;
  published: boolean;
  isHistoricalSnapshot?: boolean;
  updatedAt?: string;
}

export interface HistoricalSheetSnapshot {
  id: string; // weekId (e.g. week_1 .. week_14)
  weekId: string;
  weekNumber: number;
  sheetName: string;
  schoolYearId: string;
  rowCount: number;
  colCount: number;
  snapshotJson: string; // Compact serialized ExcelJS sheet snapshot
  recordedByUid: string;
  updatedAt?: string;
}

export interface ImportLog {
  id: string;
  fileName: string;
  importType: 'students' | 'historical_scores';
  sheetNames?: string[];
  schoolYearId?: string;
  weekNumbers?: number[];
  importedCount: number;
  skippedDuplicates?: number;
  pendingConfirmationCount?: number;
  errorCount?: number;
  batchId?: string;
  manifestJson?: string;
  notes?: string;
  rolledBack?: boolean;
  rolledBackAt?: string;
  importedByUid: string;
  importedByName?: string;
  createdAt?: string;
}

export interface AuditLog {
  id: string;
  action: 'create' | 'update' | 'delete' | 'restore' | 'finalize' | 'publish' | 'import' | 'backup';
  collectionName: string;
  documentId: string;
  summary: string;
  beforeData?: Record<string, unknown>;
  afterData?: Record<string, unknown>;
  actorUid: string;
  actorEmail?: string;
  actorName?: string;
  createdAt?: string;
}

export interface TeacherFeedback {
  id: string;
  classId: string;
  className: string;
  weekId?: string;
  message: string;
  status: 'pending' | 'resolved' | 'rejected';
  adminReply?: string;
  senderUid: string;
  senderEmail?: string;
  senderName?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type NavSection =
  | 'dashboard'
  | 'violations'
  | 'cleaning'
  | 'activities'
  | 'weekly_summary'
  | 'student_lookup'
  | 'reports'
  | 'excel'
  | 'students'
  | 'classes'
  | 'settings';
