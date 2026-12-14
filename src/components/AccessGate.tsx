import React from 'react';
import { Lock } from 'lucide-react';

interface AccessGateProps {
  title: string;
  description: string;
}

export function AccessGate({ title, description }: AccessGateProps) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-xl mx-auto mt-8 text-center">
      <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center mx-auto mb-4 border border-blue-200">
        <Lock className="w-6 h-6" />
      </div>
      <h2 className="text-lg font-bold text-slate-900 mb-2">{title}</h2>
      <p className="text-sm text-slate-600 leading-relaxed">{description}</p>
    </div>
  );
}
