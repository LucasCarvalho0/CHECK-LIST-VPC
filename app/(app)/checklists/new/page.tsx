'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { api, ApiError } from '@/services/api';
import { useAuth } from '@/hooks/useAuth';
import { checklistDateForShift, nowLocalTime, todayLocal, statusLabel, shiftLabel, brDate } from '@/lib/format';
import { Alert, Btn, Card } from '@/components/ui';
import VehicleFields, { VehicleValues } from '@/components/checklist/VehicleFields';
import { detectUserShift, detectDefaultInspector, SHIFT_CONFIGS } from '@/lib/shared/shifts';
import type { Status } from '@/types';

interface Existing {
  id: string; status: Status; checklistDate: string; checklistTime: string;
  shift: 'FIRST' | 'SECOND' | null; inspectorQA: string | null;
}

export default function NewChecklist() {
  const router = useRouter();
  const { user } = useAuth();
  const [v, setV] = useState<VehicleValues>(() => {
    const userShift = detectUserShift(user);
    const nowTime = nowLocalTime();
    const date = checklistDateForShift(todayLocal(), nowTime, userShift || '');
    const defaultInsp = detectDefaultInspector(user);
    const defaultLeader = userShift ? SHIFT_CONFIGS[userShift].leaderVPC : '';

    return {
      chassis: '', vehicleVersion: '', checklistDate: date, checklistTime: nowTime,
      shift: userShift || '',
      inspectorQA: defaultInsp || (userShift ? SHIFT_CONFIGS[userShift].inspectors[0] : ''),
      leaderVPC: defaultLeader, bpc: '', isPCD: false, isL1: false, isL2: false, isL3: false,
    };
  });

  useEffect(() => {
    if (user && !v.shift) {
      const userShift = detectUserShift(user);
      const defaultInsp = detectDefaultInspector(user);
      const defaultLeader = userShift ? SHIFT_CONFIGS[userShift].leaderVPC : '';
      setV((prev) => ({
        ...prev,
        shift: prev.shift || userShift || '',
        checklistDate: prev.shift ? prev.checklistDate : checklistDateForShift(prev.checklistDate, prev.checklistTime, userShift || ''),
        inspectorQA: prev.inspectorQA || defaultInsp || (userShift ? SHIFT_CONFIGS[userShift].inspectors[0] : ''),
        leaderVPC: prev.leaderVPC || defaultLeader,
      }));
    }
  }, [user]);

  const [error, setError] = useState<string | null>(null);
  const [dups, setDups] = useState<Existing[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);

  if (user?.role === 'VIEWER') return <div className="p-6"><Alert type="err">Seu perfil é somente consulta.</Alert></div>;

  async function checkScannedChassis() {
    if (!v.chassis) return;
    setChecking(true);
    setError(null);
    try {
      const rows = await api.get<Existing[]>(`/checklists/search/chassis/${encodeURIComponent(v.chassis)}`);
      const sameDay = rows.filter((row) => row.checklistDate === v.checklistDate && row.status !== 'CANCELED');
      if (sameDay.length) setDups(sameDay);
      else document.getElementById('f-vehicleVersion')?.focus();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Não foi possível verificar este chassi.');
    } finally {
      setChecking(false);
    }
  }

  async function start() {
    if (!v.chassis) { setError('Leia ou digite o chassi para iniciar.'); document.getElementById('f-chassis')?.focus(); return; }
    setBusy(true); setError(null);
    try {
      const c = await api.post<{ id: string }>('/checklists', { ...v, shift: v.shift || undefined });
      router.push(`/checklists/${c.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.body?.code === 'DUPLICATE') setDups(e.body.existing);
      else setError(e instanceof ApiError ? e.message : 'Erro ao criar o checklist.');
    } finally { setBusy(false); }
  }

  return (
    <div className="mx-auto max-w-3xl p-4 md:p-6">
      <h1 className="mb-1 text-xl font-bold">Novo Checklist</h1>
      <p className="mb-4 text-sm text-slate-500">Leia o código de barras do chassi com o scanner (o cursor já está no campo). O restante do checklist é salvo automaticamente.</p>
      <Card>
        <VehicleFields values={v} onChange={(k, val) => {
          setDups(null);
          setV((s) => {
            const next = { ...s, [k]: val };
            if (k === 'shift' && val === 'SECOND' && s.checklistDate === todayLocal()) {
              next.checklistDate = checklistDateForShift(s.checklistDate, s.checklistTime, 'SECOND');
            }
            return next;
          });
        }} autoFocusChassis
          onChassisEnter={checkScannedChassis} />
        {checking && <p className="mt-3 text-sm text-slate-500">Verificando chassi...</p>}
        {error && <div className="mt-4"><Alert type="err">{error}</Alert></div>}
        <div className="mt-4 flex justify-end gap-2">
          <Link href="/checklists" className="rounded border border-slate-300 bg-white px-3 py-2 text-sm">Cancelar</Link>
          <Btn variant="primary" disabled={busy || checking || !!dups} onClick={start}>{busy ? 'Criando...' : 'Iniciar checklist'}</Btn>
        </div>
      </Card>

      {dups && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-labelledby="duplicate-title">
          <div className="relative w-full max-w-lg rounded-lg bg-white p-6 shadow-xl">
            <button type="button" onClick={() => setDups(null)} aria-label="Fechar aviso de chassi duplicado"
              className="absolute right-3 top-3 rounded p-2 text-2xl leading-none text-slate-500 hover:bg-slate-100 hover:text-slate-900">×</button>
            <h2 id="duplicate-title" className="pr-8 text-lg font-bold text-red-800">Este veículo já tem checklist nesta data</h2>
            <p className="mt-1 text-sm text-slate-600">O chassi <span className="font-mono font-semibold">{v.chassis}</span> já tem registro em {brDate(v.checklistDate)}. Registros de outros dias não impedem uma nova passagem.</p>
            <ul className="mt-4 space-y-3">
              {dups.map((d) => (
                <li key={d.id} className="rounded border border-slate-200 bg-slate-50 p-3 text-sm">
                  <p><strong>Data:</strong> {brDate(d.checklistDate)} &nbsp; <strong>Horário:</strong> {d.checklistTime}</p>
                  <p className="mt-1"><strong>Turno:</strong> {shiftLabel(d.shift)} &nbsp; <strong>Inspetor:</strong> {d.inspectorQA || 'Não informado'}</p>
                  <p className="mt-1"><strong>Status:</strong> {statusLabel[d.status]}</p>
                  <Link className="mt-2 inline-block text-blue-700 underline" href={`/checklists/${d.id}`}>Abrir checklist existente</Link>
                </li>
              ))}
            </ul>
            <div className="mt-5 flex justify-end">
              <Btn onClick={() => setDups(null)}>Fechar</Btn>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
