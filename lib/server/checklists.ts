import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { HttpError } from './http';
import type { AuthUser } from './auth';
import { ALL_ITEMS, ITEM_INDEX, normalizeChassis } from '@/lib/shared/catalog';
import { validateForFinalize } from '@/lib/shared/rules';
import { flagsForVehicleVersion, isVehicleVersion } from '@/lib/shared/vehicle-version';
import type { CreateChecklistDto, ListChecklistsDto, UpdateChecklistDto } from './schemas';
import { emptyToNull, fromDate, nowInTz, serializeChecklist, toDateOnly, toRuleInput } from './mapper';

const include = { responses: true } as const;
const TEXT_FIELDS = [
  'vehicleVersion', 'inspectorQA', 'leaderVPC', 'bpc', 'firmwareVersion', 'canbusVersion', 'nonConformityDescription',
  'repairObservation', 'repairInspectorQA', 'repairLeaderVPC',
] as const;

/** Respostas padrão para veículos PCD (sem multimídia). */
const PCD_DEFAULTS: Record<string, 'OK' | 'NA'> = {
  VIS_01: 'OK', VIS_02: 'OK', VIS_03: 'OK', VIS_04: 'OK',
  VIS_05: 'OK', VIS_06: 'OK', VIS_07: 'OK', VIS_08: 'OK',
  VIS_09: 'OK', VIS_10: 'OK', VIS_11: 'OK', VIS_12: 'OK',
  FUN_01: 'NA', FUN_02: 'NA', FUN_03: 'NA',
  FUN_04: 'OK', FUN_05: 'OK', // ausência de folgas e painel sem avarias: OK
  FUN_06: 'NA', FUN_07: 'NA', FUN_08: 'NA', FUN_09: 'NA',
  SOF_01: 'NA', SOF_02: 'NA', SOF_03: 'NA',
  ADE_01: 'NA', ADE_02: 'NA', ADE_03: 'NA', ADE_04: 'NA',
  AUD_01: 'OK', AUD_02: 'OK',
};

// ---------- criação ----------
export async function createChecklist(dto: CreateChecklistDto, user: AuthUser) {
  const now = nowInTz();
  const date = dto.checklistDate ?? now.date;
  const chassis = normalizeChassis(dto.chassis);
  const selectedVersion = isVehicleVersion(dto.vehicleVersion) ? dto.vehicleVersion : null;
  const versionFlags = selectedVersion ? flagsForVehicleVersion(selectedVersion) : {
    isPCD: dto.isPCD ?? false, isL1: dto.isL1 ?? false, isL2: dto.isL2 ?? false, isL3: dto.isL3 ?? false,
  };
  const isPcd = selectedVersion ? selectedVersion === 'PCD' : versionFlags.isPCD;

  const existing = await prisma.checklist.findMany({
    where: { chassis, checklistDate: toDateOnly(date), deletedAt: null, status: { not: 'CANCELED' } },
    select: { id: true, status: true, checklistDate: true, checklistTime: true, shift: true, inspectorQA: true },
    orderBy: [{ checklistDate: 'desc' }, { checklistTime: 'desc' }],
  });
  if (existing.length) {
    throw new HttpError(409, 'Este chassi já possui checklist cadastrado nesta data.', {
      code: 'DUPLICATE', existing: existing.map((row) => ({ ...row, checklistDate: fromDate(row.checklistDate) })),
    });
  }

  const created = await prisma.$transaction(async (tx) => {
    // pg_advisory_xact_lock returns PostgreSQL's `void` type. Cast it so
    // Prisma can deserialize the raw query result while retaining the lock.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${chassis}))::text`;
    const concurrentDuplicate = await tx.checklist.findFirst({
      where: { chassis, checklistDate: toDateOnly(date), deletedAt: null, status: { not: 'CANCELED' } },
    });
    if (concurrentDuplicate) {
      const existing = await tx.checklist.findMany({
        where: { chassis, checklistDate: toDateOnly(date), deletedAt: null, status: { not: 'CANCELED' } },
        select: { id: true, status: true, checklistDate: true, checklistTime: true, shift: true, inspectorQA: true },
        orderBy: [{ checklistDate: 'desc' }, { checklistTime: 'desc' }],
      });
      throw new HttpError(409, 'Este chassi já possui checklist cadastrado nesta data.', {
        code: 'DUPLICATE', existing: existing.map((row) => ({ ...row, checklistDate: fromDate(row.checklistDate) })),
      });
    }
    const cl = await tx.checklist.create({
      data: {
        chassis,
        checklistDate: toDateOnly(date),
        checklistTime: dto.checklistTime ?? now.time,
        shift: dto.shift ?? null,
        vehicleVersion: emptyToNull(selectedVersion ?? dto.vehicleVersion) ?? null,
        inspectorQA: emptyToNull(dto.inspectorQA) ?? null,
        leaderVPC: emptyToNull(dto.leaderVPC) ?? null,
        bpc: emptyToNull(dto.bpc) ?? null,
        ...versionFlags,
        firmwareVersion: isPcd ? 'N/A' : null,
        canbusVersion: isPcd ? 'N/A' : null,
        createdById: user.id,
        responses: {
          create: ALL_ITEMS.map((i) => ({
            itemCode: i.code,
            section: i.section,
            itemLabelSnapshot: i.label,
            response: (isPcd ? (PCD_DEFAULTS[i.code] ?? 'OK') : 'OK') as 'OK' | 'NOK' | 'NA' | 'UNANSWERED',
          })),
        },
      },
      include,
    });
    await tx.auditLog.create({ data: { checklistId: cl.id, userId: user.id, action: 'CREATE', changes: { chassis, date } } });
    return cl;
  });
  return serializeChecklist(created);
}

