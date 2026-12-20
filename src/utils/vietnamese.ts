/**
 * Vietnamese text normalization, Asia/Ho_Chi_Minh date formatting (dd/mm/yyyy),
 * and THPT Vinh Thanh custom competition week calculation (Fri -> Thu, 6 days, no Sunday).
 */

export function removeVietnameseTones(str: string): string {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function matchesVietnameseSearch(target: string, query: string): boolean {
  const q = removeVietnameseTones(query);
  if (!q) return true;
  const normTarget = removeVietnameseTones(target);
  if (normTarget.includes(q)) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
  return tokens.every((t) => normTarget.includes(t));
}

export function makeSafeId(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
}

export function emailToKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

export function getTodayISO_VN(): string {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now); // YYYY-MM-DD
}

export function getNowISO(): string {
  return new Date().toISOString();
}

export function formatDateDDMMYYYY(isoDate?: string | null): string {
  if (!isoDate) return '';
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(d);
  const dd = parts.find((p) => p.type === 'day')?.value ?? '01';
  const mm = parts.find((p) => p.type === 'month')?.value ?? '01';
  const yyyy = parts.find((p) => p.type === 'year')?.value ?? '2026';
  return `${dd}/${mm}/${yyyy}`;
}

export function formatDateTimeVN(isoString?: string | null): string {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function parseDDMMYYYYToISO(ddmmyyyy: string): string | null {
  const cleaned = ddmmyyyy.trim();
  const m = cleaned.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (!m) return null;
  const day = m[1].padStart(2, '0');
  const month = m[2].padStart(2, '0');
  const year = m[3];
  return `${year}-${month}-${day}`;
}

export function addDaysISO(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function getDayOfWeekNumber(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCDay(); // 0=Sun, 1=Mon, ..., 5=Fri, 6=Sat
}

export function getShortDayLabelVN(isoDate: string): string {
  const dow = getDayOfWeekNumber(isoDate);
  const map: Record<number, string> = {
    0: 'CN',
    1: 'Thứ 2',
    2: 'Thứ 3',
    3: 'Thứ 4',
    4: 'Thứ 5',
    5: 'Thứ 6',
    6: 'Thứ 7',
  };
  return map[dow] ?? '';
}

export function getFullDayLabelVN(isoDate?: string | null): string {
  if (!isoDate) return '';
  const clean = isoDate.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return '';
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return '';
  const dow = dt.getUTCDay();
  const map: Record<number, string> = {
    0: 'Chủ Nhật',
    1: 'Thứ Hai',
    2: 'Thứ Ba',
    3: 'Thứ Tư',
    4: 'Thứ Năm',
    5: 'Thứ Sáu',
    6: 'Thứ Bảy',
  };
  return map[dow] ?? '';
}

/**
 * Generates the standard 6 active competition days (Friday -> Thursday, skipping Sunday)
 * starting from a given startDate (typically Friday) up to endDate (typically Thursday).
 */
export function buildCompetitionWeekDays(startDateISO: string, endDateISO?: string): {
  endDate: string;
  activeDays: string[];
} {
  const finalEnd = endDateISO || addDaysISO(startDateISO, 6);
  const activeDays: string[] = [];
  let cursor = startDateISO;
  let guard = 0;
  while (cursor <= finalEnd && guard < 14) {
    const dow = getDayOfWeekNumber(cursor);
    if (dow !== 0) {
      activeDays.push(cursor);
    }
    cursor = addDaysISO(cursor, 1);
    guard += 1;
  }
  return { endDate: finalEnd, activeDays };
}

/**
 * Finds which competition week an ISO date belongs to.
 */
export function findWeekForDate<T extends { id: string; startDate: string; endDate: string; activeDays?: string[] }>(
  isoDate: string,
  weeks: T[]
): T | undefined {
  const exactActive = weeks.find((w) => w.activeDays?.includes(isoDate));
  if (exactActive) return exactActive;
  return weeks.find((w) => isoDate >= w.startDate && isoDate <= w.endDate);
}

/**
 * Excel RANK.EQ equivalent: descending order, tied values share the same rank.
 */
export function assignExcelRanks<T extends { totalScore: number }>(
  items: T[]
): Array<T & { rank: number }> {
  const sorted = [...items].sort((a, b) => b.totalScore - a.totalScore);
  let currentRank = 1;
  return sorted.map((item, idx) => {
    if (idx > 0 && item.totalScore < sorted[idx - 1].totalScore) {
      currentRank = idx + 1;
    }
    return { ...item, rank: currentRank };
  });
}

export function normalizeStudentNameKey(name?: string | null): string {
  if (!name) return '';
  return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Formats a student dateOfBirth into DD/MM/YYYY without JS Date MM/DD swap issues.
 */
export function formatStudentDob(dob?: string | null): string {
  if (!dob) return '';
  const trimmed = String(dob).trim();
  if (!trimmed) return '';
  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[3].padStart(2, '0')}/${isoMatch[2].padStart(2, '0')}/${isoMatch[1]}`;
  }
  const dmyMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    return `${dmyMatch[1].padStart(2, '0')}/${dmyMatch[2].padStart(2, '0')}/${dmyMatch[3]}`;
  }
  return formatDateDDMMYYYY(trimmed);
}

/**
 * Returns normalized fullName keys that appear more than once among distinct students.
 */
export function buildDuplicateStudentNameKeys(
  students: Iterable<{ id: string; fullName: string; deleted?: boolean }>
): Set<string> {
  const seenIdsByName = new Map<string, Set<string>>();
  for (const s of students) {
    if (s.deleted) continue;
    const key = normalizeStudentNameKey(s.fullName);
    if (!key) continue;
    const ids = seenIdsByName.get(key) || new Set<string>();
    ids.add(s.id);
    seenIdsByName.set(key, ids);
  }
  const dups = new Set<string>();
  for (const [key, ids] of seenIdsByName.entries()) {
    if (ids.size > 1) dups.add(key);
  }
  return dups;
}

/**
 * Formats a student's display name, appending "(DD/MM/YYYY)" if the name is duplicated in the class.
 */
export function formatStudentNameWithDobIfDuplicate(
  student: { fullName: string; dateOfBirth?: string } | undefined,
  fallbackName: string,
  duplicateNameKeys: Set<string>
): string {
  const baseName = (student?.fullName || fallbackName || '').trim();
  if (!baseName) return '';
  if (!student?.dateOfBirth) return baseName;
  const key = normalizeStudentNameKey(baseName);
  if (!duplicateNameKeys.has(key)) return baseName;
  const dob = formatStudentDob(student.dateOfBirth);
  return dob ? `${baseName} (${dob})` : baseName;
}

