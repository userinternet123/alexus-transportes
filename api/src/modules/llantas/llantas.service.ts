/**
 * LLANTAS: montar, retirar, rotar (o intercambiar), medir el labrado, enviar a reencauche y desechar; el mapa de
 * posiciones de cada unidad; las vidas de cada llanta con su costo por km; y qué marca rinde más.
 * Lógica de cálculo en llantas.logica.ts.
 */
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../common/audit/audit.service';
import { Ctx } from '../../common/auth/tipos';
import { conflicto, noEncontrado, reglaNegocio } from '../../common/errors';
import { hoyGuatemala } from '../../common/fecha';
import { D, Decimal, r2, suma } from '../../common/money';
import { ParametrosService } from '../../common/parametros/parametros.service';
import { validar } from '../../common/pipes/zod';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import {
  desecharZ, enviarReencaucheZ, estadoLabrado, filtroLlantasZ, kmDe, medicionZ, montarZ, NOMBRE_MOTIVO, nombrePosicion, nombreVida, posiciones,
  rendimientoPorMarca, resultadoReencaucheZ, resumen, retirarZ, rotarZ, unidadConsultaZ, vidas,
} from './llantas.logica';

type Db = Tx | PrismaService;
type Unidad = { tipo: 'CABEZAL' | 'REMOLQUE'; id: number; codigo: string; ejes: number; km: Decimal };
const DIA = 86_400_000;
const hoy = () => new Date(`${hoyGuatemala()}T00:00:00.000Z`);
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const ABIERTO = { fechaRetiro: null } as const;

