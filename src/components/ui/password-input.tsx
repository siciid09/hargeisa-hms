'use client';

// Password field with an eye button to show or hide what was typed (backlog 2026-11-22 item 12).
import { useState, type InputHTMLAttributes } from 'react';
import { Icon } from '@/components/ui/icon';

export function PasswordInput({ className = '', wrapperClassName = '', label, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string; wrapperClassName?: string }) {
  const [visible, setVisible] = useState(false);
  return <span className={`relative block ${wrapperClassName}`}>
    <input {...props} type={visible ? 'text' : 'password'} aria-label={props['aria-label'] ?? label} className={`${className} pr-12`} />
    <button type="button" onClick={() => setVisible((value) => !value)} aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible}
      className="absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
      <Icon name={visible ? 'eye-off' : 'eye'} size={18} />
    </button>
  </span>;
}
