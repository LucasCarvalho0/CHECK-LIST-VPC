import type { Shift } from '@/types';

export interface ShiftConfig {
  shift: Shift;
  label: string;
  leaderVPC: string;
  inspectors: string[];
}

export const SHIFT_CONFIGS: Record<Shift, ShiftConfig> = {
  FIRST: {
    shift: 'FIRST',
    label: '1º Turno',
    leaderVPC: 'Washington Wallace',
    inspectors: ['Márcio Luiz', 'Tássio de Almeida'],
  },
  SECOND: {
    shift: 'SECOND',
    label: '2º Turno',
    leaderVPC: 'Janaína Mendes',
    inspectors: ['José Augusto', 'Júlio Carvalho'],
  },
};

export const ALL_LEADERS = [
  { name: 'Janaína Mendes', shift: 'SECOND' as Shift, label: 'Janaína Mendes (2º Turno)' },
  { name: 'Washington Wallace', shift: 'FIRST' as Shift, label: 'Washington Wallace (1º Turno)' },
] as const;

export const ALL_INSPECTORS = [
  { name: 'José Augusto', shift: 'SECOND' as Shift, label: 'José Augusto (2º Turno)' },
  { name: 'Júlio Carvalho', shift: 'SECOND' as Shift, label: 'Júlio Carvalho (2º Turno)' },
  { name: 'Márcio Luiz', shift: 'FIRST' as Shift, label: 'Márcio Luiz (1º Turno)' },
  { name: 'Tássio de Almeida', shift: 'FIRST' as Shift, label: 'Tássio de Almeida (1º Turno)' },
] as const;

/** Detects the shift associated with the signed-in user. */
export function detectUserShift(user?: { username?: string; name?: string; shift?: Shift | null } | null): Shift | null {
  if (!user) return null;
  if (user.shift === 'FIRST' || user.shift === 'SECOND') return user.shift;

  const uname = (user.username || '').toLowerCase();
  const name = (user.name || '').toLowerCase();
  if (
    uname === 'washington' || name.includes('washington') || uname === '503175' ||
    uname === 'marcio' || name.includes('marcio') || name.includes('márcio') ||
    uname === '504033' || uname === 'tassio' || uname === 'tássio' || name.includes('tassio') || name.includes('tássio')
  ) return 'FIRST';

  if (
    uname === '116221' || uname === '499277' || uname === '501425' || uname === 'augusto' || uname === 'julio' ||
    name.includes('augusto') || name.includes('júlio') || name.includes('julio') || name.includes('lucas') ||
    name.includes('janaína') || name.includes('janaina')
  ) return 'SECOND';

  return null;
}

/** Returns the inspector associated with the signed-in operator, if known. */
export function detectDefaultInspector(user?: { username?: string; name?: string } | null): string {
  if (!user) return '';
  const uname = (user.username || '').toLowerCase();
  const name = (user.name || '').toLowerCase();

  if (uname === '503175' || uname === 'marcio' || name.includes('marcio') || name.includes('márcio')) return 'Márcio Luiz';
  if (uname === '504033' || uname === 'tassio' || name.includes('tassio') || name.includes('tássio')) return 'Tássio de Almeida';
  if (uname === '499277' || uname === 'augusto' || name.includes('augusto')) return 'José Augusto';
  if (uname === '501425' || uname === 'julio' || name.includes('julio') || name.includes('júlio')) return 'Júlio Carvalho';
  return '';
}

/** Resolves shift restrictions for reports and dashboards. */
export function resolveEffectiveShift(
  user?: { role?: string; username?: string; name?: string; shift?: Shift | null } | null,
  requestedShift?: Shift | ''
): Shift | undefined {
  if (!user) return requestedShift || undefined;
  const userShift = detectUserShift(user);
  if (user.role === 'OPERATOR' && userShift) return userShift;
  if (requestedShift) return requestedShift;
  return userShift || undefined;
}
