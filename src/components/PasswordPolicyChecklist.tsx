import React from 'react';
import { Check, Circle } from 'lucide-react';
import { evaluatePasswordPolicy, PASSWORD_MIN_CATEGORIES, PASSWORD_MIN_LENGTH } from '../lib/passwordPolicy.ts';

interface PasswordPolicyChecklistProps {
  password: string;
  compact?: boolean;
}

export function PasswordPolicyChecklist({ password, compact = false }: PasswordPolicyChecklistProps) {
  const res = evaluatePasswordPolicy(password);
  const hasInput = password.length > 0;

  const categories = [
    { key: 'upper', label: 'Großbuchstabe (A–Z)', ok: res.hasUppercase },
    { key: 'lower', label: 'Kleinbuchstabe (a–z)', ok: res.hasLowercase },
    { key: 'digit', label: 'Zahl (0–9)', ok: res.hasDigit },
    { key: 'special', label: 'Sonderzeichen (!@#…)', ok: res.hasSpecial },
  ];

  return (
    <div
      className={`rounded-lg border border-slate-200 dark:border-slate-800 bg-[#F8F9FB] dark:bg-[#111318] ${
        compact ? 'px-3 py-2 text-[11px]' : 'px-3.5 py-2.5 text-xs'
      } space-y-1.5`}
    >
      <div className="flex items-center justify-between gap-2">
        <div
          className={`flex items-center gap-1.5 font-medium ${
            res.minLengthOk
              ? 'text-emerald-700 dark:text-emerald-400'
              : hasInput
                ? 'text-slate-700 dark:text-slate-300'
                : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {res.minLengthOk ? (
            <Check className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Circle className="w-3 h-3 shrink-0 opacity-60" />
          )}
          <span>Mindestens {PASSWORD_MIN_LENGTH} Zeichen</span>
        </div>
        <span
          className={`font-mono tabular-nums text-[11px] font-medium ${
            res.categoriesOk
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {res.matchedCategories}/{PASSWORD_MIN_CATEGORIES} Kategorien
        </span>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-0.5">
        {categories.map((cat) => (
          <div
            key={cat.key}
            className={`flex items-center gap-1.5 ${
              cat.ok
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {cat.ok ? (
              <Check className="w-3 h-3 shrink-0" />
            ) : (
              <Circle className="w-2.5 h-2.5 shrink-0 opacity-50" />
            )}
            <span className="truncate">{cat.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
