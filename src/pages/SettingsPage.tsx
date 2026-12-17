import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Database,
  Download,
  Edit2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  History,
  ImagePlus,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  ShieldCheck,
  Sliders,
  Trash2,
  Unlock,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AccessGate } from '../components/AccessGate';
import { DateInputWithDay } from '../components/DateInputWithDay';
import { HistoricalImportPanel } from '../components/HistoricalImportPanel';
import { BOOTSTRAP_ADMIN_EMAIL } from '../constants/schoolData';
import { useApp } from '../contexts/AppContext';
import {
  deleteStaffInviteAndCleanup,
  deleteUserAccountAndAdminMarker,
  exportFullDatabaseBackup,
  hardDeleteDocument,
  hardDeleteDocumentsBatch,
  provisionUserAccountWithCredentials,
  restoreDatabaseFromBackup,
  restoreDocument,
  saveStaffInviteWithUserSync,
  syncDefaultWeeklyThemes,
  updateUserAccountAndAdminMarker,
  upsertDocument,
} from '../services/firestoreService';
import {
  CompetitionWeek,
  PublicAnnouncement,
  StaffInvite,
  UserAccount,
  ViolationType,
  WeeklyTheme,
} from '../types';
import {
  buildCompetitionWeekDays,
  emailToKey,
  formatDateDDMMYYYY,
  formatDateTimeVN,
  getTodayISO_VN,
  makeSafeId,
} from '../utils/vietnamese';

type SettingsTab = 'weeks' | 'themes' | 'violations' | 'school' | 'accounts' | 'import_excel' | 'backup';

