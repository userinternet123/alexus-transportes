/**
 * INCIDENTES Y MULTAS: accidentes, multas, robos y daños, con responsable, costo, seguro y descuento al piloto.
 * Se pueden abrir desde un caso (lo que reportó el piloto en la app, con sus fotos). Una multa de un viaje puede
 * cargarse como gasto de ese viaje o ligarse al gasto que ya existe, para no contarla dos veces.
 * Lógica de cálculo en incidentes.logica.ts.
 */
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import { Ctx } from '../../common/auth/tipos';
import { conflicto, noEncontrado, reglaNegocio } from '../../common/errors';
import { evidenciaSalida, ligarEvidencias } from '../../common/evidencias';
import { hoyGuatemala } from '../../common/fecha';
import { D, Decimal, r2, suma } from '../../common/money';
import { ParametrosService } from '../../common/parametros/parametros.service';
import { validar } from '../../common/pipes/zod';
import { TallerService } from '../taller/taller.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { admiteCostos, siguienteNumero } from '../viajes/viajes.logica';
import {
  bloqueoCierre, costos, crearIncidenteZ, type Montos, editarIncidenteZ, errorIncidente, estadoIncidenteZ, estadoMulta, filtroIncidentesZ, indicadores, NOMBRE_TIPO, notaIncidenteZ, TRANSICIONES,
} from './incidentes.logica';
import { z } from 'zod';

const LOCK_NUMERO_INCIDENTE = 710_020;
const DIA = 86_400_000;
const ABIERTOS = ['ABIERTO', 'EN_TRAMITE'] as const;
const PILOTO = { select: { id: true, empleado: { select: { nombres: true, apellidos: true } } } } as const;
const nombrePiloto = (p: { empleado: { nombres: string; apellidos: string | null } } | null) => (p ? [p.empleado.nombres, p.empleado.apellidos].filter(Boolean).join(' ') : null);
const hoy = () => new Date(`${hoyGuatemala()}T00:00:00.000Z`);
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const filtroIndicadoresZ = z.object({ dias: z.coerce.number().int().min(7).max(730).default(180) });

type ConRelaciones = Awaited<ReturnType<IncidentesService['cargarCompleto']>>;

