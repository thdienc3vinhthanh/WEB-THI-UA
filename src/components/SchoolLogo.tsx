import React from 'react';

interface SchoolLogoProps {
  logoDataUrl?: string;
  size?: 'sm' | 'md' | 'lg';
}

export function SchoolLogo({ logoDataUrl, size = 'md' }: SchoolLogoProps) {
  const dimClass =
    size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-14 h-14' : 'w-10 h-10';

  if (logoDataUrl) {
    return (
      <img
        src={logoDataUrl}
        alt="Logo Trường THPT Vĩnh Thạnh"
        referrerPolicy="no-referrer"
        className={`${dimClass} rounded-lg object-contain bg-white border border-slate-200 p-0.5 shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${dimClass} rounded-lg bg-blue-700 text-white flex items-center justify-center shrink-0 border border-blue-800`}
      aria-label="Biểu trưng Trường THPT Vĩnh Thạnh"
    >
      <svg viewBox="0 0 36 36" className="w-4/5 h-4/5" fill="none">
        <path
          d="M18 3L30 8V17C30 24.7 24.8 30.8 18 33C11.2 30.8 6 24.7 6 17V8L18 3Z"
          stroke="currentColor"
          strokeWidth="2"
          fill="rgba(255,255,255,0.12)"
        />
        <path
          d="M11 19.5C11 15.8 14.1 13 18 13C21.9 13 25 15.8 25 19.5V23.5L18 21L11 23.5V19.5Z"
          fill="currentColor"
          fillOpacity="0.9"
        />
        <circle cx="18" cy="10" r="2.2" fill="#FACC15" />
      </svg>
    </div>
  );
}