@Injectable()
export class LlantasService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly parametros: ParametrosService) {}

  /** Km de un remolque: lo acumulado en sus viajes terminados (no tiene odómetro). */
  private async kmRemolque(db: Db, remolqueId: number) {
    const vs = await db.viaje.findMany({ where: { remolqueId, estado: { in: ['FINALIZADO', 'LIQUIDADO'] }, kmSalida: { not: null }, kmLlegada: { not: null } }, select: { kmSalida: true, kmLlegada: true } });
    return suma(vs.map((v) => D(v.kmLlegada!).minus(D(v.kmSalida!))));
  }
  private async unidad(db: Db, d: { cabezalId?: number | null; remolqueId?: number | null }): Promise<Unidad> {
    if (d.cabezalId) {
      const c = await db.cabezal.findUnique({ where: { id: d.cabezalId }, select: { id: true, codigo: true, ejes: true, odometro: true, activo: true } });
      if (!c || !c.activo) throw reglaNegocio('UNIDAD_INVALIDA', 'Elija un cabezal activo');
      return { tipo: 'CABEZAL', id: c.id, codigo: c.codigo, ejes: c.ejes, km: D(c.odometro) };
    }
    const r = await db.remolque.findUnique({ where: { id: d.remolqueId! }, select: { id: true, codigo: true, ejes: true, activo: true } });
    if (!r || !r.activo) throw reglaNegocio('UNIDAD_INVALIDA', 'Elija un remolque activo');
    return { tipo: 'REMOLQUE', id: r.id, codigo: r.codigo, ejes: r.ejes, km: await this.kmRemolque(db, r.id) };
  }
  private async umbrales() {
    const [aviso, retiro] = await Promise.all([this.parametros.numero('llantas.profundidad_aviso_mm'), this.parametros.numero('llantas.profundidad_retiro_mm')]);
    return { aviso, retiro };
  }
  /** Bloquea la llanta para que dos personas no la monten o retiren a la vez. */
  private async bloquear(tx: Tx, id: number) {
    await tx.$executeRaw`SELECT id FROM llantas WHERE id = ${id} FOR UPDATE`;
    const l = await tx.llanta.findUnique({ where: { id }, include: { montajes: { where: ABIERTO } } });
    if (!l || !l.activo) throw noEncontrado('Llanta', id);
    return l;
  }

  // ─────────────────────────────── Consultas ───────────────────────────────

  /** Inventario: dónde está cada llanta, su vida, km, último labrado y costo por km. */
  async inventario(q: unknown) {
    const f = validar(filtroLlantasZ, q);
    const where: Record<string, unknown> = { activo: true };
    if (f.estado === 'ACTIVAS') where.estado = { not: 'DESECHADA' };
    else if (f.estado !== 'TODAS') where.estado = f.estado;
    if (f.q) where.OR = [{ codigo: { contains: f.q, mode: 'insensitive' } }, { medida: { contains: f.q, mode: 'insensitive' } }, { marca: { nombre: { contains: f.q, mode: 'insensitive' } } }];
    if (f.cabezalId || f.remolqueId) where.montajes = { some: { ...ABIERTO, ...(f.cabezalId ? { cabezalId: f.cabezalId } : { remolqueId: f.remolqueId }) } };
    const [llantas, u] = await Promise.all([
      this.prisma.llanta.findMany({
        where, orderBy: [{ estado: 'asc' }, { codigo: 'asc' }],
        include: {
          marca: { select: { nombre: true } }, montajes: { orderBy: { fechaMontaje: 'asc' }, include: { cabezal: { select: { codigo: true, odometro: true } }, remolque: { select: { codigo: true } } } },
          reencauchesHechos: true, mediciones: { orderBy: [{ fecha: 'desc' }, { id: 'desc' }], take: 1 },
        },
      }),
      this.umbrales(),
    ]);
    const kmRem = new Map<number, Decimal>();
    for (const l of llantas) for (const m of l.montajes) if (m.remolqueId && !m.fechaRetiro && !kmRem.has(m.remolqueId)) kmRem.set(m.remolqueId, await this.kmRemolque(this.prisma, m.remolqueId));
    return {
      data: llantas.map((l) => {
        const abierto = l.montajes.find((m) => !m.fechaRetiro);
        const kmActual = abierto ? (abierto.cabezal ? D(abierto.cabezal.odometro) : kmRem.get(abierto.remolqueId!) ?? null) : null;
        const vs = vidas(l, l.montajes, l.reencauchesHechos, kmActual);
        const r = resumen(vs);
        const ultima = l.mediciones[0] ?? null;
        const labrado = ultima?.profundidadMm ?? null;
        return {
          id: l.id, codigo: l.codigo, marca: l.marca?.nombre ?? null, modelo: l.modelo, medida: l.medida, estado: l.estado, precio: l.precio,
          vida: l.reencauches, vidaNombre: nombreVida(l.reencauches),
          ubicacion: abierto ? { unidad: abierto.cabezal?.codigo ?? abierto.remolque?.codigo, cabezalId: abierto.cabezalId, remolqueId: abierto.remolqueId, posicion: abierto.posicion, posicionNombre: nombrePosicion(abierto.posicion), desde: ymd(abierto.fechaMontaje), km: abierto ? kmDe(abierto, kmActual) : null } : null,
          kmTotal: r.km, costoTotal: r.costo, cpk: r.cpk,
          labrado: ultima ? { mm: labrado, fecha: ymd(ultima.fecha), estado: estadoLabrado(labrado, u.aviso, u.retiro) } : { mm: null, fecha: null, estado: l.estado === 'MONTADA' ? 'SIN_MEDIR' : null },
          enReencauche: l.reencauchesHechos.find((x) => x.resultado === 'ENVIADA') ?? null,
        };
      }),
    };
  }

  /** Mapa de una unidad: cada posición con su llanta (o vacía) y su labrado. */
  async mapa(q: unknown) {
    const d = validar(unidadConsultaZ, q);
    const u = await this.unidad(this.prisma, d);
    const umbral = await this.umbrales();
    const montadas = await this.prisma.montajeLlanta.findMany({
      where: { ...ABIERTO, ...(u.tipo === 'CABEZAL' ? { cabezalId: u.id } : { remolqueId: u.id }) },
      include: { llanta: { include: { marca: { select: { nombre: true } }, mediciones: { orderBy: [{ fecha: 'desc' }, { id: 'desc' }], take: 1 } } } },
    });
    const pos = posiciones(u.tipo, u.ejes);
    const extra = montadas.filter((m) => !pos.includes(m.posicion)).map((m) => m.posicion);
    return {
      data: {
        unidad: { tipo: u.tipo, id: u.id, codigo: u.codigo, ejes: u.ejes, km: u.km }, umbral,
        posiciones: [...pos, ...extra].map((p) => {
          const m = montadas.find((x) => x.posicion === p);
          const mm = m?.llanta.mediciones[0]?.profundidadMm ?? null;
          return {
            posicion: p, nombre: nombrePosicion(p), eje: Number(p.slice(1, 2)),
            llanta: m ? { id: m.llanta.id, codigo: m.llanta.codigo, marca: m.llanta.marca?.nombre ?? null, medida: m.llanta.medida, vida: nombreVida(m.vida), km: kmDe(m, u.km), desde: ymd(m.fechaMontaje), labrado: mm, estadoLabrado: estadoLabrado(mm, umbral.aviso, umbral.retiro) } : null,
          };
        }),
      },
    };
  }

  async detalle(id: number) {
    const l = await this.prisma.llanta.findUnique({
      where: { id },
      include: {
        marca: { select: { nombre: true } }, proveedor: { select: { razonSocial: true, nombreComercial: true } },
        montajes: { orderBy: { fechaMontaje: 'asc' }, include: { cabezal: { select: { codigo: true, odometro: true } }, remolque: { select: { codigo: true } } } },
        reencauchesHechos: { orderBy: { fechaEnvio: 'asc' }, include: { proveedor: { select: { razonSocial: true, nombreComercial: true } } } },
        mediciones: { orderBy: [{ fecha: 'desc' }, { id: 'desc' }], include: { usuario: { select: { nombre: true } } } },
      },
    });
    if (!l) throw noEncontrado('Llanta', id);
    const abierto = l.montajes.find((m) => !m.fechaRetiro);
    const kmActual = abierto ? (abierto.cabezal ? D(abierto.cabezal.odometro) : await this.kmRemolque(this.prisma, abierto.remolqueId!)) : null;
    const vs = vidas(l, l.montajes, l.reencauchesHechos, kmActual);
    const u = await this.umbrales();
    return {
      data: {
        id: l.id, codigo: l.codigo, marca: l.marca?.nombre ?? null, modelo: l.modelo, medida: l.medida, precio: l.precio, fechaCompra: ymd(l.fechaCompra), estado: l.estado, motivoBaja: l.motivoBaja,
        proveedor: l.proveedor ? l.proveedor.nombreComercial || l.proveedor.razonSocial : null, vida: l.reencauches, profundidadInicialMm: l.profundidadInicialMm,
        vidas: vs, ...resumen(vs), umbral: u,
        montajes: l.montajes.map((m) => ({
          id: m.id, unidad: m.cabezal?.codigo ?? m.remolque?.codigo, cabezalId: m.cabezalId, remolqueId: m.remolqueId, posicion: m.posicion, posicionNombre: nombrePosicion(m.posicion), vida: nombreVida(m.vida),
          desde: ymd(m.fechaMontaje), hasta: ymd(m.fechaRetiro), kmMontaje: m.kmMontaje, kmRetiro: m.kmRetiro, km: kmDe(m, m.fechaRetiro ? null : kmActual),
          motivo: m.motivoRetiro ? (NOMBRE_MOTIVO[m.motivoRetiro as keyof typeof NOMBRE_MOTIVO] ?? m.motivoRetiro) : null, destino: m.destinoRetiro, profundidadMm: m.profundidadMm,
        })).reverse(),
        reencauches: l.reencauchesHechos.map((r) => ({ id: r.id, vida: r.vida, proveedor: r.proveedor ? r.proveedor.nombreComercial || r.proveedor.razonSocial : null, fechaEnvio: ymd(r.fechaEnvio), fechaRegreso: ymd(r.fechaRegreso), resultado: r.resultado, costo: r.costo, profundidadMm: r.profundidadMm, documento: r.documento, notas: r.notas })),
        mediciones: l.mediciones.map((x) => ({ id: x.id, fecha: ymd(x.fecha), km: x.km, profundidadMm: x.profundidadMm, presionPsi: x.presionPsi, estado: estadoLabrado(x.profundidadMm, u.aviso, u.retiro), usuario: x.usuario.nombre })),
      },
    };
  }

  /** Por marca y medida: km por vida, reencauches y costo por km. */
  async rendimiento() {
    const llantas = await this.prisma.llanta.findMany({
      where: { activo: true },
      include: { marca: { select: { nombre: true } }, montajes: { include: { cabezal: { select: { odometro: true } } } }, reencauchesHechos: true },
    });
    const kmRem = new Map<number, Decimal>();
    const filas = [];
    for (const l of llantas) {
      const abierto = l.montajes.find((m) => !m.fechaRetiro);
      let kmActual: Decimal | null = null;
      if (abierto?.cabezal) kmActual = D(abierto.cabezal.odometro);
      else if (abierto?.remolqueId) { if (!kmRem.has(abierto.remolqueId)) kmRem.set(abierto.remolqueId, await this.kmRemolque(this.prisma, abierto.remolqueId)); kmActual = kmRem.get(abierto.remolqueId)!; }
      filas.push({ marca: l.marca?.nombre ?? 'Sin marca', medida: l.medida, estado: l.estado, vidas: vidas(l, l.montajes, l.reencauchesHechos, kmActual) });
    }
    return { data: rendimientoPorMarca(filas) };
  }

  // ─────────────────────────────── Operaciones ───────────────────────────────

  private async montarEn(tx: Tx, ctx: Ctx, l: { id: number; reencauches: number; codigo: string }, d: { cabezalId?: number | null; remolqueId?: number | null; posicion: string; fecha: Date; km?: number | null; profundidadMm?: number | null }) {
    const u = await this.unidad(tx, d);
    if (!posiciones(u.tipo, u.ejes).includes(d.posicion)) throw reglaNegocio('POSICION_INVALIDA', `${u.codigo} (${u.ejes} ejes) no tiene la posición ${nombrePosicion(d.posicion)}`);
    const ocupada = await tx.montajeLlanta.findFirst({ where: { ...ABIERTO, posicion: d.posicion, ...(u.tipo === 'CABEZAL' ? { cabezalId: u.id } : { remolqueId: u.id }) }, include: { llanta: { select: { codigo: true } } } });
    if (ocupada) throw conflicto('POSICION_OCUPADA', `En ${u.codigo}, ${nombrePosicion(d.posicion).toLowerCase()} ya está la llanta ${ocupada.llanta.codigo}: retírela o intercámbielas`);
    const km = d.km != null ? D(d.km) : u.km;
    const m = await tx.montajeLlanta.create({ data: { llantaId: l.id, cabezalId: u.tipo === 'CABEZAL' ? u.id : null, remolqueId: u.tipo === 'REMOLQUE' ? u.id : null, posicion: d.posicion, fechaMontaje: d.fecha, kmMontaje: km, vida: l.reencauches } });
    if (d.profundidadMm != null) await tx.medicionLlanta.create({ data: { llantaId: l.id, montajeId: m.id, fecha: d.fecha, km, profundidadMm: d.profundidadMm, usuarioId: ctx.usuario.sub } });
    await tx.llanta.update({ where: { id: l.id }, data: { estado: 'MONTADA' } });
    // En el eje de dirección del cabezal una llanta gastada es el mayor riesgo de reventón: se avisa
    let aviso: string | null = null;
    if (u.tipo === 'CABEZAL' && d.posicion.startsWith('E1-')) {
      const mm = d.profundidadMm ?? (await tx.medicionLlanta.findFirst({ where: { llantaId: l.id }, orderBy: [{ fecha: 'desc' }, { id: 'desc' }], select: { profundidadMm: true } }))?.profundidadMm;
      const { aviso: umbral } = await this.umbrales();
      if (mm != null && D(mm).lte(umbral)) aviso = `Atención: ${l.codigo} tiene ${D(mm).toFixed(1)} mm y quedó en el eje de dirección; ahí conviene la llanta con más labrado`;
    }
    return { u, m, aviso };
  }

  /** Cierra el montaje abierto: suma sus km a la llanta. */
  private async cerrarMontaje(tx: Tx, ctx: Ctx, l: { id: number; montajes: { id: number; cabezalId: number | null; remolqueId: number | null; kmMontaje: Decimal; posicion: string }[] }, d: { fecha: Date; km?: number | null; profundidadMm?: number | null; motivo: string; destino: string }) {
    const m = l.montajes[0];
    if (!m) throw reglaNegocio('NO_MONTADA', 'La llanta no está montada');
    const u = await this.unidad(tx, { cabezalId: m.cabezalId, remolqueId: m.remolqueId });
    const kmRetiro = d.km != null ? D(d.km) : u.km;
    if (kmRetiro.lt(D(m.kmMontaje))) throw reglaNegocio('KM_MENOR', `El odómetro al retirar (${kmRetiro.toFixed(0)}) es menor que al montar (${D(m.kmMontaje).toFixed(0)})`);
    await tx.montajeLlanta.update({ where: { id: m.id }, data: { fechaRetiro: d.fecha, kmRetiro, profundidadMm: d.profundidadMm ?? null, motivoRetiro: d.motivo, destinoRetiro: d.destino } });
    if (d.profundidadMm != null) await tx.medicionLlanta.create({ data: { llantaId: l.id, montajeId: m.id, fecha: d.fecha, km: kmRetiro, profundidadMm: d.profundidadMm, usuarioId: ctx.usuario.sub } });
    const km = kmRetiro.minus(D(m.kmMontaje));
    await tx.llanta.update({ where: { id: l.id }, data: { kmAcumulados: { increment: km } } });
    return { u, km, posicion: m.posicion };
  }

  async montar(ctx: Ctx, id: number, body: unknown) {
    const d = validar(montarZ, body);
    const r = await this.prisma.enTransaccion(async (tx) => {
      const l = await this.bloquear(tx, id);
      if (l.estado !== 'EN_BODEGA') throw reglaNegocio('LLANTA_NO_DISPONIBLE', `La llanta ${l.codigo} está ${l.estado.toLowerCase().replace('_', ' ')}: solo se monta una que está en bodega`);
      const { u, aviso } = await this.montarEn(tx, ctx, l, d);
      await this.audit.registrar(ctx, { accion: 'MONTAR', entidad: 'Llanta', entidadId: id, despues: { unidad: u.codigo, posicion: d.posicion } }, tx);
      return { l, u, aviso };
    });
    return { data: { aviso: r.aviso }, message: `${r.l.codigo} montada en ${r.u.codigo}, ${nombrePosicion(d.posicion).toLowerCase()}${r.aviso ? `. ${r.aviso}` : ''}` };
  }

  async retirar(ctx: Ctx, id: number, body: unknown) {
    const d = validar(retirarZ, body);
    const r = await this.prisma.enTransaccion(async (tx) => {
      const l = await this.bloquear(tx, id);
      const c = await this.cerrarMontaje(tx, ctx, l, d);
      if (d.destino === 'BODEGA') await tx.llanta.update({ where: { id }, data: { estado: 'EN_BODEGA' } });
      if (d.destino === 'DESECHO') await tx.llanta.update({ where: { id }, data: { estado: 'DESECHADA', motivoBaja: d.notas ?? NOMBRE_MOTIVO[d.motivo] } });
      if (d.destino === 'REENCAUCHE') {
        await tx.llanta.update({ where: { id }, data: { estado: 'EN_REENCAUCHE' } });
        await tx.reencaucheLlanta.create({ data: { llantaId: id, vida: l.reencauches + 1, proveedorId: d.proveedorId ?? null, fechaEnvio: d.fecha, notas: d.notas } });
      }
      await this.audit.registrar(ctx, { accion: 'RETIRAR', entidad: 'Llanta', entidadId: id, despues: { unidad: c.u.codigo, posicion: c.posicion, km: c.km, motivo: d.motivo, destino: d.destino } }, tx);
      return { l, c };
    });
    const destino = { BODEGA: 'a bodega', REENCAUCHE: 'a reencauche', DESECHO: 'desechada' }[d.destino];
    return { message: `${r.l.codigo} retirada de ${r.c.u.codigo} (${r.c.km.toFixed(0)} km en ese montaje), ${destino}` };
  }

  /** Mueve la llanta a otra posición (de la misma u otra unidad). Con «intercambiar», la que estaba ahí pasa a la posición de esta. */
  async rotar(ctx: Ctx, id: number, body: unknown) {
    const d = validar(rotarZ, body);
    const r = await this.prisma.enTransaccion(async (tx) => {
      const l = await this.bloquear(tx, id);
      const origen = l.montajes[0];
      if (!origen) throw reglaNegocio('NO_MONTADA', 'La llanta no está montada: use «Montar»');
      const u = await this.unidad(tx, d);
      const destino = await tx.montajeLlanta.findFirst({ where: { ...ABIERTO, posicion: d.posicion, ...(u.tipo === 'CABEZAL' ? { cabezalId: u.id } : { remolqueId: u.id }) } });
      if (destino?.llantaId === id) throw reglaNegocio('MISMA_POSICION', 'La llanta ya está en esa posición');
      if (destino && !d.intercambiar) throw conflicto('POSICION_OCUPADA', `${nombrePosicion(d.posicion)} de ${u.codigo} está ocupada: marque «intercambiar»`);
      // El odómetro que se escribe es el de la unidad destino; en la de origen vale solo si es la misma unidad
      const mismaUnidad = (origen.cabezalId != null && origen.cabezalId === (d.cabezalId ?? null)) || (origen.remolqueId != null && origen.remolqueId === (d.remolqueId ?? null));
      const kmOrigen = mismaUnidad ? d.km : null;
      const datos = { fecha: d.fecha, motivo: 'ROTACION', destino: 'BODEGA' };
      await this.cerrarMontaje(tx, ctx, l, { ...datos, km: kmOrigen, profundidadMm: d.profundidadMm });
      let otra: string | null = null;
      const avisos: (string | null)[] = [];
      if (destino) {
        const l2 = await this.bloquear(tx, destino.llantaId);
        await this.cerrarMontaje(tx, ctx, l2, { ...datos, km: d.km });
        const m2 = await this.montarEn(tx, ctx, l2, { cabezalId: origen.cabezalId, remolqueId: origen.remolqueId, posicion: origen.posicion, fecha: d.fecha, km: kmOrigen });
        otra = l2.codigo;
        avisos.push(m2.aviso);
      }
      avisos.push((await this.montarEn(tx, ctx, l, d)).aviso);
      await this.audit.registrar(ctx, { accion: 'ROTAR', entidad: 'Llanta', entidadId: id, antes: { posicion: origen.posicion }, despues: { unidad: u.codigo, posicion: d.posicion, intercambio: otra } }, tx);
      return { l, u, origen, otra, avisos: avisos.filter(Boolean) as string[] };
    });
    return { data: { avisos: r.avisos }, message: `${r.l.codigo} pasó a ${r.u.codigo}, ${nombrePosicion(d.posicion).toLowerCase()}${r.otra ? `; ${r.otra} pasó a ${nombrePosicion(r.origen.posicion).toLowerCase()}` : ''}${r.avisos.length ? `. ${r.avisos.join('. ')}` : ''}` };
  }

  async medir(ctx: Ctx, id: number, body: unknown) {
    const d = validar(medicionZ, body);
    const l = await this.prisma.llanta.findUnique({ where: { id }, include: { montajes: { where: ABIERTO } } });
    if (!l || !l.activo) throw noEncontrado('Llanta', id);
    if (d.fecha > hoy()) throw reglaNegocio('FECHA_FUTURA', 'La fecha no puede ser futura');
    await this.prisma.medicionLlanta.create({ data: { llantaId: id, montajeId: l.montajes[0]?.id ?? null, fecha: d.fecha, km: d.km ?? null, profundidadMm: d.profundidadMm, presionPsi: d.presionPsi ?? null, usuarioId: ctx.usuario.sub } });
    const u = await this.umbrales();
    const e = estadoLabrado(d.profundidadMm, u.aviso, u.retiro);
    return { data: { estado: e }, message: e === 'RETIRAR' ? `${l.codigo}: ${d.profundidadMm} mm, ya está en el mínimo (${u.retiro} mm): retírela` : e === 'AVISO' ? `${l.codigo}: ${d.profundidadMm} mm, cerca del mínimo: planifique el cambio` : `${l.codigo}: ${d.profundidadMm} mm registrados` };
  }

  /** Enviar a reencauche una llanta que está en bodega (si viene de un montaje, se hace al retirarla). */
  async enviarReencauche(ctx: Ctx, id: number, body: unknown) {
    const d = validar(enviarReencaucheZ, body);
    const max = await this.parametros.numero('llantas.max_reencauches');
    const r = await this.prisma.enTransaccion(async (tx) => {
      const l = await this.bloquear(tx, id);
      if (l.estado !== 'EN_BODEGA') throw reglaNegocio('LLANTA_NO_DISPONIBLE', 'Solo se envía a reencauche una llanta en bodega (si está montada, retírela con destino «reencauche»)');
      await tx.reencaucheLlanta.create({ data: { llantaId: id, vida: l.reencauches + 1, proveedorId: d.proveedorId ?? null, fechaEnvio: d.fechaEnvio, documento: d.documento, notas: d.notas } });
      await tx.llanta.update({ where: { id }, data: { estado: 'EN_REENCAUCHE' } });
      await this.audit.registrar(ctx, { accion: 'ENVIAR_REENCAUCHE', entidad: 'Llanta', entidadId: id, despues: { vida: l.reencauches + 1 } }, tx);
      return l;
    });
    return { message: `${r.codigo} enviada a su ${r.reencauches + 1}.º reencauche${r.reencauches + 1 > max ? ` (pasa el máximo recomendado de ${max})` : ''}` };
  }

  async resultadoReencauche(ctx: Ctx, id: number, reencaucheId: number, body: unknown) {
    const d = validar(resultadoReencaucheZ, body);
    const r = await this.prisma.enTransaccion(async (tx) => {
      const l = await this.bloquear(tx, id);
      const re = await tx.reencaucheLlanta.findFirst({ where: { id: reencaucheId, llantaId: id } });
      if (!re) throw noEncontrado('Reencauche', reencaucheId);
      if (re.resultado !== 'ENVIADA') throw reglaNegocio('REENCAUCHE_CERRADO', 'Ese reencauche ya tiene resultado');
      if (d.fecha < re.fechaEnvio) throw reglaNegocio('FECHA_INVALIDA', 'La fecha de regreso es anterior al envío');
      await tx.reencaucheLlanta.update({ where: { id: re.id }, data: { resultado: d.resultado, fechaRegreso: d.fecha, costo: d.costo != null ? r2(d.costo) : null, profundidadMm: d.profundidadMm ?? null, documento: d.documento ?? re.documento, notas: d.notas ?? re.notas } });
      if (d.resultado === 'REGRESO') await tx.llanta.update({ where: { id }, data: { estado: 'EN_BODEGA', reencauches: re.vida, ...(d.profundidadMm != null ? { profundidadInicialMm: d.profundidadMm } : {}) } });
      else await tx.llanta.update({ where: { id }, data: { estado: 'DESECHADA', motivoBaja: 'Casco rechazado para reencauche' } });
      await this.audit.registrar(ctx, { accion: d.resultado === 'REGRESO' ? 'REENCAUCHE_REGRESO' : 'REENCAUCHE_RECHAZADO', entidad: 'Llanta', entidadId: id, despues: { vida: re.vida, costo: d.costo ?? null } }, tx);
      return { l, re };
    });
    return { message: d.resultado === 'REGRESO' ? `${r.l.codigo} regresó de su ${r.re.vida}.º reencauche (Q${D(d.costo!).toFixed(2)}): queda en bodega` : `${r.l.codigo}: casco rechazado, se da de baja` };
  }

  async desechar(ctx: Ctx, id: number, body: unknown) {
    const d = validar(desecharZ, body);
    const l = await this.prisma.enTransaccion(async (tx) => {
      const l = await this.bloquear(tx, id);
      if (l.estado === 'MONTADA') throw reglaNegocio('LLANTA_MONTADA', 'Está montada: retírela con destino «desecho»');
      if (l.estado === 'DESECHADA') throw reglaNegocio('YA_DESECHADA', 'Ya está desechada');
      await tx.llanta.update({ where: { id }, data: { estado: 'DESECHADA', motivoBaja: d.motivo } });
      await tx.reencaucheLlanta.updateMany({ where: { llantaId: id, resultado: 'ENVIADA' }, data: { resultado: 'RECHAZADA', fechaRegreso: hoy(), notas: d.motivo } });
      await this.audit.registrar(ctx, { accion: 'DESECHAR', entidad: 'Llanta', entidadId: id, despues: { motivo: d.motivo } }, tx);
      return l;
    });
    return { message: `${l.codigo} desechada` };
  }

  // ─────────────────────────────── Avisos ───────────────────────────────

  /** Para la campana: labrado en el mínimo o cerca, y reencauches que no regresan. */
  async avisos() {
    const u = await this.umbrales();
    const diasReenc = await this.parametros.numero('llantas.dias_reencauche_aviso');
    const montadas = await this.prisma.llanta.findMany({ where: { activo: true, estado: 'MONTADA' }, select: { codigo: true, mediciones: { orderBy: [{ fecha: 'desc' }, { id: 'desc' }], take: 1, select: { profundidadMm: true } }, montajes: { where: ABIERTO, select: { posicion: true, cabezal: { select: { codigo: true } }, remolque: { select: { codigo: true } } } } } });
    const lista: { id: string; tipo: string; nivel: 'info' | 'aviso' | 'critico'; titulo: string; detalle: string; ruta: string }[] = [];
    const fecha = hoyGuatemala();
    const donde = (l: (typeof montadas)[number]) => `${l.codigo} (${l.montajes[0]?.cabezal?.codigo ?? l.montajes[0]?.remolque?.codigo ?? '—'} ${l.montajes[0]?.posicion ?? ''})`;
    const retirar = montadas.filter((l) => estadoLabrado(l.mediciones[0]?.profundidadMm ?? null, u.aviso, u.retiro) === 'RETIRAR');
    const cerca = montadas.filter((l) => estadoLabrado(l.mediciones[0]?.profundidadMm ?? null, u.aviso, u.retiro) === 'AVISO');
    if (retirar.length) lista.push({ id: `llantas-retirar:${fecha}:${retirar.length}`, tipo: 'llantas', nivel: 'critico', titulo: `${retirar.length} llanta(s) con el labrado en el mínimo (${u.retiro} mm)`, detalle: retirar.slice(0, 4).map(donde).join(' · ') + (retirar.length > 4 ? '…' : ''), ruta: '/home/llantas-control?vista=INVENTARIO' });
    if (cerca.length) lista.push({ id: `llantas-cerca:${fecha}:${cerca.length}`, tipo: 'llantas', nivel: 'aviso', titulo: `${cerca.length} llanta(s) cerca del mínimo de labrado`, detalle: cerca.slice(0, 4).map(donde).join(' · ') + (cerca.length > 4 ? '…' : ''), ruta: '/home/llantas-control?vista=INVENTARIO' });
    const tardan = await this.prisma.reencaucheLlanta.findMany({ where: { resultado: 'ENVIADA', fechaEnvio: { lt: new Date(Date.now() - diasReenc * DIA) } }, select: { llanta: { select: { codigo: true } } } });
    if (tardan.length) lista.push({ id: `llantas-reencauche:${fecha}:${tardan.length}`, tipo: 'llantas', nivel: 'aviso', titulo: `${tardan.length} llanta(s) en reencauche hace más de ${diasReenc} días`, detalle: tardan.map((t) => t.llanta.codigo).join(', '), ruta: '/home/llantas-control?vista=INVENTARIO' });
    return lista;
  }
}
