import { describe, expect, it } from 'vitest';
import { checklistDateForShift } from '@/lib/format';

describe('data operacional do 2º turno', () => {
  it('mantém horários da madrugada até 03:59 no dia em que o turno começou', () => {
    expect(checklistDateForShift('2026-12-17', '00:00', 'SECOND')).toBe('2026-12-16');
    expect(checklistDateForShift('2026-12-17', '01:00', 'SECOND')).toBe('2026-12-16');
    expect(checklistDateForShift('2026-12-17', '03:59', 'SECOND')).toBe('2026-12-16');
  });

  it('inicia o novo dia operacional às 04:00 e não altera o 1º turno', () => {
    expect(checklistDateForShift('2026-12-17', '04:00', 'SECOND')).toBe('2026-12-17');
    expect(checklistDateForShift('2026-12-17', '01:00', 'FIRST')).toBe('2026-12-17');
  });
});
