import React, { useState } from 'react';
import { Eye, EyeOff, Lock, LogIn, Mail, RefreshCw, ShieldCheck, X } from 'lucide-react';
import {
  resendCurrentUserVerification,
  signInWithCredentials,
  signInWithGoogle,
} from '../services/firebase';
import { useApp } from '../contexts/AppContext';

interface LoginModalProps {
  open: boolean;
  onClose: () => void;
}

export function LoginModal({ open, onClose }: LoginModalProps) {
  const { showToast, setNormalModeForced, refreshAuthSession } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  if (!open) return null;

  const handleGoogleLogin = async () => {
    setErrorMsg('');
    setInfoMsg('');
    setNeedsVerification(false);
    setLoading(true);
    try {
      await signInWithGoogle();
      setNormalModeForced(false);
      showToast('Đăng nhập thành công.', 'success');
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể đăng nhập bằng Google.';
      setErrorMsg(
        msg.includes('popup-closed-by-user')
          ? 'Cửa sổ đăng nhập đã đóng. Vui lòng thử lại.'
          : `Đăng nhập thất bại: ${msg}`
      );
    } finally {
      setLoading(false);
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setErrorMsg('Vui lòng nhập đầy đủ email và mật khẩu.');
      return;
    }
    setErrorMsg('');
    setInfoMsg('');
    setNeedsVerification(false);
    setLoading(true);
    try {
      const cred = await signInWithCredentials(email, password);
      if (!cred.user.emailVerified) {
        setNeedsVerification(true);
        setInfoMsg(
          `Tài khoản ${cred.user.email} chưa xác minh email. Vui lòng mở hộp thư để nhấn liên kết xác minh, sau đó nhấn "Tôi đã xác minh".`
        );
        return;
      }
      setNormalModeForced(false);
      showToast('Đăng nhập thành công.', 'success');
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('operation-not-allowed')) {
        setErrorMsg(
          'Phương thức đăng nhập Email/Mật khẩu chưa được bật trong Firebase Console. Vui lòng dùng nút Đăng nhập bằng Google hoặc bật Email/Password trong Firebase Authentication.'
        );
      } else if (
        msg.includes('invalid-credential') ||
        msg.includes('wrong-password') ||
        msg.includes('user-not-found')
      ) {
        setErrorMsg('Email hoặc mật khẩu không chính xác.');
      } else if (msg.includes('too-many-requests')) {
        setErrorMsg('Bạn đã thử đăng nhập quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.');
      } else {
        setErrorMsg(`Đăng nhập thất bại: ${msg}`);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    setErrorMsg('');
    setLoading(true);
    try {
      await resendCurrentUserVerification();
      setInfoMsg('Đã gửi lại email xác minh. Vui lòng kiểm tra hộp thư (kể cả mục Spam).');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể gửi lại email xác minh.');
    } finally {
      setLoading(false);
    }
  };

  const handleCheckVerified = async () => {
    setErrorMsg('');
    setLoading(true);
    try {
      const verified = await refreshAuthSession();
      if (verified) {
        setNeedsVerification(false);
        setNormalModeForced(false);
        showToast('Xác minh email thành công! Đã kích hoạt quyền truy cập.', 'success');
        onClose();
      } else {
        setInfoMsg('Hệ thống chưa ghi nhận email đã được xác minh. Vui lòng nhấn liên kết trong email trước.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể kiểm tra trạng thái xác minh.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Đăng nhập hệ thống"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-lg overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-blue-700" />
            <h2 className="text-base font-bold text-slate-900">Đăng nhập cán bộ / Giáo viên</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-800 transition-colors"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <p className="text-sm text-slate-600 leading-relaxed">
            Hệ thống không cho phép đăng ký tự do. Chỉ tài khoản Quản trị viên Đoàn trường và Giáo viên chủ nhiệm đã được cấp quyền mới có thể truy cập dữ liệu nội bộ.
          </p>

          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={loading}
            className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
          >
            <LogIn className="w-4 h-4" />
            Đăng nhập bằng Google (Khuyên dùng)
          </button>

          <div className="relative flex items-center py-1">
            <div className="grow border-t border-slate-200" />
            <span className="shrink mx-3 text-xs text-slate-400">Hoặc tài khoản Email</span>
            <div className="grow border-t border-slate-200" />
          </div>

          <form onSubmit={handleEmailLogin} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email công vụ</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ten_giao_vien@cantho.edu.vn"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  autoComplete="email"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mật khẩu</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Nhập mật khẩu"
                  className="w-full pl-9 pr-10 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800"
                  aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {infoMsg && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 space-y-2 leading-relaxed">
                <div>{infoMsg}</div>
                {needsVerification && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleCheckVerified}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-blue-700 hover:bg-blue-800 text-white font-semibold rounded-md"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Tôi đã xác minh
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleResendVerification}
                      className="px-2.5 py-1.5 bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-semibold rounded-md"
                    >
                      Gửi lại email xác minh
                    </button>
                  </div>
                )}
              </div>
            )}

            {errorMsg && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 leading-relaxed">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full px-4 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
            >
              {loading ? 'Đang xác thực...' : 'Đăng nhập với Email'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

