import React from 'react';
import { getFullDayLabelVN } from '../utils/vietnamese';

interface DateInputWithDayProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  wrapperClassName?: string;
  dayLabelClassName?: string;
}

export function DateInputWithDay({
  value,
  className = '',
  wrapperClassName = 'flex items-center gap-2',
  dayLabelClassName = 'shrink-0 whitespace-nowrap text-xs font-semibold text-slate-700',
  ...rest
}: DateInputWithDayProps) {
  const dayLabel = getFullDayLabelVN(typeof value === 'string' ? value : '');
  const sanitizedInputClass = className.replace(/\bw-full\b/g, '').trim();

  return (
    <div className={wrapperClassName}>
      {dayLabel && <span className={dayLabelClassName}>{dayLabel}</span>}
      <input
        type="date"
        value={value}
        className={`min-w-0 flex-1 ${sanitizedInputClass}`.trim()}
        {...rest}
      />
    </div>
  );
}
