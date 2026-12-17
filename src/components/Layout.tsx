import React, { useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  FileSpreadsheet,
  Flag,
  GraduationCap,
  Home,
  LogIn,
  LogOut,
  Menu,
  RefreshCw,
  School,
  Search,
  Settings,
  Shield,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { NavSection } from '../types';
import { useApp } from '../contexts/AppContext';
import { resendCurrentUserVerification } from '../services/firebase';
import { SchoolLogo } from './SchoolLogo';
import { LoginModal } from './LoginModal';

interface LayoutProps {
  activeNav: NavSection;
  onNavigate: (nav: NavSection) => void;
  children: React.ReactNode;
}

interface NavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  requiresAuth?: boolean;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Trang chủ', icon: Home },
  { id: 'violations', label: 'Ghi nhận thi đua', icon: ClipboardCheck, requiresAuth: true },
  { id: 'cleaning', label: 'Vệ sinh - LĐ tình nguyện', icon: Sparkles, requiresAuth: true },
  { id: 'activities', label: 'Phong trào và hội thi', icon: Flag },
  { id: 'weekly_summary', label: 'Thi đua tuần', icon: Award },
  { id: 'student_lookup', label: 'Tra cứu học sinh', icon: Search, requiresAuth: true },
  { id: 'reports', label: 'Báo cáo, thống kê', icon: BarChart3 },
  { id: 'excel', label: 'Xuất file Excel', icon: FileSpreadsheet },
  { id: 'students', label: 'Danh sách học sinh', icon: Users, requiresAuth: true },
  { id: 'classes', label: 'Quản lý lớp học', icon: School },
  { id: 'settings', label: 'Cài đặt hệ thống', icon: Settings, adminOnly: true },
];

