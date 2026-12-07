export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const PASSWORD_MIN_CATEGORIES = 3;

export interface PasswordPolicyEvaluation {
  valid: boolean;
  minLengthOk: boolean;
  maxLengthOk: boolean;
  hasUppercase: boolean;
  hasLowercase: boolean;
  hasDigit: boolean;
  hasSpecial: boolean;
  matchedCategories: number;
  categoriesOk: boolean;
  error: string | null;
}

export function evaluatePasswordPolicy(password: string): PasswordPolicyEvaluation {
  const minLengthOk = password.length >= PASSWORD_MIN_LENGTH;
  const maxLengthOk = password.length <= PASSWORD_MAX_LENGTH;
  const hasUppercase = /\p{Lu}/u.test(password);
  const hasLowercase = /\p{Ll}/u.test(password);
  const hasDigit = /[0-9]/.test(password);
  const hasSpecial = /[^\p{L}\p{N}\s]/u.test(password);

  const matchedCategories =
    (hasUppercase ? 1 : 0) +
    (hasLowercase ? 1 : 0) +
    (hasDigit ? 1 : 0) +
    (hasSpecial ? 1 : 0);

  const categoriesOk = matchedCategories >= PASSWORD_MIN_CATEGORIES;
  const valid = minLengthOk && maxLengthOk && categoriesOk;

  let error: string | null = null;
  if (!minLengthOk) {
    error = `Das Passwort muss mindestens ${PASSWORD_MIN_LENGTH} Zeichen lang sein.`;
  } else if (!maxLengthOk) {
    error = `Das Passwort darf höchstens ${PASSWORD_MAX_LENGTH} Zeichen lang sein.`;
  } else if (!categoriesOk) {
    error =
      'Das Passwort muss mindestens 3 der 4 Kriterien erfüllen: Großbuchstaben, Kleinbuchstaben, Zahlen und Sonderzeichen.';
  }

  return {
    valid,
    minLengthOk,
    maxLengthOk,
    hasUppercase,
    hasLowercase,
    hasDigit,
    hasSpecial,
    matchedCategories,
    categoriesOk,
    error,
  };
}

export const PASSWORD_POLICY_SUMMARY =
  'Mind. 8 Zeichen sowie mind. 3 von 4: Großbuchstaben, Kleinbuchstaben, Zahlen, Sonderzeichen.';