@Injectable()
export class IncidentesService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly parametros: ParametrosService, private readonly taller: TallerService) {}

  private sucursal(ctx: Ctx) {
    if (!ctx.sucursalId) throw reglaNegocio('SUCURSAL_REQUERIDA', 'Elija la sede de trabajo');
    return ctx.sucursalId;
  }

  private cargarCompleto(db: Tx | PrismaService, where: { id: number; sucursalId: number }) {
    return db.incidente.findFirst({
      where,
      include: {
        cabezal: { select: { id: true, codigo: true, placa: true } }, remolque: { select: { id: true, codigo: true } }, piloto: PILOTO,
        viaje: { select: { id: true, numero: true, estado: true, origen: true, destino: true } }, caso: { select: { id: true, numero: true, estado: true, evidencias: { include: { archivo: { select: { mime: true, nombre: true } } }, orderBy: { creadoEn: 'asc' } } } },
        ordenTrabajo: { select: { id: true, numero: true, estado: true, total: true } }, costoViaje: { select: { id: true, monto: true } }, creadoPor: { select: { nombre: true } },
        notas: { include: { usuario: { select: { nombre: true } } }, orderBy: { creadoEn: 'asc' } },
        evidencias: { include: { archivo: { select: { mime: true, nombre: true } } }, orderBy: { creadoEn: 'asc' } },
      },
    });
  }

  private salida(i: NonNullable<ConRelaciones>, avisarDias: number, h: Date) {
    const c = costos({ ...i, costoTaller: i.ordenTrabajo && i.ordenTrabajo.estado !== 'ANULADA' ? i.ordenTrabajo.total : 0 });
    return {
      id: i.id, numero: i.numero, tipo: i.tipo, tipoNombre: NOMBRE_TIPO[i.tipo], estado: i.estado, gravedad: i.gravedad, fecha: i.fecha, lugar: i.lugar, latitud: i.latitud, longitud: i.longitud,
      descripcion: i.descripcion, responsable: i.responsable,
      cabezal: i.cabezal, remolque: i.remolque, piloto: i.piloto ? { id: i.piloto.id, nombre: nombrePiloto(i.piloto) } : null, viaje: i.viaje, caso: i.caso ? { id: i.caso.id, numero: i.caso.numero, estado: i.caso.estado } : null,
      ordenTrabajo: i.ordenTrabajo, costoViaje: i.costoViaje,
      multa: { autoridad: i.autoridad, boleta: i.boleta, monto: i.montoMulta, fechaLimitePago: ymd(i.fechaLimitePago), pagadaEn: ymd(i.pagadaEn), pagadaPor: i.pagadaPor, ...estadoMulta(i, h, avisarDias) },
      seguro: { aseguradora: i.aseguradora, numeroReclamo: i.numeroReclamo, deducible: i.deducible, estado: i.estadoReclamo, recuperado: i.montoRecuperado },
      costoDanos: i.costoDanos, descuentoPiloto: i.descuentoPiloto, cuotasDescuento: i.cuotasDescuento, descontado: i.descontado, descuentoAplicadoEn: ymd(i.descuentoAplicadoEn), costos: c,
      resolucion: i.resolucion, motivoAnulacion: i.motivoAnulacion, cerradoEn: i.cerradoEn, creadoPor: i.creadoPor.nombre, creadoEn: i.creadoEn,
      evidencias: [...i.evidencias, ...(i.caso?.evidencias ?? [])].map(evidenciaSalida),
      notas: i.notas.map((n) => ({ id: n.id, texto: n.texto, cambio: n.cambio, usuario: n.usuario.nombre, fecha: n.creadoEn })),
    };
  }

  // ─────────────────────────────── Consultas ───────────────────────────────

  async listar(ctx: Ctx, q: unknown) {
    const f = validar(filtroIncidentesZ, q);
    const sucursalId = this.sucursal(ctx);
    const h = hoy();
    const avisar = await this.parametros.numero('incidentes.avisar_multa_dias');
    const where: Record<string, unknown> = { sucursalId, ...(f.tipo ? { tipo: f.tipo } : {}), ...(f.pilotoId ? { pilotoId: f.pilotoId } : {}), ...(f.cabezalId ? { cabezalId: f.cabezalId } : {}) };
    if (f.vista === 'ABIERTOS') where.estado = { in: ABIERTOS };
    if (f.vista === 'MULTAS_PENDIENTES') Object.assign(where, { estado: { not: 'ANULADO' }, montoMulta: { gt: 0 }, pagadaEn: null });
    if (f.vista === 'RECLAMOS') Object.assign(where, { estado: { not: 'ANULADO' }, estadoReclamo: { in: ['EN_TRAMITE', 'APROBADO'] } });
    if (f.vista === 'DESCUENTOS') Object.assign(where, { estado: { not: 'ANULADO' }, descuentoPiloto: { gt: 0 }, descuentoAplicadoEn: null });
    if (f.vista === 'CERRADOS') where.estado = 'CERRADO';
    if (f.vista === 'ANULADOS') where.estado = 'ANULADO';
    if (f.q) where.OR = [{ numero: { contains: f.q, mode: 'insensitive' } }, { descripcion: { contains: f.q, mode: 'insensitive' } }, { boleta: { contains: f.q, mode: 'insensitive' } }, { lugar: { contains: f.q, mode: 'insensitive' } }, { cabezal: { codigo: { contains: f.q, mode: 'insensitive' } } }];
    const filas = await this.prisma.incidente.findMany({
      where, take: f.limit, orderBy: f.vista === 'MULTAS_PENDIENTES' ? [{ fechaLimitePago: { sort: 'asc', nulls: 'last' } }] : [{ fecha: 'desc' }],
      include: { cabezal: { select: { codigo: true } }, remolque: { select: { codigo: true } }, piloto: PILOTO, viaje: { select: { numero: true } }, ordenTrabajo: { select: { estado: true, total: true } } },
    });
    return {
      data: filas.map((i) => ({
        id: i.id, numero: i.numero, tipo: i.tipo, tipoNombre: NOMBRE_TIPO[i.tipo], estado: i.estado, gravedad: i.gravedad, fecha: i.fecha, lugar: i.lugar, descripcion: i.descripcion, responsable: i.responsable,
        unidad: i.cabezal?.codigo ?? i.remolque?.codigo ?? null, piloto: nombrePiloto(i.piloto), viaje: i.viaje?.numero ?? null,
        multa: { monto: i.montoMulta, boleta: i.boleta, autoridad: i.autoridad, fechaLimitePago: ymd(i.fechaLimitePago), ...estadoMulta(i, h, avisar) },
        estadoReclamo: i.estadoReclamo, descuentoPendiente: D(i.descuentoPiloto).gt(0) && !i.descuentoAplicadoEn ? i.descuentoPiloto : null,
        costoNeto: costos({ ...i, costoTaller: i.ordenTrabajo && i.ordenTrabajo.estado !== 'ANULADA' ? i.ordenTrabajo.total : 0 }).costoNeto,
      })),
    };
  }

  async detalle(ctx: Ctx, id: number) {
    const i = await this.cargarCompleto(this.prisma, { id, sucursalId: this.sucursal(ctx) });
    if (!i) throw noEncontrado('Incidente', id);
    return { data: this.salida(i, await this.parametros.numero('incidentes.avisar_multa_dias'), hoy()) };
  }

  /** Por piloto, cabezal, tipo y autoridad en los últimos N días (sin anulados). */
  async indicadores(ctx: Ctx, q: unknown) {
    const { dias } = validar(filtroIndicadoresZ, q);
    const desde = new Date(Date.now() - dias * DIA);
    const filas = await this.prisma.incidente.findMany({
      where: { sucursalId: this.sucursal(ctx), estado: { not: 'ANULADO' }, fecha: { gte: desde } },
      include: { cabezal: { select: { codigo: true } }, piloto: PILOTO, ordenTrabajo: { select: { estado: true, total: true } } },
    });
    return {
      data: {
        dias, ...indicadores(filas.map((i) => ({
          tipo: i.tipo, pilotoId: i.pilotoId, piloto: nombrePiloto(i.piloto), cabezalId: i.cabezalId, cabezal: i.cabezal?.codigo ?? null, autoridad: i.autoridad, responsable: i.responsable, montoMulta: i.montoMulta,
          costoNeto: costos({ ...i, costoTaller: i.ordenTrabajo && i.ordenTrabajo.estado !== 'ANULADA' ? i.ordenTrabajo.total : 0 }).costoNeto,
        }))),
      },
    };
  }

  // ─────────────────────────────── Operaciones ───────────────────────────────

  /** Revisa que unidad, piloto, viaje y orden existan, y completa unidad y piloto desde el viaje si no vienen. */
  private async completar(tx: Tx, sucursalId: number, d: { cabezalId?: number | null; remolqueId?: number | null; pilotoId?: number | null; viajeId?: number | null; ordenTrabajoId?: number | null }) {
    const r = { cabezalId: d.cabezalId ?? null, remolqueId: d.remolqueId ?? null, pilotoId: d.pilotoId ?? null };
    if (d.viajeId) {
      const v = await tx.viaje.findFirst({ where: { id: d.viajeId, sucursalId }, select: { cabezalId: true, remolqueId: true, pilotoId: true } });
      if (!v) throw reglaNegocio('VIAJE_INVALIDO', 'Ese viaje no es de esta sede');
      r.cabezalId ??= v.cabezalId; r.remolqueId ??= v.remolqueId; r.pilotoId ??= v.pilotoId;
    }
    if (r.cabezalId && !(await tx.cabezal.count({ where: { id: r.cabezalId } }))) throw reglaNegocio('CABEZAL_INVALIDO', 'El cabezal no existe');
    if (r.remolqueId && !(await tx.remolque.count({ where: { id: r.remolqueId } }))) throw reglaNegocio('REMOLQUE_INVALIDO', 'El remolque no existe');
    if (r.pilotoId && !(await tx.piloto.count({ where: { id: r.pilotoId } }))) throw reglaNegocio('PILOTO_INVALIDO', 'El piloto no existe');
    if (d.ordenTrabajoId && !(await tx.ordenTrabajo.count({ where: { id: d.ordenTrabajoId, sucursalId } }))) throw reglaNegocio('ORDEN_INVALIDA', 'La orden de taller no es de esta sede');
    return r;
  }

  private async costoTaller(tx: Tx, ordenTrabajoId: number | null) {
    if (!ordenTrabajoId) return D(0);
    const o = await tx.ordenTrabajo.findUnique({ where: { id: ordenTrabajoId }, select: { total: true, estado: true } });
    return o && o.estado !== 'ANULADA' ? D(o.total) : D(0);
  }

  async crear(ctx: Ctx, body: unknown) {
    const d = validar(crearIncidenteZ, body);
    const sucursalId = this.sucursal(ctx);
    if (d.fecha.getTime() > Date.now() + 5 * 60_000) throw reglaNegocio('FECHA_FUTURA', 'La fecha del incidente no puede ser futura');
    const r = await this.prisma.enTransaccion(async (tx) => {
      // Desde un caso: completa lo que falte con lo que reportaron
      const caso = d.casoId ? await tx.caso.findFirst({ where: { id: d.casoId, sucursalId }, select: { id: true, cabezalId: true, remolqueId: true, viajeId: true, incidente: { select: { numero: true } } } }) : null;
      if (d.casoId && !caso) throw reglaNegocio('CASO_INVALIDO', 'Ese caso no es de esta sede');
      if (caso?.incidente) throw conflicto('CASO_CON_INCIDENTE', `Ese caso ya tiene el incidente ${caso.incidente.numero}`);
      const u = await this.completar(tx, sucursalId, { ...d, cabezalId: d.cabezalId ?? caso?.cabezalId, remolqueId: d.remolqueId ?? caso?.remolqueId, viajeId: d.viajeId ?? caso?.viajeId });
      const viajeId = d.viajeId ?? caso?.viajeId ?? null;
      const e = errorIncidente({ ...d, ...u, viajeId });
      if (e) throw reglaNegocio('INCIDENTE_INVALIDO', e);

      // La multa como gasto del viaje (para que no se cuente dos veces)
      let costoViajeId: number | null = null;
      if (d.enViaje !== 'NO') {
        await tx.$executeRaw`SELECT id FROM viajes WHERE id = ${viajeId} FOR UPDATE`;
        const v = await tx.viaje.findUniqueOrThrow({ where: { id: viajeId! }, select: { numero: true, estado: true } });
        if (d.enViaje === 'YA_REGISTRADA') {
          const libres = await tx.costoViaje.findMany({ where: { viajeId: viajeId!, tipo: 'MULTA', incidente: null }, orderBy: { id: 'asc' } });
          const gasto = libres.find((c) => D(c.monto).eq(D(d.montoMulta!))) ?? libres[0];
          if (!gasto) throw reglaNegocio('SIN_GASTO_MULTA', `El viaje ${v.numero} no tiene un gasto de multa sin ligar: use «Cargarla al viaje»`);
          costoViajeId = gasto.id;
        } else {
          if (!admiteCostos(v.estado as never)) throw reglaNegocio('VIAJE_CERRADO', `El viaje ${v.numero} ya no admite gastos (${v.estado.toLowerCase()})`);
          const c = await tx.costoViaje.create({ data: { viajeId: viajeId!, tipo: 'MULTA', monto: r2(d.montoMulta!), descripcion: `Multa ${[d.autoridad, d.boleta].filter(Boolean).join(' ')}`.trim(), documento: d.boleta, pagadoPorPiloto: d.pagadaPor === 'PILOTO', fecha: d.fecha, registradoPorId: ctx.usuario.sub, uuidCliente: randomUUID() } });
          const t = await tx.costoViaje.aggregate({ where: { viajeId: viajeId! }, _sum: { monto: true } });
          await tx.viaje.update({ where: { id: viajeId! }, data: { totalCostos: r2(t._sum.monto) } });
          costoViajeId = c.id;
        }
      }

      const montos = { montoMulta: d.montoMulta ?? null, pagadaPor: d.pagadaPor ?? null, costoDanos: d.costoDanos ?? 0, montoRecuperado: d.montoRecuperado ?? 0, descuentoPiloto: d.descuentoPiloto ?? 0, costoViajeId };
      const c = costos({ ...montos, costoTaller: await this.costoTaller(tx, d.ordenTrabajoId ?? null) });
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NUMERO_INCIDENTE})`;
      const ultimo = await tx.incidente.findFirst({ orderBy: { numero: 'desc' }, select: { numero: true } });
      const i = await tx.incidente.create({
        data: {
          numero: siguienteNumero(ultimo?.numero, 'IN-'), sucursalId, tipo: d.tipo, gravedad: d.gravedad, fecha: d.fecha, lugar: d.lugar, latitud: d.latitud ?? null, longitud: d.longitud ?? null,
          descripcion: d.descripcion, ...u, viajeId, casoId: d.casoId ?? null, ordenTrabajoId: d.ordenTrabajoId ?? null, responsable: d.responsable,
          autoridad: d.autoridad, boleta: d.boleta, montoMulta: d.montoMulta != null ? r2(d.montoMulta) : null, fechaLimitePago: d.fechaLimitePago ?? null, pagadaEn: d.pagadaEn ?? null, pagadaPor: d.pagadaPor ?? null, costoViajeId,
          costoDanos: r2(d.costoDanos ?? 0), aseguradora: d.aseguradora, numeroReclamo: d.numeroReclamo, deducible: d.deducible != null ? r2(d.deducible) : null, estadoReclamo: d.estadoReclamo,
          montoRecuperado: r2(d.montoRecuperado ?? 0), descuentoPiloto: r2(d.descuentoPiloto ?? 0), cuotasDescuento: d.cuotasDescuento ?? 1, costoNeto: c.costoNeto, creadoPorId: ctx.usuario.sub,
        },
      });
      await ligarEvidencias(tx, ctx, d.evidencias, { incidenteId: i.id });
      await tx.incidenteNota.create({ data: { incidenteId: i.id, usuarioId: ctx.usuario.sub, texto: d.casoId ? 'Registrado desde el caso reportado' : 'Registrado', cambio: 'ABIERTO' } });
      await this.audit.registrar(ctx, { accion: 'CREAR', entidad: 'Incidente', entidadId: i.id, despues: { numero: i.numero, tipo: d.tipo, ...u, viajeId, costoNeto: c.costoNeto, costoViajeId } }, tx);
      return { i, costoViajeId };
    });
    // Orden de taller para la reparación: se abre aparte (con sus propias reglas) y se liga al incidente
    let orden: string | null = null;
    if (d.abrirOrden) {
      const inc = await this.prisma.incidente.findUniqueOrThrow({ where: { id: r.i.id }, select: { cabezalId: true, remolqueId: true } });
      if (!inc.cabezalId && !inc.remolqueId) throw reglaNegocio('SIN_UNIDAD', 'Para abrir la orden de taller indique el cabezal o el remolque (el incidente sí quedó registrado)');
      const o = await this.taller.crear(ctx, {
        cabezalId: inc.cabezalId ?? undefined, remolqueId: inc.cabezalId ? undefined : inc.remolqueId ?? undefined, tipo: d.tipo === 'ACCIDENTE' || d.tipo === 'DANO_UNIDAD' ? 'CARROCERIA' : 'CORRECTIVO',
        prioridad: d.ponerEnTaller ? 'ALTA' : 'MODERADA', descripcion: `${NOMBRE_TIPO[d.tipo]} ${r.i.numero}: ${d.descripcion}`.slice(0, 1000), ponerEnTaller: d.ponerEnTaller,
      });
      await this.prisma.incidente.update({ where: { id: r.i.id }, data: { ordenTrabajoId: o.data.id } });
      orden = o.data.numero;
    }
    const extra = (r.costoViajeId && d.enViaje === 'CARGAR' ? ' · la multa quedó como gasto del viaje' : '') + (orden ? ` · con la orden de taller ${orden}` : '');
    return { data: { id: r.i.id, numero: r.i.numero }, message: `Incidente ${r.i.numero} registrado (${NOMBRE_TIPO[d.tipo].toLowerCase()})${extra}` };
  }

  async editar(ctx: Ctx, id: number, body: unknown) {
    const d = validar(editarIncidenteZ, body) as Record<string, unknown>;
    const sucursalId = this.sucursal(ctx);
    const r = await this.prisma.enTransaccion(async (tx) => {
      await tx.$executeRaw`SELECT id FROM incidentes WHERE id = ${id} FOR UPDATE`;
      const i = await tx.incidente.findFirst({ where: { id, sucursalId } });
      if (!i) throw noEncontrado('Incidente', id);
      if (i.estado === 'ANULADO') throw reglaNegocio('INCIDENTE_ANULADO', `El incidente ${i.numero} está anulado`);
      if (i.costoViajeId && d.montoMulta !== undefined && !D(d.montoMulta as number ?? 0).eq(D(i.montoMulta ?? 0))) throw reglaNegocio('MULTA_EN_VIAJE', 'La multa es un gasto del viaje: cambie el monto allá (quite el gasto y vuelva a cargarla)');
      const fusion = { ...i, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)) } as Record<string, unknown>;
      const e = errorIncidente(fusion);
      if (e) throw reglaNegocio('INCIDENTE_INVALIDO', e);
      const u = await this.completar(tx, sucursalId, fusion as never);
      const c = costos({ ...(fusion as unknown as Montos), costoViajeId: i.costoViajeId, costoTaller: await this.costoTaller(tx, (fusion.ordenTrabajoId as number) ?? null) });
      const cambios = Object.keys(d).filter((k) => d[k] !== undefined && String(d[k]) !== String((i as Record<string, unknown>)[k]));
      const datos: Record<string, unknown> = { ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)), ...u, costoNeto: c.costoNeto };
      for (const k of ['montoMulta', 'costoDanos', 'deducible', 'montoRecuperado', 'descuentoPiloto']) if (datos[k] != null) datos[k] = r2(datos[k] as number);
      await tx.incidente.update({ where: { id }, data: datos });
      if (cambios.length) await tx.incidenteNota.create({ data: { incidenteId: id, usuarioId: ctx.usuario.sub, texto: `Actualizado: ${cambios.join(', ')}` } });
      await this.audit.registrar(ctx, { accion: 'ACTUALIZAR', entidad: 'Incidente', entidadId: id, antes: Object.fromEntries(cambios.map((k) => [k, (i as Record<string, unknown>)[k]])), despues: Object.fromEntries(cambios.map((k) => [k, d[k]])) }, tx);
      return { i, c };
    });
    return { data: { costoNeto: r.c.costoNeto }, message: `${r.i.numero} actualizado · costo neto Q${r.c.costoNeto.toFixed(2)}` };
  }

  /** Marca el descuento al piloto como aplicado (en planilla o en su liquidación). */
  async aplicarDescuento(ctx: Ctx, id: number) {
    const i = await this.prisma.incidente.findFirst({ where: { id, sucursalId: this.sucursal(ctx) } });
    if (!i) throw noEncontrado('Incidente', id);
    if (await this.prisma.descuentoIncidente.count({ where: { incidenteId: id, planilla: { estado: 'BORRADOR' } } })) throw reglaNegocio('DESCUENTO_EN_PLANILLA', 'Hay una cuota de este descuento en una planilla en borrador: apruébela o regenérela');
    if (!D(i.descuentoPiloto).gt(0)) throw reglaNegocio('SIN_DESCUENTO', 'Este incidente no tiene descuento al piloto');
    if (i.descuentoAplicadoEn) throw reglaNegocio('DESCUENTO_APLICADO', `El descuento ya se aplicó el ${ymd(i.descuentoAplicadoEn)}`);
    await this.prisma.enTransaccion(async (tx) => {
      await tx.incidente.update({ where: { id }, data: { descuentoAplicadoEn: hoy() } });
      await tx.incidenteNota.create({ data: { incidenteId: id, usuarioId: ctx.usuario.sub, texto: `Descuento al piloto aplicado: Q${D(i.descuentoPiloto).toFixed(2)}` } });
      await this.audit.registrar(ctx, { accion: 'APLICAR_DESCUENTO', entidad: 'Incidente', entidadId: id, despues: { monto: i.descuentoPiloto } }, tx);
    });
    return { message: `Descuento de Q${D(i.descuentoPiloto).toFixed(2)} marcado como aplicado` };
  }

  async cambiarEstado(ctx: Ctx, id: number, body: unknown) {
    const d = validar(estadoIncidenteZ, body);
    const r = await this.prisma.enTransaccion(async (tx) => {
      const i = await tx.incidente.findFirst({ where: { id, sucursalId: this.sucursal(ctx) } });
      if (!i) throw noEncontrado('Incidente', id);
      if (!TRANSICIONES[i.estado].includes(d.estado)) throw reglaNegocio('ESTADO_INCIDENTE', `El incidente ${i.numero} está ${i.estado.toLowerCase().replace('_', ' ')}: no se puede pasar a ${d.estado.toLowerCase().replace('_', ' ')}`);
      if (d.estado === 'CERRADO') { const b = bloqueoCierre(i); if (b) throw reglaNegocio('NO_SE_PUEDE_CERRAR', b); }
      // Anular una multa que se cargó al viaje no borra el gasto: se avisa para quitarlo allá si corresponde
      await tx.incidente.update({ where: { id }, data: { estado: d.estado, ...(d.estado === 'CERRADO' ? { resolucion: d.comentario, cerradoEn: new Date() } : {}), ...(d.estado === 'ANULADO' ? { motivoAnulacion: d.comentario } : {}), ...(d.estado === 'ABIERTO' ? { cerradoEn: null } : {}) } });
      await tx.incidenteNota.create({ data: { incidenteId: id, usuarioId: ctx.usuario.sub, texto: d.comentario, cambio: `${i.estado} → ${d.estado}` } });
      await this.audit.registrar(ctx, { accion: d.estado, entidad: 'Incidente', entidadId: id, antes: { estado: i.estado }, despues: { estado: d.estado, comentario: d.comentario } }, tx);
      return { numero: i.numero, enViaje: i.costoViajeId != null };
    });
    const msg = { ABIERTO: 'reabierto', EN_TRAMITE: 'en trámite', CERRADO: 'cerrado', ANULADO: 'anulado' }[d.estado];
    return { message: `Incidente ${r.numero} ${msg}${d.estado === 'ANULADO' && r.enViaje ? '. Su multa sigue como gasto del viaje: quítela allá si no corresponde' : ''}` };
  }

  async agregarNota(ctx: Ctx, id: number, body: unknown) {
    const d = validar(notaIncidenteZ, body);
    await this.prisma.enTransaccion(async (tx) => {
      const i = await tx.incidente.findFirst({ where: { id, sucursalId: this.sucursal(ctx) }, select: { id: true } });
      if (!i) throw noEncontrado('Incidente', id);
      await tx.incidenteNota.create({ data: { incidenteId: id, usuarioId: ctx.usuario.sub, texto: d.texto } });
      await ligarEvidencias(tx, ctx, d.evidencias, { incidenteId: id });
    });
    return { message: d.evidencias.length ? `Seguimiento con ${d.evidencias.length} foto(s) agregado` : 'Seguimiento agregado' };
  }

  // ─────────────────────────────── Avisos y costos ───────────────────────────────

  /** Para la campana: multas por vencer o vencidas, reclamos sin movimiento, descuentos pendientes y graves abiertos. */
  async avisos(sucursalId: number) {
    const h = hoy();
    const [avisar, sinMovimiento] = await Promise.all([this.parametros.numero('incidentes.avisar_multa_dias'), this.parametros.numero('incidentes.reclamo_sin_movimiento_dias')]);
    const Q = (n: Decimal) => `Q${n.toNumber().toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const lista: { id: string; tipo: string; nivel: 'info' | 'aviso' | 'critico'; titulo: string; detalle: string; ruta: string }[] = [];
    const multas = await this.prisma.incidente.findMany({ where: { sucursalId, estado: { not: 'ANULADO' }, montoMulta: { gt: 0 }, pagadaEn: null }, select: { montoMulta: true, pagadaEn: true, fechaLimitePago: true } });
    const vencidas = multas.filter((m) => estadoMulta(m, h, avisar).estado === 'VENCIDA');
    const pronto = multas.filter((m) => estadoMulta(m, h, avisar).estado === 'POR_VENCER');
    if (vencidas.length) lista.push({ id: `multas-vencidas:${ymd(h)}:${vencidas.length}`, tipo: 'incidentes', nivel: 'critico', titulo: `${vencidas.length} multa(s) sin pagar pasaron su fecha límite`, detalle: `Total ${Q(suma(vencidas.map((m) => m.montoMulta!)))}. Pueden subir con recargos.`, ruta: '/home/incidentes?vista=MULTAS_PENDIENTES' });
    if (pronto.length) lista.push({ id: `multas-por-vencer:${ymd(h)}:${pronto.length}`, tipo: 'incidentes', nivel: 'aviso', titulo: `${pronto.length} multa(s) vencen en los próximos ${avisar} días`, detalle: `Por pagar: ${Q(suma(pronto.map((m) => m.montoMulta!)))}.`, ruta: '/home/incidentes?vista=MULTAS_PENDIENTES' });
    const reclamos = await this.prisma.incidente.findMany({ where: { sucursalId, estado: { not: 'ANULADO' }, estadoReclamo: { in: ['EN_TRAMITE', 'APROBADO'] } }, select: { numero: true, notas: { select: { creadoEn: true }, orderBy: { creadoEn: 'desc' }, take: 1 }, actualizadoEn: true } });
    const quietos = reclamos.filter((r) => (Date.now() - Math.max(r.actualizadoEn.getTime(), r.notas[0]?.creadoEn.getTime() ?? 0)) / DIA > sinMovimiento);
    if (quietos.length) lista.push({ id: `reclamos-quietos:${ymd(h)}:${quietos.length}`, tipo: 'incidentes', nivel: 'aviso', titulo: `${quietos.length} reclamo(s) al seguro sin movimiento en ${sinMovimiento} días`, detalle: quietos.map((r) => r.numero).join(', '), ruta: '/home/incidentes?vista=RECLAMOS' });
    const descuentos = await this.prisma.incidente.aggregate({ where: { sucursalId, estado: { not: 'ANULADO' }, descuentoPiloto: { gt: 0 }, descuentoAplicadoEn: null }, _count: true, _sum: { descuentoPiloto: true } });
    if (descuentos._count) lista.push({ id: `descuentos-piloto:${ymd(h)}:${descuentos._count}`, tipo: 'incidentes', nivel: 'info', titulo: `${descuentos._count} descuento(s) a pilotos por aplicar`, detalle: `Total ${Q(r2(descuentos._sum.descuentoPiloto ?? 0))}: inclúyalos en la planilla o la liquidación.`, ruta: '/home/incidentes?vista=DESCUENTOS' });
    const graves = await this.prisma.incidente.count({ where: { sucursalId, estado: { in: [...ABIERTOS] }, gravedad: 'GRAVE' } });
    if (graves) lista.push({ id: `incidentes-graves:${ymd(h)}:${graves}`, tipo: 'incidentes', nivel: 'critico', titulo: `${graves} incidente(s) grave(s) abiertos`, detalle: 'Dé seguimiento hasta cerrarlos.', ruta: '/home/incidentes' });
    return lista;
  }

  /** Partida del costo por km: lo que los incidentes le cuestan a la flota en el período, sin contar dos veces. */
  async ajusteCostoKm(desde: Date, hasta: Date) {
    const filas = await this.prisma.incidente.findMany({
      where: { estado: { not: 'ANULADO' }, fecha: { gte: desde, lte: hasta } },
      select: { montoMulta: true, pagadaPor: true, costoDanos: true, montoRecuperado: true, descuentoPiloto: true, costoViajeId: true, ordenTrabajo: { select: { estado: true, total: true } } },
    });
    return r2(suma(filas.map((i) => costos({ ...i, costoTaller: i.ordenTrabajo && i.ordenTrabajo.estado !== 'ANULADA' ? i.ordenTrabajo.total : 0 }).ajusteCostoKm)));
  }
}