// ---------- consulta ----------
export async function getChecklist(id: string) {
  const cl = await prisma.checklist.findFirst({
    where: { id, deletedAt: null },
    include: {
      responses: true,
      auditLogs: {
        where: { action: 'CANCEL' },
        include: { user: { select: { name: true, username: true } } },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  });
  if (!cl) throw new HttpError(404, 'Checklist não encontrado.');
  return serializeChecklist(cl);
}

export function buildWhere(q: Partial<ListChecklistsDto>): Prisma.ChecklistWhereInput {
  const where: Prisma.ChecklistWhereInput = { deletedAt: null };
  if (q.search) where.chassis = { contains: q.search, mode: 'insensitive' };
  if (q.date) where.checklistDate = toDateOnly(q.date);
  else if (q.dateFrom || q.dateTo) {
    where.checklistDate = { ...(q.dateFrom && { gte: toDateOnly(q.dateFrom) }), ...(q.dateTo && { lte: toDateOnly(q.dateTo) }) };
  }
  if (q.shift) where.shift = q.shift;
  if (q.status) where.status = q.status;
  if (q.auditResult) where.auditResult = q.auditResult;
  if (q.version) {
    where.vehicleVersion = q.version;
  }
  if (q.inspectorQA) {
    const inspectorAliases: Record<string, string[]> = {
      'Márcio Luiz': ['Márcio Luiz', 'Márcio Luis', 'Marcio Luiz', 'Marcio Luis'],
      'Tássio de Almeida': ['Tássio de Almeida', 'Tassio de Almeida', 'Tácio de Almeida', 'Tacio de Almeida'],
    };
    const names = inspectorAliases[q.inspectorQA];
    if (names) {
      where.OR = names.map((name) => ({ inspectorQA: { contains: name, mode: 'insensitive' } }));
    } else {
      where.inspectorQA = { contains: q.inspectorQA, mode: 'insensitive' };
    }
  }
  if (q.leaderVPC) where.leaderVPC = { contains: q.leaderVPC, mode: 'insensitive' };
  if (q.bpc) where.bpc = { contains: q.bpc, mode: 'insensitive' };
  return where;
}

export async function listChecklists(q: ListChecklistsDto) {
  const where = buildWhere(q);
  const versionWhere = buildWhere({ ...q, version: undefined });
  const [total, rows, pcd, l1, l2, l3] = await prisma.$transaction([
    prisma.checklist.count({ where }),
    prisma.checklist.findMany({
      where,
      orderBy: [{ checklistDate: q.order }, { checklistTime: q.order }, { chassis: 'asc' }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: { responses: { where: { response: 'NOK' }, select: { itemCode: true } } },
    }),
    prisma.checklist.count({ where: { ...versionWhere, vehicleVersion: 'PCD' } }),
    prisma.checklist.count({ where: { ...versionWhere, vehicleVersion: 'L1' } }),
    prisma.checklist.count({ where: { ...versionWhere, vehicleVersion: 'L2' } }),
    prisma.checklist.count({ where: { ...versionWhere, vehicleVersion: 'L3' } }),
  ]);
  return {
    data: rows.map(({ responses, ...c }) => ({ ...c, checklistDate: fromDate(c.checklistDate), repairDate: fromDate(c.repairDate), nokCount: responses.length })),
    meta: { page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)), versionCounts: { PCD: pcd, L1: l1, L2: l2, L3: l3 } },
  };
}

export async function searchByChassis(chassis: string) {
  const rows = await prisma.checklist.findMany({
    where: { chassis: normalizeChassis(chassis), deletedAt: null },
    orderBy: [{ checklistDate: 'desc' }, { checklistTime: 'desc' }],
    take: 50,
  });
  return rows.map((c) => ({ ...c, checklistDate: fromDate(c.checklistDate), repairDate: fromDate(c.repairDate) }));
}

// ---------- permissões ----------
function assertCanEdit(status: string, user: AuthUser) {
  if (user.role === 'VIEWER') throw new HttpError(403, 'Perfil de consulta não pode editar checklists.');
  if (status === 'CANCELED') throw new HttpError(403, 'Checklist cancelado não pode ser alterado.');
  if (status === 'FINALIZED' && user.role !== 'ADMIN') throw new HttpError(403, 'Checklist finalizado só pode ser corrigido por um administrador.');
}
const STALE = () => new HttpError(409, 'Este checklist foi alterado em outra sessão. Recarregue antes de continuar.', { code: 'STALE' });

// ---------- atualização ----------
export async function updateChecklist(id: string, dto: UpdateChecklistDto, user: AuthUser) {
  const current = await prisma.checklist.findFirst({ where: { id, deletedAt: null }, include });
  if (!current) throw new HttpError(404, 'Checklist não encontrado.');
  assertCanEdit(current.status, user);

  if (dto.baseUpdatedAt && new Date(dto.baseUpdatedAt).getTime() !== current.updatedAt.getTime()) throw STALE();

  const data: Prisma.ChecklistUpdateManyMutationInput = {};
  for (const f of TEXT_FIELDS) if (dto[f] !== undefined) (data as any)[f] = emptyToNull(dto[f]);
  if (dto.isPCD !== undefined) (data as any).isPCD = dto.isPCD ?? false;
  if (dto.isL1 !== undefined) (data as any).isL1 = dto.isL1 ?? false;
  if (dto.isL2 !== undefined) (data as any).isL2 = dto.isL2 ?? false;
  if (dto.isL3 !== undefined) (data as any).isL3 = dto.isL3 ?? false;
  const versionFlagsTouched = ['isPCD', 'isL1', 'isL2', 'isL3'].some((field) => (dto as any)[field] !== undefined);
  if (isVehicleVersion(dto.vehicleVersion)) {
    Object.assign(data, flagsForVehicleVersion(dto.vehicleVersion));
  } else if (versionFlagsTouched) {
    const nextFlags = {
      isPCD: dto.isPCD ?? current.isPCD,
      isL1: dto.isL1 ?? current.isL1,
      isL2: dto.isL2 ?? current.isL2,
      isL3: dto.isL3 ?? current.isL3,
    };
    const selectedVersions = Object.entries(nextFlags).filter(([, selected]) => selected).map(([flag]) => ({
      isPCD: 'PCD', isL1: 'L1', isL2: 'L2', isL3: 'L3',
    }[flag]));
    if (selectedVersions.length !== 1) throw new HttpError(400, 'Selecione exatamente uma versão: PCD, L1, L2 ou L3.');
    const selectedVersion = selectedVersions[0] as 'PCD' | 'L1' | 'L2' | 'L3';
    data.vehicleVersion = selectedVersion;
    Object.assign(data, flagsForVehicleVersion(selectedVersion));
  }
  if (dto.chassis !== undefined) {
    if (!dto.chassis) throw new HttpError(400, 'O chassi não pode ficar vazio.');
    data.chassis = dto.chassis;
  }
  if (dto.checklistDate !== undefined) data.checklistDate = toDateOnly(dto.checklistDate);
  if (dto.checklistTime !== undefined) data.checklistTime = dto.checklistTime;
  if (dto.shift !== undefined) data.shift = dto.shift;
  if (dto.auditResult !== undefined) data.auditResult = dto.auditResult;
  if (dto.repairStatus !== undefined) data.repairStatus = dto.repairStatus;
  if (dto.repairDate !== undefined) data.repairDate = dto.repairDate ? toDateOnly(dto.repairDate) : null;
  if (dto.repairTime !== undefined) data.repairTime = dto.repairTime;

  for (const it of dto.items ?? []) {
    const def = ITEM_INDEX[it.itemCode];
    if (!def) throw new HttpError(400, `Item desconhecido: ${it.itemCode}`);
    if (it.response === 'NA' && !def.allowNA) throw new HttpError(400, `NA não é permitido no item ${it.itemCode}.`);
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (dto.chassis !== undefined) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${dto.chassis}))::text`;
      const duplicate = await tx.checklist.findFirst({
        where: {
          chassis: dto.chassis,
          checklistDate: dto.checklistDate ? toDateOnly(dto.checklistDate) : current.checklistDate,
          deletedAt: null,
          status: { not: 'CANCELED' },
          id: { not: id },
        },
        select: { id: true, status: true, checklistDate: true, checklistTime: true, shift: true, inspectorQA: true },
      });
      if (duplicate) throw new HttpError(409, 'Este chassi já possui checklist cadastrado nesta data.', {
        code: 'DUPLICATE', existing: [{ ...duplicate, checklistDate: fromDate(duplicate.checklistDate) }],
      });
    }
    // Trava otimista: só atualiza se ninguém alterou o registro desde a leitura.
    const res = await tx.checklist.updateMany({ where: { id, updatedAt: current.updatedAt }, data: { ...data, updatedAt: new Date() } });
    if (res.count === 0) throw STALE();

    // Upsert por item: atualizar um campo nunca apaga as outras respostas.
    for (const it of dto.items ?? []) {
      const def = ITEM_INDEX[it.itemCode];
      await tx.checklistItemResponse.upsert({
        where: { checklistId_itemCode: { checklistId: id, itemCode: it.itemCode } },
        create: {
          checklistId: id, itemCode: it.itemCode, section: def.section, itemLabelSnapshot: def.label,
          response: it.response ?? 'UNANSWERED', observation: emptyToNull(it.observation) ?? null,
        },
        update: {
          ...(it.response !== undefined && { response: it.response }),
          ...(it.observation !== undefined && { observation: emptyToNull(it.observation) }),
        },
      });
    }
    const after = await tx.checklist.findUniqueOrThrow({ where: { id }, include });

    if (current.status === 'FINALIZED') {
      const changes = diff(serializeChecklist(current), serializeChecklist(after));
      await tx.auditLog.create({ data: { checklistId: id, userId: user.id, action: 'CORRECTION', changes: changes as Prisma.InputJsonValue } });
    }
    return after;
  });
  return serializeChecklist(updated);
}

function diff(before: any, after: any) {
  const out: Record<string, { de: unknown; para: unknown }> = {};
  const skip = new Set(['updatedAt', 'responses', 'createdAt']);
  for (const k of Object.keys(after)) {
    if (skip.has(k)) continue;
    const a = before[k] instanceof Date ? before[k].toISOString() : before[k];
    const b = after[k] instanceof Date ? after[k].toISOString() : after[k];
    if (a !== b) out[k] = { de: a, para: b };
  }
  for (const r of after.responses) {
    const p = before.responses.find((x: any) => x.itemCode === r.itemCode);
    if (!p || p.response !== r.response) out[r.itemCode] = { de: p?.response ?? null, para: r.response };
    if (p && p.observation !== r.observation) out[`${r.itemCode}.obs`] = { de: p.observation, para: r.observation };
  }
  return out;
}

// ---------- finalizar / cancelar ----------
export async function finalizeChecklist(id: string, user: AuthUser) {
  if (user.role === 'VIEWER') throw new HttpError(403, 'Perfil de consulta não pode finalizar checklists.');
  const cl = await getChecklist(id);
  if (cl.status !== 'IN_PROGRESS') throw new HttpError(400, 'Somente checklists em preenchimento podem ser finalizados.');
  const { checklist, responses } = toRuleInput(cl);
  const errors = validateForFinalize(checklist, responses);
  if (errors.length) throw new HttpError(422, 'Checklist incompleto: há campos pendentes.', { errors });

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.checklist.update({ where: { id }, data: { status: 'FINALIZED', finalizedAt: new Date() }, include });
    await tx.auditLog.create({ data: { checklistId: id, userId: user.id, action: 'FINALIZE', changes: { auditResult: u.auditResult } } });
    return u;
  });
  return serializeChecklist(updated);
}

export async function cancelChecklist(id: string, reason: string, user: AuthUser) {
  const cl = await getChecklist(id);
  if (cl.status === 'CANCELED') throw new HttpError(400, 'Checklist já está cancelado.');
  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.checklist.update({ where: { id }, data: { status: 'CANCELED', canceledAt: new Date(), cancelReason: reason }, include });
    await tx.auditLog.create({ data: { checklistId: id, userId: user.id, action: 'CANCEL', changes: { reason, statusAnterior: cl.status } } });
    return u;
  });
  return serializeChecklist({
    ...updated,
    canceledByName: user.name,
    canceledByUsername: user.username,
  });
}

export function checklistHistory(id: string) {
  return prisma.auditLog.findMany({
    where: { checklistId: id }, orderBy: { createdAt: 'desc' },
    include: { user: { select: { name: true, username: true } } },
  });
}