export function SettingsPage() {
  const {
    effectiveRole,
    isOwnerAdmin,
    firebaseUser,
    settings,
    classes,
    weeks,
    weeklyThemes,
    violationTypes,
    staffInvites,
    users,
    students,
    violations,
    auditLogs,
    ensureHistoricalLoaded,
    refreshStudents,
    showToast,
  } = useApp();

  const [tab, setTab] = useState<SettingsTab>('weeks');

  useEffect(() => {
    if (tab === 'import_excel' || tab === 'backup') {
      void ensureHistoricalLoaded();
    }
  }, [tab, ensureHistoricalLoaded]);

  // Week creation form
  const [wkNumber, setWkNumber] = useState((weeks[weeks.length - 1]?.weekNumber || 15) + 1);
  const [wkStartDate, setWkStartDate] = useState('2026-12-18');
  const [wkStartScore, setWkStartScore] = useState(200);
  const [wkThemeId, setWkThemeId] = useState(weeklyThemes[0]?.id || '');
  const [wkHolidayInput, setWkHolidayInput] = useState('');
  const [wkThreshold, setWkThreshold] = useState(150);
  const [wkRequireLastIfNone, setWkRequireLastIfNone] = useState(false);

  // Week edit form
  const [editingWeekId, setEditingWeekId] = useState<string | null>(null);
  const [editWkNumber, setEditWkNumber] = useState(15);
  const [editWkName, setEditWkName] = useState('');
  const [editWkStartDate, setEditWkStartDate] = useState('');
  const [editWkEndDate, setEditWkEndDate] = useState('');
  const [editWkStartScore, setEditWkStartScore] = useState(200);
  const [editWkThreshold, setEditWkThreshold] = useState(150);
  const [editWkThemeId, setEditWkThemeId] = useState('');
  const [editWkRequireLastIfNone, setEditWkRequireLastIfNone] = useState(false);
  const [editWkCleaningEnsured, setEditWkCleaningEnsured] = useState(10);
  const [editWkCleaningNotEnsured, setEditWkCleaningNotEnsured] = useState(-10);
  const [editWkFlowerEnsured, setEditWkFlowerEnsured] = useState(10);
  const [editWkFlowerNotEnsured, setEditWkFlowerNotEnsured] = useState(-10);

  // Theme creation / edit form
  const [editingThemeId, setEditingThemeId] = useState<string | null>(null);
  const [thTitle, setThTitle] = useState('');
  const [thDesc, setThDesc] = useState('');
  const [thBonus, setThBonus] = useState(20);
  const [thMode, setThMode] = useState<'auto' | 'manual'>('manual');
  const [thRuleCode, setThRuleCode] = useState('');
  const [syncingThemes, setSyncingThemes] = useState(false);

  // Violation type form, inline edit & selection
  const [vtCode, setVtCode] = useState('');
  const [vtName, setVtName] = useState('');
  const [vtPoints, setVtPoints] = useState(-2);
  const [editingVtId, setEditingVtId] = useState<string | null>(null);
  const [editVtCode, setEditVtCode] = useState('');
  const [editVtName, setEditVtName] = useState('');
  const [editVtPoints, setEditVtPoints] = useState(-2);
  const [vtDraftPoints, setVtDraftPoints] = useState<Record<string, number>>({});
  const [selectedVtIds, setSelectedVtIds] = useState<string[]>([]);
  const [vtDeleteConfirm, setVtDeleteConfirm] = useState<{ ids: string[]; label: string } | null>(null);
  const [deletingVts, setDeletingVts] = useState(false);

  // School settings & announcements
  const [schName, setSchName] = useState(settings.schoolName);
  const [schUnit, setSchUnit] = useState(settings.managingUnit);
  const [schYearLabel, setSchYearLabel] = useState(settings.currentSchoolYearLabel || '2026 - 2027');
  const [editingAnnId, setEditingAnnId] = useState<string | null>(null);
  const [annTitle, setAnnTitle] = useState('');
  const [annContent, setAnnContent] = useState('');

  // Staff Invite / Account form
  const [accountCreateMode, setAccountCreateMode] = useState<'google_invite' | 'email_password'>('google_invite');
  const [editingInviteId, setEditingInviteId] = useState<string | null>(null);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [invEmail, setInvEmail] = useState('');
  const [invName, setInvName] = useState('');
  const [invPassword, setInvPassword] = useState('');
  const [showInvPassword, setShowInvPassword] = useState(false);
  const [invRole, setInvRole] = useState<'gvcn' | 'admin'>('admin');
  const [invClassIds, setInvClassIds] = useState<string[]>([]);
  const [savingAccount, setSavingAccount] = useState(false);
  const [accountFeedback, setAccountFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  // Generic item deletion confirmation (weeks, themes, announcements, staff invites, active users)
  const [itemDeleteConfirm, setItemDeleteConfirm] = useState<{
    type: 'week' | 'theme' | 'announcement' | 'invite' | 'user';
    id: string;
    label: string;
  } | null>(null);
  const [deletingItem, setDeletingItem] = useState(false);

  useEffect(() => {
    setSchName(settings.schoolName);
    setSchUnit(settings.managingUnit);
    setSchYearLabel(settings.currentSchoolYearLabel || '2026 - 2027');
  }, [settings.schoolName, settings.managingUnit, settings.currentSchoolYearLabel]);

  const deletedStudents = useMemo(() => students.filter((s) => s.deleted), [students]);
  const deletedViolations = useMemo(() => violations.filter((v) => v.deleted), [violations]);

  if (effectiveRole !== 'admin') {
    return (
      <AccessGate
        title="Cài đặt hệ thống chỉ dành cho Quản trị viên"
        description="Vui lòng đăng nhập bằng tài khoản Quản trị viên Đoàn trường để cấu hình tuần thi đua, chủ điểm, danh mục lỗi và phân quyền."
      />
    );
  }

  const handleCreateWeek = async (e: React.FormEvent) => {
    e.preventDefault();
    const { endDate, activeDays } = buildCompetitionWeekDays(wkStartDate);
    const holidays = wkHolidayInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const filteredDays = activeDays.filter((d) => !holidays.includes(d));
    const theme = weeklyThemes.find((t) => t.id === wkThemeId);

    const weekObj: CompetitionWeek = {
      id: makeSafeId(`week_${wkNumber}`),
      weekNumber: Number(wkNumber),
      name: `TUẦN ${String(wkNumber).padStart(2, '0')}`,
      schoolYearId: settings.currentSchoolYearId,
      startDate: wkStartDate,
      endDate,
      activeDays: filteredDays,
      holidays,
      startScore: Number(wkStartScore) || 200,
      themeId: theme?.id || '',
      themeName: theme?.title || '',
      status: 'in_progress',
      published: false,
      laborPenaltyEnabled: true,
      laborPenaltyThreshold: Number(wkThreshold) || 150,
      requireLastPlaceLaborIfNoneBelow: wkRequireLastIfNone,
      cleaningPointsEnsured: 10,
      cleaningPointsNotEnsured: -10,
      flowerbedPointsEnsured: 10,
      flowerbedPointsNotEnsured: -10,
    };

    try {
      await upsertDocument('weeks', weekObj, `Tạo ${weekObj.name}`, true);
      await upsertDocument(
        'settings',
        { ...settings, activeWeekId: weekObj.id },
        `Đặt ${weekObj.name} làm tuần hiện tại`,
        false
      );
      showToast(`Đã tạo ${weekObj.name} (${formatDateDDMMYYYY(weekObj.startDate)} – ${formatDateDDMMYYYY(weekObj.endDate)}).`);
      setWkNumber((n) => n + 1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi tạo tuần thi đua.', 'error');
    }
  };

  const handleToggleWeekHoliday = async (wk: CompetitionWeek, dayISO: string) => {
    const isCurrentlyActive = wk.activeDays.includes(dayISO);
    const nextActive = isCurrentlyActive
      ? wk.activeDays.filter((d) => d !== dayISO)
      : [...wk.activeDays, dayISO].sort();
    const nextHolidays = isCurrentlyActive
      ? [...(wk.holidays || []), dayISO]
      : (wk.holidays || []).filter((d) => d !== dayISO);
    await upsertDocument(
      'weeks',
      { ...wk, activeDays: nextActive, holidays: nextHolidays },
      `Cập nhật ngày nghỉ lễ ${formatDateDDMMYYYY(dayISO)} của ${wk.name}`,
      false
    );
    showToast(`Đã cập nhật lịch ngày ${formatDateDDMMYYYY(dayISO)} trong ${wk.name}.`);
  };

  const handleStartEditWeek = (wk: CompetitionWeek) => {
    if (wk.status === 'finalized') {
      showToast(`${wk.name} đã khóa, vui lòng mở khóa trước khi chỉnh sửa.`, 'error');
      return;
    }
    setEditingWeekId(wk.id);
    setEditWkNumber(wk.weekNumber);
    setEditWkName(wk.name);
    setEditWkStartDate(wk.startDate);
    setEditWkEndDate(wk.endDate);
    setEditWkStartScore(wk.startScore);
    setEditWkThreshold(wk.laborPenaltyThreshold ?? 150);
    setEditWkThemeId(wk.themeId || '');
    setEditWkRequireLastIfNone(Boolean(wk.requireLastPlaceLaborIfNoneBelow));
    setEditWkCleaningEnsured(wk.cleaningPointsEnsured ?? 10);
    setEditWkCleaningNotEnsured(wk.cleaningPointsNotEnsured ?? -10);
    setEditWkFlowerEnsured(wk.flowerbedPointsEnsured ?? 10);
    setEditWkFlowerNotEnsured(wk.flowerbedPointsNotEnsured ?? -10);
  };

  const handleSaveEditWeek = async (wk: CompetitionWeek) => {
    if (wk.status === 'finalized') {
      showToast(`${wk.name} đã khóa, vui lòng mở khóa trước khi lưu.`, 'error');
      return;
    }
    if (!editWkName.trim() || !editWkStartDate || !editWkEndDate) {
      showToast('Vui lòng nhập đầy đủ tên tuần và thời gian.', 'error');
      return;
    }
    const rebuilt = buildCompetitionWeekDays(editWkStartDate, editWkEndDate);
    const holidays = wk.holidays || [];
    const nextActiveDays = rebuilt.activeDays.filter((d) => !holidays.includes(d));
    const theme = weeklyThemes.find((t) => t.id === editWkThemeId);

    const updatedWeek: CompetitionWeek = {
      ...wk,
      weekNumber: Math.max(1, Math.min(60, Number(editWkNumber) || wk.weekNumber)),
      name: editWkName.trim().slice(0, 100),
      startDate: editWkStartDate,
      endDate: rebuilt.endDate,
      activeDays: nextActiveDays,
      startScore: Number(editWkStartScore) || 200,
      laborPenaltyThreshold: Number(editWkThreshold) || 150,
      requireLastPlaceLaborIfNoneBelow: editWkRequireLastIfNone,
      themeId: theme?.id || '',
      themeName: (theme?.title || '').slice(0, 200),
      cleaningPointsEnsured: Number(editWkCleaningEnsured),
      cleaningPointsNotEnsured: Number(editWkCleaningNotEnsured),
      flowerbedPointsEnsured: Number(editWkFlowerEnsured),
      flowerbedPointsNotEnsured: Number(editWkFlowerNotEnsured),
    };

    try {
      await upsertDocument('weeks', updatedWeek, `Cập nhật ${updatedWeek.name}`, false);
      setEditingWeekId(null);
      showToast(`Đã lưu thay đổi cho ${updatedWeek.name}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khi lưu thay đổi tuần thi đua.', 'error');
    }
  };

  const handleUpdateWeekTheme = async (wk: CompetitionWeek, nextThemeId: string) => {
    if (wk.status === 'finalized') {
      showToast(`${wk.name} đã khóa, vui lòng mở khóa trước khi đổi chủ điểm.`, 'error');
      return;
    }
    const theme = weeklyThemes.find((t) => t.id === nextThemeId);
    await upsertDocument(
      'weeks',
      {
        ...wk,
        themeId: theme?.id || '',
        themeName: (theme?.title || '').slice(0, 200),
      },
      `Cập nhật chủ điểm ${wk.name}: ${theme?.title || 'Không chọn'}`,
      false
    );
    showToast(`Đã cập nhật chủ điểm cho ${wk.name}.`);
  };

  const handleSaveTheme = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thTitle.trim() || !thDesc.trim()) return;
    const isNew = !editingThemeId;
    const existing = editingThemeId ? weeklyThemes.find((t) => t.id === editingThemeId) : undefined;
    const cleanTitle = thTitle.trim().slice(0, 160);
    const cleanDesc = thDesc.trim().slice(0, 500);
    const theme: WeeklyTheme = {
      id: editingThemeId || makeSafeId(`theme_${Date.now()}`),
      title: cleanTitle,
      description: cleanDesc,
      conditionSummary: cleanDesc.slice(0, 300),
      bonusPoints: Number(thBonus) || 20,
      evaluationMode: thMode,
      ruleCode: thMode === 'auto' ? (thRuleCode || 'max_excused_3') : '',
      ...(existing?.maxExcusedAbsences !== undefined ? { maxExcusedAbsences: existing.maxExcusedAbsences } : {}),
      deleted: false,
    };
    await upsertDocument(
      'weekly_themes',
      theme,
      `${isNew ? 'Thêm' : 'Cập nhật'} chủ điểm: ${theme.title}`,
      isNew
    );
    showToast(isNew ? `Đã thêm chủ điểm "${theme.title}".` : `Đã cập nhật chủ điểm "${theme.title}".`);
    setEditingThemeId(null);
    setThTitle('');
    setThDesc('');
    setThBonus(20);
    setThMode('manual');
    setThRuleCode('');
  };

  const handleEditTheme = (t: WeeklyTheme) => {
    setEditingThemeId(t.id);
    setThTitle(t.title);
    setThDesc(t.description);
    setThBonus(t.bonusPoints);
    setThMode(t.evaluationMode);
    setThRuleCode(t.ruleCode || 'max_excused_3');
  };

  const handleDeleteTheme = async (t: WeeklyTheme) => {
    await upsertDocument(
      'weekly_themes',
      { ...t, deleted: true },
      `Xóa chủ điểm: ${t.title}`,
      false
    );
    if (editingThemeId === t.id) {
      setEditingThemeId(null);
      setThTitle('');
      setThDesc('');
    }
    showToast(`Đã xóa chủ điểm "${t.title}".`);
  };

  const handleSyncDefaultThemes = async () => {
    setSyncingThemes(true);
    try {
      await syncDefaultWeeklyThemes(weeks);
      showToast('Đã đồng bộ 4 chủ điểm tuần chuẩn theo quy định mới.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi đồng bộ chủ điểm.', 'error');
    } finally {
      setSyncingThemes(false);
    }
  };

  const handleCreateViolationType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vtCode.trim() || !vtName.trim()) return;
    const vt: ViolationType = {
      id: makeSafeId(`vt_${vtCode}_${Date.now()}`),
      code: vtCode.trim().toUpperCase().slice(0, 40),
      name: vtName.trim().slice(0, 140),
      defaultPoints: Number(vtPoints),
      active: true,
      order: violationTypes.length + 1,
    };
    await upsertDocument('violation_types', vt, `Thêm loại vi phạm: ${vt.name}`, true);
    showToast(`Đã thêm loại vi phạm "${vt.name}".`);
    setVtCode('');
    setVtName('');
  };

  const handleStartEditVt = (vt: ViolationType) => {
    setEditingVtId(vt.id);
    setEditVtCode(vt.code);
    setEditVtName(vt.name);
    setEditVtPoints(vt.defaultPoints);
  };

  const handleSaveEditVt = async (vt: ViolationType) => {
    if (!editVtCode.trim() || !editVtName.trim()) {
      showToast('Vui lòng nhập mã lỗi và tên nội dung vi phạm.', 'error');
      return;
    }
    const updatedVt: ViolationType = {
      ...vt,
      code: editVtCode.trim().toUpperCase().slice(0, 40),
      name: editVtName.trim().slice(0, 140),
      defaultPoints: Number(editVtPoints),
    };
    await upsertDocument(
      'violation_types',
      updatedVt,
      `Cập nhật danh mục vi phạm: ${updatedVt.code} — ${updatedVt.name}`,
      false
    );
    setEditingVtId(null);
    setVtDraftPoints((prev) => {
      const next = { ...prev };
      delete next[vt.id];
      return next;
    });
    showToast(`Đã lưu thay đổi danh mục "${updatedVt.name}".`);
  };

  const handleUpdateVTypePoints = async (vt: ViolationType, newPts: number) => {
    await upsertDocument(
      'violation_types',
      { ...vt, defaultPoints: newPts },
      `Cập nhật điểm ${vt.name} thành ${newPts}`,
      false
    );
    setVtDraftPoints((prev) => {
      const next = { ...prev };
      delete next[vt.id];
      return next;
    });
    showToast(`Đã lưu thay đổi mức điểm "${vt.name}": ${newPts}đ.`);
  };

  const allVtsSelected =
    violationTypes.length > 0 && violationTypes.every((vt) => selectedVtIds.includes(vt.id));

  const toggleSelectAllVts = () => {
    if (allVtsSelected) {
      setSelectedVtIds([]);
    } else {
      setSelectedVtIds(violationTypes.map((vt) => vt.id));
    }
  };

  const toggleSelectVt = (id: string) => {
    setSelectedVtIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleConfirmDeleteVts = async () => {
    if (!vtDeleteConfirm || vtDeleteConfirm.ids.length === 0) return;
    setDeletingVts(true);
    try {
      await hardDeleteDocumentsBatch(
        'violation_types',
        vtDeleteConfirm.ids,
        vtDeleteConfirm.label
      );
      setSelectedVtIds((prev) => prev.filter((id) => !vtDeleteConfirm.ids.includes(id)));
      showToast(`Đã xóa ${vtDeleteConfirm.ids.length} danh mục vi phạm.`);
      setVtDeleteConfirm(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khi xóa danh mục vi phạm.', 'error');
    } finally {
      setDeletingVts(false);
    }
  };

  const handleUploadLogo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = async () => {
        const canvas = document.createElement('canvas');
        const maxDim = 220;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/png', 0.9);
        await upsertDocument(
          'settings',
          { ...settings, logoDataUrl: dataUrl },
          'Cập nhật logo chính thức của trường',
          false
        );
        showToast('Đã tải lên và lưu logo chính thức của trường!');
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSaveSchoolInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    await upsertDocument(
      'settings',
      {
        ...settings,
        schoolName: schName.trim().slice(0, 160),
        managingUnit: schUnit.trim().slice(0, 160),
        currentSchoolYearLabel: schYearLabel.trim().slice(0, 40),
      },
      'Cập nhật thông tin trường và năm học',
      false
    );
    showToast('Đã lưu thay đổi thông tin trường.');
  };

  const handleRemoveLogo = async () => {
    await upsertDocument(
      'settings',
      { ...settings, logoDataUrl: '' },
      'Xóa logo trường',
      false
    );
    showToast('Đã xóa logo hiện tại.');
  };

  const handleSaveAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annContent.trim()) return;
    const currentList = settings.announcements || [];
    if (editingAnnId) {
      const nextList = currentList.map((a) =>
        a.id === editingAnnId
          ? {
              ...a,
              title: annTitle.trim().slice(0, 160),
              content: annContent.trim().slice(0, 500),
            }
          : a
      );
      await upsertDocument(
        'settings',
        { ...settings, announcements: nextList },
        `Cập nhật thông báo: ${annTitle.trim()}`,
        false
      );
      showToast('Đã lưu thay đổi thông báo.');
      setEditingAnnId(null);
    } else {
      const newAnn: PublicAnnouncement = {
        id: makeSafeId(`ann_${Date.now()}`),
        title: annTitle.trim().slice(0, 160),
        content: annContent.trim().slice(0, 500),
        date: getTodayISO_VN(),
        pinned: true,
      };
      const nextList = [newAnn, ...currentList].slice(0, 20);
      await upsertDocument(
        'settings',
        { ...settings, announcements: nextList },
        `Đăng thông báo công khai: ${newAnn.title}`,
        false
      );
      showToast('Đã đăng thông báo công khai.');
    }
    setAnnTitle('');
    setAnnContent('');
  };

  const handleEditAnnouncement = (ann: PublicAnnouncement) => {
    setEditingAnnId(ann.id);
    setAnnTitle(ann.title);
    setAnnContent(ann.content);
  };

  const resetAccountForm = () => {
    setEditingInviteId(null);
    setEditingUserId(null);
    setInvEmail('');
    setInvName('');
    setInvPassword('');
    setShowInvPassword(false);
    setInvRole('admin');
    setInvClassIds([]);
  };

  const handleSaveStaffInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invEmail.trim() || !invName.trim()) return;
    setAccountFeedback(null);
    const cleanEmail = invEmail.trim().toLowerCase().slice(0, 160);
    const cleanName = invName.trim().slice(0, 120);

    if (cleanEmail === BOOTSTRAP_ADMIN_EMAIL && (editingUserId || editingInviteId)) {
      showToast('Tài khoản Admin gốc luôn giữ toàn quyền và không cần chỉnh sửa tại đây.', 'info');
      return;
    }

    setSavingAccount(true);
    try {
      // Editing an already-activated user account directly
      if (editingUserId) {
        const targetUser = users.find((u) => u.id === editingUserId || u.uid === editingUserId);
        if (!targetUser) {
          showToast('Không tìm thấy tài khoản cần cập nhật.', 'error');
          return;
        }
        await updateUserAccountAndAdminMarker({
          user: targetUser,
          updates: {
            displayName: cleanName,
            role: invRole,
            assignedClassIds: invRole === 'gvcn' ? invClassIds.slice(0, 35) : [],
            active: targetUser.active,
          },
          staffInvites,
          summary: `Cập nhật phân quyền tài khoản ${targetUser.email} -> ${invRole.toUpperCase()}`,
        });
        showToast(`Đã lưu thay đổi tài khoản ${targetUser.email} (${invRole === 'admin' ? 'Admin' : 'GVCN'}).`);
        resetAccountForm();
        return;
      }

      // Creating a brand-new Email + Password account via secondary Auth app
      if (!editingInviteId && accountCreateMode === 'email_password') {
        if (invPassword.length < 6) {
          setAccountFeedback({
            type: 'error',
            message: 'Mật khẩu phải có ít nhất 6 ký tự.',
          });
          return;
        }
        const created = await provisionUserAccountWithCredentials({
          email: cleanEmail,
          password: invPassword,
          displayName: cleanName,
          role: invRole,
          assignedClassIds: invRole === 'gvcn' ? invClassIds.slice(0, 35) : [],
        });
        const roleLabel = invRole === 'admin' ? 'Quản trị viên (Admin — Full chức năng)' : 'Giáo viên chủ nhiệm (GVCN)';
        const msg = created.verificationSent
          ? `Đã tạo tài khoản ${roleLabel} cho ${created.email}. Đã gửi email xác minh đến hộp thư ${created.email} — người dùng cần nhấn liên kết xác minh trong email trước khi đăng nhập lần đầu.`
          : `Đã tạo tài khoản ${roleLabel} cho ${created.email}. Người dùng có thể đăng nhập bằng Email/Mật khẩu (hoặc Google nếu dùng Gmail).`;
        setAccountFeedback({ type: 'success', message: msg });
        showToast(`Đã tạo tài khoản ${invRole.toUpperCase()} cho ${created.email}.`);
        resetAccountForm();
        return;
      }

      // Google invite create or edit (also syncs existing activated users automatically)
      const key = editingInviteId || emailToKey(cleanEmail);
      const existing = editingInviteId ? staffInvites.find((i) => i.id === editingInviteId) : undefined;
      const isNew = !editingInviteId;
      const invite: StaffInvite = {
        id: key,
        email: existing ? existing.email : cleanEmail,
        displayName: cleanName,
        role: invRole,
        assignedClassIds: invRole === 'gvcn' ? invClassIds.slice(0, 35) : [],
        active: existing ? existing.active : true,
      };
      const syncedCount = await saveStaffInviteWithUserSync({
        invite,
        isNew,
        existingUsers: users,
      });
      const successMsg =
        invRole === 'admin'
          ? `Đã cấp quyền Quản trị viên (Full chức năng) cho ${invite.email}. Người này chỉ cần nhấn "Đăng nhập" → "Đăng nhập bằng Google" bằng đúng email trên là có toàn quyền Admin.`
          : `Đã cấp quyền GVCN cho ${invite.email}.`;
      setAccountFeedback({
        type: 'success',
        message: syncedCount > 0 ? `${successMsg} (Đã đồng bộ ngay với tài khoản đang hoạt động.)` : successMsg,
      });
      showToast(
        isNew
          ? `Đã cấp quyền ${invRole.toUpperCase()} cho ${invite.email}.`
          : `Đã lưu thay đổi phân quyền cho ${invite.email}.`
      );
      resetAccountForm();
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Không thể lưu tài khoản.';
      let friendlyMsg = rawMsg;
      if (rawMsg.includes('operation-not-allowed')) {
        friendlyMsg =
          'Phương thức tạo tài khoản Email/Mật khẩu chưa được bật trong Firebase Console (Authentication → Sign-in method → Email/Password). Bạn hãy bật phương thức này trong Firebase Console, hoặc chuyển sang "Cách 1: Cấp quyền qua Google" để dùng ngay mà không cần mật khẩu.';
      } else if (rawMsg.includes('email-already-in-use')) {
        friendlyMsg =
          'Email này đã có tài khoản Firebase Authentication trước đó. Hãy chuyển sang "Cách 1: Cấp quyền qua Google" để cấp quyền Admin/GVCN cho email này ngay.';
      } else if (rawMsg.includes('invalid-email')) {
        friendlyMsg = 'Địa chỉ email không hợp lệ. Vui lòng kiểm tra lại.';
      } else if (rawMsg.includes('weak-password')) {
        friendlyMsg = 'Mật khẩu quá yếu. Vui lòng chọn mật khẩu từ 6 ký tự trở lên.';
      }
      setAccountFeedback({ type: 'error', message: friendlyMsg });
      showToast(friendlyMsg, 'error');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleEditStaffInvite = (inv: StaffInvite) => {
    setAccountFeedback(null);
    setEditingUserId(null);
    setEditingInviteId(inv.id);
    setAccountCreateMode('google_invite');
    setInvEmail(inv.email);
    setInvName(inv.displayName);
    setInvPassword('');
    setInvRole(inv.role);
    setInvClassIds(inv.assignedClassIds || []);
  };

  const handleEditUserAccount = (usr: UserAccount) => {
    setAccountFeedback(null);
    setEditingInviteId(null);
    setEditingUserId(usr.id);
    setAccountCreateMode('google_invite');
    setInvEmail(usr.email);
    setInvName(usr.displayName);
    setInvPassword('');
    setInvRole(usr.role);
    setInvClassIds(usr.assignedClassIds || []);
  };

  const handleToggleUserActive = async (usr: UserAccount) => {
    try {
      await updateUserAccountAndAdminMarker({
        user: usr,
        updates: {
          displayName: usr.displayName,
          role: usr.role,
          assignedClassIds: usr.assignedClassIds || [],
          active: !usr.active,
        },
        staffInvites,
        summary: `${!usr.active ? 'Kích hoạt' : 'Tạm khóa'} tài khoản ${usr.email}`,
      });
      showToast(`${!usr.active ? 'Đã kích hoạt lại' : 'Đã tạm khóa'} tài khoản ${usr.email}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi cập nhật trạng thái tài khoản.', 'error');
    }
  };

  const handleQuickSwitchUserRole = async (usr: UserAccount) => {
    const nextRole: 'admin' | 'gvcn' = usr.role === 'admin' ? 'gvcn' : 'admin';
    try {
      await updateUserAccountAndAdminMarker({
        user: usr,
        updates: {
          displayName: usr.displayName,
          role: nextRole,
          assignedClassIds: nextRole === 'gvcn' ? usr.assignedClassIds || [] : [],
          active: usr.active,
        },
        staffInvites,
        summary: `Đổi vai trò ${usr.email} từ ${usr.role.toUpperCase()} sang ${nextRole.toUpperCase()}`,
      });
      showToast(
        nextRole === 'admin'
          ? `Đã nâng quyền ${usr.email} lên Quản trị viên (Admin — Full chức năng).`
          : `Đã chuyển ${usr.email} về vai trò GVCN.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi thay đổi vai trò.', 'error');
    }
  };

  const handleToggleInviteActive = async (inv: StaffInvite) => {
    try {
      await saveStaffInviteWithUserSync({
        invite: { ...inv, active: !inv.active },
        isNew: false,
        existingUsers: users,
      });
      showToast(`${!inv.active ? 'Đã kích hoạt' : 'Đã tạm khóa'} quyền cho ${inv.email}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi cập nhật trạng thái quyền.', 'error');
    }
  };

  const handleConfirmDeleteItem = async () => {
    if (!itemDeleteConfirm) return;
    setDeletingItem(true);
    try {
      if (itemDeleteConfirm.type === 'week') {
        await hardDeleteDocument('weeks', itemDeleteConfirm.id, itemDeleteConfirm.label);
        if (settings.activeWeekId === itemDeleteConfirm.id) {
          const fallback = weeks.find((w) => w.id !== itemDeleteConfirm.id);
          await upsertDocument(
            'settings',
            { ...settings, activeWeekId: fallback?.id || '' },
            'Cập nhật tuần hiện hành sau khi xóa tuần',
            false
          );
        }
        if (editingWeekId === itemDeleteConfirm.id) setEditingWeekId(null);
        showToast(`Đã xóa ${itemDeleteConfirm.label}.`);
      } else if (itemDeleteConfirm.type === 'theme') {
        const target = weeklyThemes.find((t) => t.id === itemDeleteConfirm.id);
        if (target) {
          await handleDeleteTheme(target);
        }
      } else if (itemDeleteConfirm.type === 'announcement') {
        const nextList = (settings.announcements || []).filter((a) => a.id !== itemDeleteConfirm.id);
        await upsertDocument(
          'settings',
          { ...settings, announcements: nextList },
          `Xóa thông báo: ${itemDeleteConfirm.label}`,
          false
        );
        if (editingAnnId === itemDeleteConfirm.id) {
          setEditingAnnId(null);
          setAnnTitle('');
          setAnnContent('');
        }
        showToast('Đã xóa thông báo.');
      } else if (itemDeleteConfirm.type === 'invite') {
        const targetInvite = staffInvites.find((i) => i.id === itemDeleteConfirm.id);
        if (targetInvite) {
          await deleteStaffInviteAndCleanup({ invite: targetInvite, existingUsers: users });
        } else {
          await hardDeleteDocument('staff_invites', itemDeleteConfirm.id, itemDeleteConfirm.label);
        }
        if (editingInviteId === itemDeleteConfirm.id) {
          resetAccountForm();
        }
        showToast(`Đã xóa phân quyền ${itemDeleteConfirm.label}.`);
      } else if (itemDeleteConfirm.type === 'user') {
        const targetUser = users.find((u) => u.id === itemDeleteConfirm.id || u.uid === itemDeleteConfirm.id);
        if (targetUser) {
          await deleteUserAccountAndAdminMarker({ user: targetUser, staffInvites });
        }
        if (editingUserId === itemDeleteConfirm.id) {
          resetAccountForm();
        }
        showToast(`Đã xóa tài khoản phân quyền ${itemDeleteConfirm.label}.`);
      }
      setItemDeleteConfirm(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khi xóa mục đã chọn.', 'error');
    } finally {
      setDeletingItem(false);
    }
  };

  const handleExportBackup = async () => {
    const data = await exportFullDatabaseBackup();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Backup_THPT_VinhThanh_${getTodayISO_VN()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Đã tải xuống file sao lưu toàn bộ cơ sở dữ liệu.');
  };

  const handleRestoreBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown[]>;
      const restoredCount = await restoreDatabaseFromBackup(parsed);
      showToast(`Đã khôi phục ${restoredCount} bản ghi từ file sao lưu!`);
    } catch (err) {
      showToast(`Lỗi khôi phục: ${err instanceof Error ? err.message : 'File JSON không hợp lệ'}`, 'error');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'weeks', label: 'Tuần thi đua (T6–T5)', icon: Calendar },
            { id: 'themes', label: 'Chủ điểm tuần', icon: Sliders },
            { id: 'violations', label: 'Danh mục vi phạm', icon: Shield },
            { id: 'school', label: 'Trường, Logo & Thông báo', icon: ImagePlus },
            { id: 'accounts', label: 'Tài khoản & Phân quyền', icon: Users, ownerOnly: true },
            { id: 'import_excel', label: 'Nhập dữ liệu thi đua từ Excel', icon: FileSpreadsheet },
            { id: 'backup', label: 'Sao lưu, Khôi phục & Nhật ký', icon: Database },
          ] as ReadonlyArray<{
            id: SettingsTab;
            label: string;
            icon: React.ComponentType<{ className?: string }>;
            ownerOnly?: boolean;
          }>
        ).map((item) => {
          const Icon = item.icon;
          const lockedForCurrentAdmin = Boolean(item.ownerOnly && !isOwnerAdmin);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
                tab === item.id
                  ? 'bg-blue-700 text-white'
                  : lockedForCurrentAdmin
                  ? 'bg-slate-100 text-slate-400 hover:bg-slate-200'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
              {lockedForCurrentAdmin && <Lock className="w-3 h-3" />}
            </button>
          );
        })}
      </div>

      {/* 1. Weeks Management */}
      {tab === 'weeks' && (
        <div className="space-y-5">
          <form onSubmit={handleCreateWeek} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">
              Tạo tuần thi đua mới (Quy ước 6 ngày: Thứ 6 tuần trước đến Thứ 5 tuần sau, bỏ Chủ nhật)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Số tuần</label>
                <input
                  type="number"
                  min={1}
                  max={52}
                  value={wkNumber}
                  onChange={(e) => setWkNumber(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Ngày bắt đầu (Thứ 6)</label>
                <DateInputWithDay
                  value={wkStartDate}
                  onChange={(e) => setWkStartDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Điểm khởi đầu</label>
                <input
                  type="number"
                  value={wkStartScore}
                  onChange={(e) => setWkStartScore(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Mốc cảnh báo lao động phạt</label>
                <input
                  type="number"
                  value={wkThreshold}
                  onChange={(e) => setWkThreshold(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Chủ điểm tuần</label>
                <select
                  value={wkThemeId}
                  onChange={(e) => setWkThemeId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Không chọn</option>
                  {weeklyThemes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={wkRequireLastIfNone}
                  onChange={(e) => setWkRequireLastIfNone(e.target.checked)}
                />
                Bắt buộc lớp đứng cuối khối lao động nếu không có lớp nào dưới {wkThreshold} điểm
              </label>

              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold rounded-lg"
              >
                <Plus className="w-4 h-4" />
                Tạo tuần thi đua
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="divide-y divide-slate-100">
              {weeks.map((wk) => {
                const isEditing = editingWeekId === wk.id;
                return (
                  <div key={wk.id} className="p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-900">{wk.name}</span>{' '}
                        <span className="text-xs text-slate-500">
                          ({formatDateDDMMYYYY(wk.startDate)} – {formatDateDDMMYYYY(wk.endDate)}) · Khởi đầu: {wk.startScore}đ
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            upsertDocument('settings', { ...settings, activeWeekId: wk.id }, `Chọn ${wk.name} làm tuần hiện hành`, false)
                          }
                          className={`px-2.5 py-1 text-xs font-semibold rounded-md ${
                            settings.activeWeekId === wk.id
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {settings.activeWeekId === wk.id ? 'Đang chọn mặc định' : 'Đặt làm tuần hiện hành'}
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            upsertDocument(
                              'weeks',
                              { ...wk, status: wk.status === 'finalized' ? 'in_progress' : 'finalized' },
                              `${wk.status === 'finalized' ? 'Mở khóa' : 'Khóa'} ${wk.name}`,
                              false
                            )
                          }
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md ${
                            wk.status === 'finalized'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-blue-50 text-blue-800'
                          }`}
                        >
                          {wk.status === 'finalized' ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                          {wk.status === 'finalized' ? 'Mở khóa' : 'Khóa tuần'}
                        </button>

                        <button
                          type="button"
                          disabled={wk.status === 'finalized'}
                          onClick={() => (isEditing ? setEditingWeekId(null) : handleStartEditWeek(wk))}
                          title={wk.status === 'finalized' ? 'Mở khóa tuần để chỉnh sửa' : 'Chỉnh sửa tuần'}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-40 rounded-md"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          {isEditing ? 'Đóng sửa' : 'Sửa'}
                        </button>

                        <button
                          type="button"
                          disabled={wk.status === 'finalized'}
                          onClick={() =>
                            setItemDeleteConfirm({
                              type: 'week',
                              id: wk.id,
                              label: wk.name,
                            })
                          }
                          title={wk.status === 'finalized' ? 'Mở khóa tuần để xóa' : 'Xóa tuần'}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 disabled:opacity-40 rounded-md"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Xóa
                        </button>
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="mt-2 p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                          <div>
                            <label className="block font-medium text-slate-700 mb-1">Số tuần</label>
                            <input
                              type="number"
                              min={1}
                              max={60}
                              value={editWkNumber}
                              onChange={(e) => setEditWkNumber(Number(e.target.value))}
                              className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white font-mono"
                            />
                          </div>
                          <div>
                            <label className="block font-medium text-slate-700 mb-1">Tên tuần</label>
                            <input
                              type="text"
                              maxLength={100}
                              value={editWkName}
                              onChange={(e) => setEditWkName(e.target.value)}
                              className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                            />
                          </div>
                          <div>
                            <label className="block font-medium text-slate-700 mb-1">Từ ngày</label>
                            <DateInputWithDay
                              value={editWkStartDate}
                              onChange={(e) => setEditWkStartDate(e.target.value)}
                              className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                            />
                          </div>
                          <div>
                            <label className="block font-medium text-slate-700 mb-1">Đến ngày</label>
                            <DateInputWithDay
                              value={editWkEndDate}
                              onChange={(e) => setEditWkEndDate(e.target.value)}
                              className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                            />
                          </div>
                          <div>
                            <label className="block font-medium text-slate-700 mb-1">Điểm khởi đầu</label>
                            <input
                              type="number"
                              value={editWkStartScore}
                              onChange={(e) => setEditWkStartScore(Number(e.target.value))}
                              className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white font-mono"
                            />
                          </div>
                          <div>
                            <label className="block font-medium text-slate-700 mb-1">Mốc cảnh báo LĐ phạt</label>
                            <input
                              type="number"
                              value={editWkThreshold}
                              onChange={(e) => setEditWkThreshold(Number(e.target.value))}
                              className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white font-mono"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block font-medium text-slate-700 mb-1">Chủ điểm tuần</label>
                            <select
                              value={editWkThemeId}
                              onChange={(e) => setEditWkThemeId(e.target.value)}
                              className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                            >
                              <option value="">Không chọn</option>
                              {weeklyThemes.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.title}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block font-medium text-slate-700 mb-1">VS cuối tuần (Đạt)</label>
                            <input
                              type="number"
                              value={editWkCleaningEnsured}
                              onChange={(e) => setEditWkCleaningEnsured(Number(e.target.value))}
                              className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white font-mono"
                            />
                          </div>
                          <div>
                            <label className="block font-medium text-slate-700 mb-1">VS cuối tuần (Chưa đạt)</label>
                            <input
                              type="number"
                              value={editWkCleaningNotEnsured}
                              onChange={(e) => setEditWkCleaningNotEnsured(Number(e.target.value))}
                              className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white font-mono"
                            />
                          </div>
                          <div>
                            <label className="block font-medium text-slate-700 mb-1">Bồn hoa (Đạt)</label>
                            <input
                              type="number"
                              value={editWkFlowerEnsured}
                              onChange={(e) => setEditWkFlowerEnsured(Number(e.target.value))}
                              className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white font-mono"
                            />
                          </div>
                          <div>
                            <label className="block font-medium text-slate-700 mb-1">Bồn hoa (Chưa đạt)</label>
                            <input
                              type="number"
                              value={editWkFlowerNotEnsured}
                              onChange={(e) => setEditWkFlowerNotEnsured(Number(e.target.value))}
                              className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white font-mono"
                            />
                          </div>
                        </div>
                        <label className="flex items-center gap-2 text-xs text-slate-700">
                          <input
                            type="checkbox"
                            checked={editWkRequireLastIfNone}
                            onChange={(e) => setEditWkRequireLastIfNone(e.target.checked)}
                          />
                          Bắt buộc lớp đứng cuối khối lao động nếu không có lớp nào dưới {editWkThreshold} điểm
                        </label>
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => handleSaveEditWeek(wk)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold rounded-lg"
                          >
                            <Save className="w-3.5 h-3.5" />
                            Lưu thay đổi
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingWeekId(null)}
                            className="px-3.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg"
                          >
                            Hủy
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-slate-500 font-medium">Chủ điểm tuần:</span>
                          <select
                            disabled={wk.status === 'finalized'}
                            value={wk.themeId || ''}
                            onChange={(e) => handleUpdateWeekTheme(wk, e.target.value)}
                            className="px-2.5 py-1 text-xs border border-slate-300 rounded-md bg-white disabled:bg-slate-100 max-w-full"
                          >
                            <option value="">Không chọn</option>
                            {weeklyThemes.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.title}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="text-slate-500">Ngày tính thi đua (nhấn để bật/bỏ ngày nghỉ lễ):</span>
                          {buildCompetitionWeekDays(wk.startDate, wk.endDate).activeDays.map((d) => {
                            const active = wk.activeDays.includes(d);
                            return (
                              <button
                                key={d}
                                type="button"
                                onClick={() => handleToggleWeekHoliday(wk, d)}
                                className={`px-2 py-0.5 rounded font-mono ${
                                  active
                                    ? 'bg-blue-50 text-blue-800 border border-blue-200'
                                    : 'bg-slate-100 text-slate-400 line-through border border-slate-200'
                                }`}
                              >
                                {formatDateDDMMYYYY(d)}
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 2. Weekly Themes */}
      {tab === 'themes' && (
        <div className="space-y-5">
          <form onSubmit={handleSaveTheme} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                {editingThemeId ? 'Chỉnh sửa chủ điểm thi đua' : 'Thêm chủ điểm thi đua mới'}
              </h3>
              <button
                type="button"
                disabled={syncingThemes}
                onClick={handleSyncDefaultThemes}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 text-xs font-semibold rounded-lg"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingThemes ? 'animate-spin' : ''}`} />
                Cập nhật 4 chủ điểm chuẩn
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                maxLength={160}
                value={thTitle}
                onChange={(e) => setThTitle(e.target.value)}
                placeholder="Tên chủ điểm..."
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="number"
                value={thBonus}
                onChange={(e) => setThBonus(Number(e.target.value))}
                placeholder="Điểm thưởng"
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
              <select
                value={thMode}
                onChange={(e) => setThMode(e.target.value as 'auto' | 'manual')}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="manual">Đánh giá thủ công</option>
                <option value="auto">Đánh giá tự động</option>
              </select>
            </div>
            {thMode === 'auto' && (
              <select
                value={thRuleCode}
                onChange={(e) => setThRuleCode(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="max_excused_3">1. Vắng không quá 3p (+20 điểm/tuần)</option>
                <option value="good_cleaning">2. Thực hiện tốt vệ sinh (+20 điểm/tuần)</option>
                <option value="uniform_and_punctuality">3. Thực hiện tốt đồng phục, giờ giấc (+20 điểm/tuần)</option>
                <option value="lesson_book_tiered">4. 100% tiết A +20 điểm/tuần; 1 tiết B +15 điểm/tuần; 2 tiết B +10 điểm/tuần</option>
              </select>
            )}
            <textarea
              rows={2}
              required
              maxLength={500}
              value={thDesc}
              onChange={(e) => setThDesc(e.target.value)}
              placeholder="Mô tả điều kiện đạt chủ điểm..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold rounded-lg"
              >
                <Save className="w-3.5 h-3.5" />
                {editingThemeId ? 'Lưu thay đổi' : 'Lưu chủ điểm'}
              </button>
              {editingThemeId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingThemeId(null);
                    setThTitle('');
                    setThDesc('');
                    setThBonus(20);
                    setThMode('manual');
                    setThRuleCode('');
                  }}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg"
                >
                  Hủy sửa
                </button>
              )}
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
            {weeklyThemes.map((t) => (
              <div
                key={t.id}
                className={`p-4 flex items-center justify-between gap-4 ${
                  editingThemeId === t.id ? 'bg-blue-50/60' : ''
                }`}
              >
                <div>
                  <div className="font-bold text-sm text-slate-900">{t.title}</div>
                  <div className="text-xs text-slate-600 mt-0.5">{t.description}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right mr-1">
                    <div className="font-mono font-bold text-emerald-700 text-sm">+{t.bonusPoints}đ</div>
                    <div className="text-[11px] text-slate-500">
                      {t.evaluationMode === 'auto' ? 'Tự động' : 'Thủ công'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleEditTheme(t)}
                    title="Sửa chủ điểm"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    Sửa
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setItemDeleteConfirm({
                        type: 'theme',
                        id: t.id,
                        label: t.title,
                      })
                    }
                    title="Xóa chủ điểm"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-md"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Xóa
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. Violation Types Catalog */}
      {tab === 'violations' && (
        <div className="space-y-5">
          <form onSubmit={handleCreateViolationType} className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mã lỗi</label>
              <input
                type="text"
                required
                maxLength={40}
                value={vtCode}
                onChange={(e) => setVtCode(e.target.value)}
                placeholder="VD: TOC"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Tên nội dung vi phạm</label>
              <input
                type="text"
                required
                maxLength={140}
                value={vtName}
                onChange={(e) => setVtName(e.target.value)}
                placeholder="Ví dụ: Vi phạm đầu tóc / nhuộm tóc"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex gap-2">
              <input
                type="number"
                value={vtPoints}
                onChange={(e) => setVtPoints(Number(e.target.value))}
                className="w-24 px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
              <button
                type="submit"
                className="flex-1 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold rounded-lg"
              >
                Thêm lỗi
              </button>
            </div>
          </form>

          {/* Selection action bar */}
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              Tổng cộng: <span className="font-bold text-slate-900">{violationTypes.length}</span> danh mục vi phạm
              {selectedVtIds.length > 0 && (
                <span className="ml-2 text-blue-700 font-semibold">
                  (Đã chọn {selectedVtIds.length})
                </span>
              )}
            </div>
            {selectedVtIds.length > 0 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedVtIds([])}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Bỏ chọn
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setVtDeleteConfirm({
                      ids: selectedVtIds,
                      label: `${selectedVtIds.length} danh mục vi phạm đã chọn`,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa đã chọn ({selectedVtIds.length})
                </button>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3 w-10 text-center">
                      <input
                        type="checkbox"
                        checked={allVtsSelected}
                        onChange={toggleSelectAllVts}
                        aria-label="Chọn tất cả danh mục vi phạm"
                        className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer"
                      />
                    </th>
                    <th className="px-4 py-3">Mã</th>
                    <th className="px-4 py-3">Nội dung vi phạm</th>
                    <th className="px-4 py-3 text-right">Mức điểm trừ mặc định</th>
                    <th className="px-4 py-3 text-right w-48">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {violationTypes.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                        Chưa có danh mục vi phạm nào. Hãy thêm danh mục mới ở biểu mẫu phía trên.
                      </td>
                    </tr>
                  ) : (
                    violationTypes.map((vt) => {
                      const checked = selectedVtIds.includes(vt.id);
                      const isEditing = editingVtId === vt.id;
                      const draftPt = vtDraftPoints[vt.id];
                      const hasPendingPointChange =
                        !isEditing && draftPt !== undefined && draftPt !== vt.defaultPoints;
                      return (
                        <tr key={vt.id} className={checked || isEditing ? 'bg-blue-50/50' : 'hover:bg-slate-50'}>
                          <td className="px-4 py-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelectVt(vt.id)}
                              aria-label={`Chọn ${vt.name}`}
                              className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer"
                            />
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs">
                            {isEditing ? (
                              <input
                                type="text"
                                maxLength={40}
                                value={editVtCode}
                                onChange={(e) => setEditVtCode(e.target.value)}
                                className="w-24 px-2 py-1 text-xs border border-slate-300 rounded font-mono bg-white"
                              />
                            ) : (
                              vt.code
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-medium">
                            {isEditing ? (
                              <input
                                type="text"
                                maxLength={140}
                                value={editVtName}
                                onChange={(e) => setEditVtName(e.target.value)}
                                className="w-full min-w-[200px] px-2.5 py-1 text-sm border border-slate-300 rounded bg-white"
                              />
                            ) : (
                              vt.name
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {isEditing ? (
                              <input
                                type="number"
                                value={editVtPoints}
                                onChange={(e) => setEditVtPoints(Number(e.target.value))}
                                className="w-24 px-2 py-1 text-right font-mono font-bold text-red-600 border border-slate-300 rounded bg-white"
                              />
                            ) : (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <input
                                  type="number"
                                  value={draftPt ?? vt.defaultPoints}
                                  onChange={(e) =>
                                    setVtDraftPoints((prev) => ({
                                      ...prev,
                                      [vt.id]: Number(e.target.value),
                                    }))
                                  }
                                  className="w-24 px-2 py-1 text-right font-mono font-bold text-red-600 border border-slate-300 rounded bg-white"
                                />
                                {hasPendingPointChange && (
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateVTypePoints(vt, draftPt)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded"
                                  >
                                    <Save className="w-3 h-3" />
                                    Lưu thay đổi
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {isEditing ? (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleSaveEditVt(vt)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-md"
                                >
                                  <Save className="w-3.5 h-3.5" />
                                  Lưu thay đổi
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingVtId(null)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  Hủy
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleStartEditVt(vt)}
                                  title="Sửa danh mục"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                  Sửa
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setVtDeleteConfirm({
                                      ids: [vt.id],
                                      label: `${vt.code} — ${vt.name}`,
                                    })
                                  }
                                  title="Xóa danh mục"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-md"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Xóa
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {vtDeleteConfirm && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
              <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4 shadow-xl">
                <h3 className="text-base font-bold text-slate-900">Xác nhận xóa danh mục vi phạm</h3>
                <p className="text-sm text-slate-600">
                  Bạn có chắc muốn xóa <span className="font-semibold text-slate-900">{vtDeleteConfirm.label}</span>?
                  Các lượt vi phạm của học sinh đã ghi nhận trước đây vẫn được giữ nguyên.
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={deletingVts}
                    onClick={() => setVtDeleteConfirm(null)}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={deletingVts}
                    onClick={handleConfirmDeleteVts}
                    className="px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg"
                  >
                    {deletingVts ? 'Đang xóa...' : 'Xác nhận xóa'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. School Info, Logo & Public Announcements */}
      {tab === 'school' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form onSubmit={handleSaveSchoolInfo} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900">Thông tin Trường & Logo chính thức</h3>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tên đơn vị</label>
                <input
                  type="text"
                  maxLength={160}
                  value={schName}
                  onChange={(e) => setSchName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Đơn vị quản lý</label>
                <input
                  type="text"
                  maxLength={160}
                  value={schUnit}
                  onChange={(e) => setSchUnit(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Năm học</label>
                <input
                  type="text"
                  maxLength={40}
                  value={schYearLabel}
                  onChange={(e) => setSchYearLabel(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tải lên Logo chính thức của trường</label>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg text-xs font-semibold cursor-pointer">
                    <Upload className="w-4 h-4" />
                    Chọn ảnh logo (PNG/JPG)
                    <input type="file" accept="image/*" onChange={handleUploadLogo} className="hidden" />
                  </label>
                  {settings.logoDataUrl && (
                    <button
                      type="button"
                      onClick={handleRemoveLogo}
                      className="inline-flex items-center gap-1 px-3 py-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-lg text-xs font-semibold"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Xóa logo
                    </button>
                  )}
                </div>
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold rounded-lg"
              >
                <Save className="w-3.5 h-3.5" />
                Lưu thay đổi
              </button>
            </form>

            <form onSubmit={handleSaveAnnouncement} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900">
                {editingAnnId ? 'Chỉnh sửa thông báo công khai' : 'Đăng thông báo công khai (Trang chủ)'}
              </h3>
              <input
                type="text"
                required
                maxLength={160}
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="Tiêu đề thông báo..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <textarea
                rows={4}
                required
                maxLength={500}
                value={annContent}
                onChange={(e) => setAnnContent(e.target.value)}
                placeholder="Nội dung thông báo gửi học sinh và giáo viên..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold rounded-lg"
                >
                  <Save className="w-3.5 h-3.5" />
                  {editingAnnId ? 'Lưu thay đổi' : 'Đăng thông báo'}
                </button>
                {editingAnnId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingAnnId(null);
                      setAnnTitle('');
                      setAnnContent('');
                    }}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg"
                  >
                    Hủy sửa
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Danh sách thông báo đã đăng ({(settings.announcements || []).length})
            </h3>
            {(settings.announcements || []).length === 0 ? (
              <p className="text-xs text-slate-500">Chưa có thông báo nào.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {(settings.announcements || []).map((ann) => (
                  <div
                    key={ann.id}
                    className={`py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      editingAnnId === ann.id ? 'bg-blue-50/50 px-2 rounded-lg' : ''
                    }`}
                  >
                    <div>
                      <div className="text-sm font-bold text-slate-900">
                        {ann.title}{' '}
                        <span className="text-xs font-normal text-slate-500">({formatDateDDMMYYYY(ann.date)})</span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">{ann.content}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleEditAnnouncement(ann)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        Sửa
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setItemDeleteConfirm({
                            type: 'announcement',
                            id: ann.id,
                            label: ann.title,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-md"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Xóa
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 5. Accounts & Permissions (Owner Admin only) */}
      {tab === 'accounts' && !isOwnerAdmin && (
        <AccessGate
          title="Chỉ tài khoản Quản trị viên chính mới được chỉnh Tài khoản & Phân quyền"
          description={`Tài khoản của bạn vẫn có toàn quyền cập nhật dữ liệu và các cài đặt khác, nhưng mục "Tài khoản & Phân quyền" chỉ dành riêng cho tài khoản chủ quản (${BOOTSTRAP_ADMIN_EMAIL}).`}
        />
      )}

      {tab === 'accounts' && isOwnerAdmin && (
        <div className="space-y-5">
          <form onSubmit={handleSaveStaffInvite} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-blue-700" />
                  {editingUserId
                    ? 'Chỉnh sửa tài khoản đã kích hoạt'
                    : editingInviteId
                    ? 'Chỉnh sửa phân quyền email'
                    : 'Tạo & Cấp quyền tài khoản Quản trị viên (Admin) / GVCN'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tài khoản Quản trị viên (Admin) được tạo thêm có đầy đủ 100% chức năng cập nhật dữ liệu, tổng kết và cài đặt như tài khoản Admin chính.
                </p>
              </div>
            </div>

            {/* Method selector (only when creating new) */}
            {!editingInviteId && !editingUserId && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setAccountCreateMode('google_invite');
                    setAccountFeedback(null);
                  }}
                  className={`text-left p-3.5 rounded-xl border transition-colors ${
                    accountCreateMode === 'google_invite'
                      ? 'bg-blue-50 border-blue-600 ring-1 ring-blue-600'
                      : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <ShieldCheck className="w-4 h-4 text-blue-700" />
                    Cách 1: Cấp quyền qua Email Google (Khuyên dùng)
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Không cần mật khẩu. Người được cấp chỉ cần bấm &ldquo;Đăng nhập bằng Google&rdquo; bằng đúng email này là vào toàn quyền ngay.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAccountCreateMode('email_password');
                    setAccountFeedback(null);
                  }}
                  className={`text-left p-3.5 rounded-xl border transition-colors ${
                    accountCreateMode === 'email_password'
                      ? 'bg-blue-50 border-blue-600 ring-1 ring-blue-600'
                      : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <KeyRound className="w-4 h-4 text-blue-700" />
                    Cách 2: Tạo tài khoản Email &amp; Mật khẩu riêng
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Cấp email + mật khẩu đăng nhập trực tiếp (yêu cầu bật Email/Password trong Firebase Console và xác minh email lần đầu).
                  </p>
                </button>
              </div>
            )}

            <div className={`grid grid-cols-1 gap-3 ${!editingInviteId && !editingUserId && accountCreateMode === 'email_password' ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'}`}>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email đăng nhập</label>
                <input
                  type="email"
                  required
                  disabled={Boolean(editingInviteId || editingUserId)}
                  maxLength={160}
                  value={invEmail}
                  onChange={(e) => setInvEmail(e.target.value)}
                  placeholder="ten_admin@cantho.edu.vn / @gmail.com"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Họ và tên cán bộ / giáo viên</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={invName}
                  onChange={(e) => setInvName(e.target.value)}
                  placeholder="Nguyễn Văn A"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              {!editingInviteId && !editingUserId && accountCreateMode === 'email_password' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Mật khẩu (tối thiểu 6 ký tự)</label>
                  <div className="relative">
                    <input
                      type={showInvPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      maxLength={100}
                      value={invPassword}
                      onChange={(e) => setInvPassword(e.target.value)}
                      placeholder="Nhập mật khẩu đăng nhập"
                      className="w-full pl-3 pr-9 py-2 text-sm border border-slate-300 rounded-lg"
                      autoComplete="new-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowInvPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800"
                      aria-label={showInvPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    >
                      {showInvPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Vai trò phân quyền</label>
                <select
                  value={invRole}
                  onChange={(e) => setInvRole(e.target.value as 'gvcn' | 'admin')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-medium"
                >
                  <option value="admin">Quản trị viên (Admin — Full chức năng)</option>
                  <option value="gvcn">Giáo viên chủ nhiệm (GVCN)</option>
                </select>
              </div>
            </div>

            {invRole === 'admin' ? (
              <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900">
                <strong>Quyền Quản trị viên (Full chức năng):</strong> Được phép sử dụng toàn bộ 12 mục (nhập vi phạm, sổ đầu bài, vệ sinh, phong trào, tổng kết công bố tuần, xuất/nhập Excel, quản lý học sinh &amp; cài đặt hệ thống).
              </div>
            ) : (
              <div>
                <div className="text-xs font-medium text-slate-700 mb-1.5">Chọn lớp chủ nhiệm được phép xem:</div>
                <div className="flex flex-wrap gap-1.5">
                  {classes.map((c) => {
                    const picked = invClassIds.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          setInvClassIds((prev) =>
                            picked ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                          )
                        }
                        className={`px-2.5 py-1 text-xs font-semibold rounded border ${
                          picked ? 'bg-blue-700 text-white border-blue-700' : 'bg-white border-slate-300'
                        }`}
                      >
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {accountFeedback && (
              <div
                className={`p-3 rounded-lg border text-xs leading-relaxed ${
                  accountFeedback.type === 'error'
                    ? 'bg-red-50 border-red-200 text-red-800'
                    : accountFeedback.type === 'info'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                }`}
              >
                {accountFeedback.message}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={savingAccount}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-bold rounded-lg"
              >
                <Save className="w-3.5 h-3.5" />
                {savingAccount
                  ? 'Đang xử lý...'
                  : editingInviteId || editingUserId
                  ? 'Lưu thay đổi'
                  : accountCreateMode === 'email_password'
                  ? 'Tạo tài khoản ngay'
                  : 'Cấp quyền truy cập'}
              </button>
              {(editingInviteId || editingUserId) && (
                <button
                  type="button"
                  onClick={() => {
                    resetAccountForm();
                    setAccountFeedback(null);
                  }}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg"
                >
                  Hủy sửa
                </button>
              )}
            </div>
          </form>

          {/* Activated user accounts */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Tài khoản đã kích hoạt trên hệ thống ({users.length})
              </h3>
              <span className="text-xs text-slate-500">
                {users.filter((u) => u.role === 'admin' && u.active).length} Quản trị viên ·{' '}
                {users.filter((u) => u.role === 'gvcn' && u.active).length} GVCN
              </span>
            </div>

            {users.length === 0 ? (
              <p className="text-xs text-slate-500">Chưa có tài khoản nào được kích hoạt.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {[...users]
                  .sort((a, b) => {
                    if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
                    return a.email.localeCompare(b.email);
                  })
                  .map((usr) => {
                    const isBootstrap = usr.email.trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
                    const isSelf = firebaseUser?.uid === usr.uid;
                    return (
                      <div
                        key={usr.id}
                        className={`py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                          editingUserId === usr.id ? 'bg-blue-50/50 px-2 rounded-lg' : ''
                        }`}
                      >
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-slate-900">{usr.displayName}</span>
                            <span className="font-mono text-slate-600">{usr.email}</span>
                            <span
                              className={`px-2 py-0.5 rounded font-bold text-[11px] ${
                                usr.role === 'admin'
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {usr.role === 'admin' ? 'ADMIN (FULL CHỨC NĂNG)' : 'GVCN'}
                            </span>
                            {isBootstrap && (
                              <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold text-[11px]">
                                Admin gốc
                              </span>
                            )}
                            {isSelf && (
                              <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-semibold text-[11px]">
                                Đang đăng nhập
                              </span>
                            )}
                          </div>
                          {usr.role === 'gvcn' && usr.assignedClassIds?.length > 0 && (
                            <div className="text-slate-500">
                              Lớp phụ trách: {usr.assignedClassIds.map((id) => id.replace('class_', '')).join(', ')}
                            </div>
                          )}
                        </div>

                        {!isBootstrap && (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {!isSelf && (
                              <button
                                type="button"
                                onClick={() => handleQuickSwitchUserRole(usr)}
                                className="px-2.5 py-1 rounded font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-700"
                              >
                                {usr.role === 'admin' ? 'Chuyển về GVCN' : 'Nâng lên Admin'}
                              </button>
                            )}
                            {!isSelf && (
                              <button
                                type="button"
                                onClick={() => handleToggleUserActive(usr)}
                                className={`px-2.5 py-1 rounded font-semibold ${
                                  usr.active ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                                }`}
                              >
                                {usr.active ? 'Đang kích hoạt' : 'Đã tạm khóa'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleEditUserAccount(usr)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              Sửa
                            </button>
                            {!isSelf && (
                              <button
                                type="button"
                                onClick={() =>
                                  setItemDeleteConfirm({
                                    type: 'user',
                                    id: usr.id,
                                    label: `${usr.displayName} (${usr.email})`,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-md"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Xóa
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}
          </div>

          {/* Pre-authorized email invites */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Danh sách email đã cấp quyền / chờ đăng nhập ({staffInvites.length})
            </h3>
            {staffInvites.length === 0 ? (
              <p className="text-xs text-slate-500">Chưa có email nào trong danh sách cấp quyền.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {staffInvites.map((inv) => {
                  const hasActivatedUser = users.some(
                    (u) => u.email.trim().toLowerCase() === inv.email.trim().toLowerCase()
                  );
                  return (
                    <div
                      key={inv.id}
                      className={`py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                        editingInviteId === inv.id ? 'bg-blue-50/50 px-2 rounded-lg' : ''
                      }`}
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-slate-900">{inv.displayName}</span>
                          <span>·</span>
                          <span className="font-mono text-slate-600">{inv.email}</span>
                          <span
                            className={`px-2 py-0.5 rounded font-semibold text-[11px] ${
                              hasActivatedUser
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {hasActivatedUser ? 'Đã kích hoạt' : 'Chờ đăng nhập lần đầu'}
                          </span>
                        </div>
                        <div className="text-slate-500 mt-0.5">
                          Vai trò: <strong>{inv.role === 'admin' ? 'ADMIN (FULL CHỨC NĂNG)' : 'GVCN'}</strong>
                          {inv.assignedClassIds.length > 0 &&
                            ` · Lớp: ${inv.assignedClassIds.map((id) => id.replace('class_', '')).join(', ')}`}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleInviteActive(inv)}
                          className={`px-2.5 py-1 rounded font-semibold ${
                            inv.active ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                          }`}
                        >
                          {inv.active ? 'Đang kích hoạt' : 'Đã tạm khóa'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEditStaffInvite(inv)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setItemDeleteConfirm({
                              type: 'invite',
                              id: inv.id,
                              label: `${inv.displayName} (${inv.email})`,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-md"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Xóa
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 5b. Historical Excel Import (Admin only) */}
      {tab === 'import_excel' && <HistoricalImportPanel />}

      {/* 6. Backup, Restore Deleted & Audit Logs */}
      {tab === 'backup' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Sao lưu & Khôi phục toàn bộ cơ sở dữ liệu</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Tải file JSON sao lưu định kỳ để lưu trữ lâu dài hoặc khôi phục khi cần.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={handleExportBackup}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold rounded-lg"
              >
                <Download className="w-4 h-4" />
                Sao lưu toàn bộ (JSON)
              </button>
              <label className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-lg cursor-pointer">
                <Upload className="w-4 h-4" />
                Khôi phục từ JSON
                <input type="file" accept=".json" onChange={handleRestoreBackup} className="hidden" />
              </label>
            </div>
          </div>

          {/* Recycle Bin (Restore Soft-deleted items) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-slate-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Khôi phục dữ liệu đã xóa ({deletedStudents.length + deletedViolations.length} mục)
              </h3>
            </div>
            {deletedStudents.length === 0 && deletedViolations.length === 0 ? (
              <p className="text-xs text-slate-500">Thùng rác trống.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
                {deletedViolations.map((v) => (
                  <div key={v.id} className="py-2 flex items-center justify-between">
                    <span>
                      [Vi phạm] {v.studentName} ({v.className}) — {v.violationTypeName} ({formatDateDDMMYYYY(v.date)})
                    </span>
                    <button
                      type="button"
                      onClick={() => restoreDocument('violations', v.id, `Khôi phục vi phạm ${v.studentName}`)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 text-emerald-700 font-semibold rounded"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Khôi phục
                    </button>
                  </div>
                ))}
                {deletedStudents.slice(0, 100).map((s) => (
                  <div key={s.id} className="py-2 flex items-center justify-between">
                    <span>
                      [Học sinh] {s.fullName} ({s.className} - {s.studentCode})
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await restoreDocument('students', s.id, `Khôi phục học sinh ${s.fullName}`);
                        await refreshStudents();
                        showToast(`Đã khôi phục học sinh ${s.fullName}.`);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 text-emerald-700 font-semibold rounded"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Khôi phục
                    </button>
                  </div>
                ))}
                {deletedStudents.length > 100 && (
                  <div className="py-2 text-slate-500">
                    Đang hiển thị 100/{deletedStudents.length} học sinh trong thùng rác.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Audit Logs */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-blue-700" />
              <h3 className="text-sm font-bold text-slate-900">
                Nhật ký thao tác hệ thống ({auditLogs.length})
              </h3>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
              {auditLogs.slice(0, 60).map((log) => (
                <div key={log.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <div>
                    <span className="font-mono font-bold uppercase text-blue-700">[{log.action}]</span>{' '}
                    <span className="text-slate-900 font-medium">{log.summary}</span>
                  </div>
                  <div className="text-slate-500 shrink-0">
                    {log.actorEmail} · {formatDateTimeVN(log.createdAt)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {itemDeleteConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Xác nhận xóa</h3>
            <p className="text-sm text-slate-600">
              Bạn có chắc chắn muốn xóa <span className="font-semibold text-slate-900">{itemDeleteConfirm.label}</span>?
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deletingItem}
                onClick={() => setItemDeleteConfirm(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deletingItem}
                onClick={handleConfirmDeleteItem}
                className="px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg"
              >
                {deletingItem ? 'Đang xóa...' : 'Xác nhận xóa'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