export function Layout({ activeNav, onNavigate, children }: LayoutProps) {
  const {
    settings,
    effectiveRole,
    role,
    firebaseUser,
    userAccount,
    isNormalModeForced,
    setNormalModeForced,
    logout,
    refreshAuthSession,
    showToast,
    toast,
    quotaError,
    loadingHistorical,
  } = useApp();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [checkingVerify, setCheckingVerify] = useState(false);

  const handleSelectNav = (id: NavSection) => {
    onNavigate(id);
    setMobileMenuOpen(false);
  };

  const roleText =
    effectiveRole === 'admin'
      ? 'Quản trị viên (Đoàn trường)'
      : effectiveRole === 'gvcn'
      ? `GVCN (${userAccount?.assignedClassIds?.map((c) => c.replace('class_', '')).join(', ') || 'Đã phân lớp'})`
      : 'Chế độ Bình thường (Công khai)';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Mobile overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar (Desktop collapsible + Mobile drawer) */}
      <aside
        className={`no-print fixed lg:sticky top-0 left-0 z-50 h-screen bg-white border-r border-slate-200 flex flex-col transition-all duration-200 shrink-0 ${
          sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-[264px]'
        } ${mobileMenuOpen ? 'translate-x-0 w-[272px]' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Brand header inside sidebar */}
        <div className="h-16 px-3.5 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <SchoolLogo logoDataUrl={settings.logoDataUrl} size="sm" />
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-xs font-bold text-blue-800 truncate">
                  {settings.schoolName}
                </div>
                <div className="text-[11px] text-slate-500 truncate">
                  {settings.managingUnit} · {settings.currentSchoolYearLabel || '2026 – 2027'}
                </div>
              </div>
            )}
          </div>
          <button
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            title={sidebarCollapsed ? 'Mở rộng menu' : 'Thu gọn menu'}
            aria-label={sidebarCollapsed ? 'Mở rộng menu' : 'Thu gọn menu'}
          >
            {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
            aria-label="Đóng menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation links */}
        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-1">
          {NAV_ITEMS.map((item, index) => {
            const Icon = item.icon;
            const isActive = activeNav === item.id;
            const isLocked =
              (item.adminOnly && effectiveRole !== 'admin') ||
              (item.requiresAuth && effectiveRole === 'public');

            return (
              <button
                key={item.id}
                onClick={() => handleSelectNav(item.id)}
                title={item.label}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left text-[13px] font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-blue-700 text-white'
                    : isLocked
                    ? 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'
                    : 'text-slate-700 hover:bg-blue-50 hover:text-blue-800'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : ''}`} />
                {!sidebarCollapsed && (
                  <span className="truncate flex-1">
                    {index + 1}. {item.label}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Role summary in sidebar */}
        {!sidebarCollapsed && (
          <div className="p-3 border-t border-slate-200 bg-slate-50 text-xs">
            <div className="flex items-center gap-2 font-semibold text-slate-800 truncate">
              <GraduationCap className="w-4 h-4 text-blue-700 shrink-0" />
              <span className="truncate">{roleText}</span>
            </div>
            {firebaseUser && (
              <div className="mt-1 text-[11px] text-slate-500 truncate">{firebaseUser.email}</div>
            )}
          </div>
        )}
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header */}
        <header className="no-print sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 hover:bg-slate-100"
              aria-label="Mở menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                {settings.systemTitle}
              </h1>
              <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500">
                <span>{settings.schoolName}</span>
                <span aria-hidden="true">·</span>
                <span>{settings.managingUnit}</span>
                <span aria-hidden="true">·</span>
                <span>Năm học {settings.currentSchoolYearLabel || '2026 – 2027'}</span>
              </div>
            </div>
          </div>

          {/* Two main access mode buttons: Bình thường & Đăng nhập / Đăng xuất */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setNormalModeForced(true);
                if (activeNav !== 'dashboard' && activeNav !== 'weekly_summary' && activeNav !== 'activities' && activeNav !== 'reports' && activeNav !== 'classes' && activeNav !== 'excel') {
                  onNavigate('dashboard');
                }
              }}
              className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                effectiveRole === 'public'
                  ? 'bg-blue-50 text-blue-800 border-blue-300'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              Bình thường
            </button>

            {firebaseUser ? (
              <>
                {isNormalModeForced && role !== 'public' && (
                  <button
                    type="button"
                    onClick={() => setNormalModeForced(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Shield className="w-3.5 h-3.5" />
                    Về chế độ {role === 'admin' ? 'Admin' : 'GVCN'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Đăng xuất</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setLoginModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Đăng nhập
              </button>
            )}
          </div>
        </header>

        {/* Global Toast Feedback */}
        {toast && (
          <div className="no-print fixed bottom-4 right-4 z-50 max-w-sm">
            <div
              className={`flex items-center gap-2.5 px-4 py-3 rounded-lg shadow-md border text-sm font-medium ${
                toast.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : toast.type === 'info'
                  ? 'bg-blue-50 border-blue-200 text-blue-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{toast.message}</span>
            </div>
          </div>
        )}

        {/* Page Content */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {quotaError && (
            <div className="no-print mb-4 p-4 bg-red-50 border border-red-300 rounded-xl flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs text-red-900">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold text-sm text-red-900">
                    Dữ liệu Tuần 15 và các tuần trước vẫn AN TOÀN trên máy chủ — Hạn mức đọc miễn phí hôm nay tạm hết
                  </div>
                  <p className="text-red-800 leading-relaxed">
                    Cơ sở dữ liệu Firebase Firestore (gói miễn phí 50.000 lượt đọc/ngày) tạm thời bị giới hạn đọc nên hệ thống chưa thể tải mới dữ liệu từ máy chủ (dữ liệu đã nhập <strong>không bị xóa</strong>). Hệ thống sẽ tự động mở lại vào <strong>00:00 giờ Thái Bình Dương (khoảng 15:00 giờ Việt Nam)</strong>, hoặc bạn có thể kiểm tra / nâng cấp gói Blaze trong Firebase Console để mở khóa ngay lập tức.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <a
                  href="https://console.firebase.google.com/project/gen-lang-client-0415588358/firestore/databases/ai-studio-49acad49-48b7-4043-83e2-4ad1a5da245f/data?openUpgradeDialog=true"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-red-700 hover:bg-red-800 text-white font-semibold rounded-lg whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Mở Firebase Console
                </a>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-red-300 hover:bg-red-100 text-red-900 font-semibold rounded-lg whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Tải lại trang
                </button>
              </div>
            </div>
          )}

          {loadingHistorical && !quotaError && (
            <div className="no-print mb-4 px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-xl flex items-center gap-2 text-xs text-blue-800 font-medium">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>Đang tải dữ liệu các tuần trước để tổng hợp báo cáo / xuất Excel...</span>
            </div>
          )}

          {firebaseUser && !firebaseUser.emailVerified && (
            <div className="no-print mb-4 p-4 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900">
              <div>
                <span className="font-bold">Tài khoản {firebaseUser.email} chưa xác minh email.</span>{' '}
                Vui lòng mở hộp thư và nhấn vào liên kết xác minh để kích hoạt quyền quản trị / giáo viên.
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={checkingVerify}
                  onClick={async () => {
                    setCheckingVerify(true);
                    try {
                      const ok = await refreshAuthSession();
                      if (ok) {
                        showToast('Xác minh email thành công! Quyền truy cập đã được kích hoạt.');
                      } else {
                        showToast('Email vẫn chưa được xác minh. Vui lòng nhấn liên kết trong hộp thư trước.', 'info');
                      }
                    } finally {
                      setCheckingVerify(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white font-semibold rounded-lg"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Tôi đã xác minh
                </button>
                <button
                  type="button"
                  disabled={checkingVerify}
                  onClick={async () => {
                    setCheckingVerify(true);
                    try {
                      await resendCurrentUserVerification();
                      showToast('Đã gửi lại email xác minh.');
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : 'Lỗi gửi lại email xác minh.', 'error');
                    } finally {
                      setCheckingVerify(false);
                    }
                  }}
                  className="px-3 py-1.5 bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-semibold rounded-lg"
                >
                  Gửi lại email
                </button>
              </div>
            </div>
          )}

          {firebaseUser && firebaseUser.emailVerified && role === 'public' && (
            <div className="no-print mb-4 p-4 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-900">
              Tài khoản <span className="font-mono font-semibold">{firebaseUser.email}</span> hiện chưa được Admin cấp quyền hoặc đang bị tạm khóa, nên bạn đang xem ở chế độ Bình thường. Vui lòng liên hệ Quản trị viên Đoàn trường để được cấp quyền trong mục Cài đặt hệ thống.
            </div>
          )}

          {children}
        </main>
      </div>

      <LoginModal open={loginModalOpen} onClose={() => setLoginModalOpen(false)} />
    </div>
  );
}
