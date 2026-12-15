/**
 * RASTREO GPS por sede: recibe posiciones (proveedor de GPS o app del piloto), da la última ubicación de cada cabezal
 * (GPS o, si no tiene, el último reporte del piloto con ubicación), el recorrido de un período con paradas y excesos,
 * y avisa de excesos de velocidad y unidades en ruta sin señal.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { Ctx } from '../../common/auth/tipos';
import { ErrorDominio, noEncontrado, reglaNegocio } from '../../common/errors';
import { aYmd, fechaContable } from '../../common/fecha';
import { D } from '../../common/money';
import { ParametrosService } from '../../common/parametros/parametros.service';
import { validar } from '../../common/pipes/zod';
import { PrismaService } from '../../common/prisma/prisma.service';
import { LicenciaService } from '../licencia/licencia.service';
import { GeocercasService } from './geocercas.service';
import { adaptar, FORMATOS, FormatoGps, mapeoZ, normalizar, PosicionLeida } from './adaptadores';
import { lotePosicionesZ, Punto, recorrido, recorridoZ } from './gps.logica';

const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
const tokenValido = (t: string, hash: string) => { const a = Buffer.from(hashToken(t), 'hex'); const b = Buffer.from(hash, 'hex'); return a.length === b.length && timingSafeEqual(a, b); };
const integracionZ = z.object({
  nombre: z.string().trim().min(3, 'Escriba un nombre (ej. el del proveedor)').max(60), formato: z.enum(FORMATOS),
  mapeo: mapeoZ.optional().nullable(), soloEstaSede: z.boolean().default(false),
}).refine((d) => d.formato !== 'GENERICO' || d.mapeo, { message: 'Con el formato genérico indique dónde viene cada dato', path: ['mapeo'] });
const integracionEditarZ = z.object({ nombre: z.string().trim().min(3).max(60).optional(), formato: z.enum(FORMATOS).optional(), mapeo: mapeoZ.optional().nullable(), activo: z.boolean().optional() });
const probarZ = z.object({ formato: z.enum(FORMATOS), mapeo: mapeoZ.optional().nullable(), cuerpo: z.unknown() });
const idsZ = z.object({ cabezales: z.array(z.object({ cabezalId: z.number().int().positive(), gpsId: z.string().trim().max(40).nullable() })).min(1).max(500) });

const HORA = 3_600_000;
const MAX_PUNTOS_MAPA = 1000;
const num = (v: unknown) => (v == null ? null : D(v as number).toNumber());
const nombre = (e: { nombres: string; apellidos: string }) => `${e.nombres} ${e.apellidos}`;

/** Deja como mucho `max` puntos repartidos parejo (siempre el primero y el último). */
function reducir<T>(p: T[], max: number): T[] {
  if (p.length <= max) return p;
  const paso = (p.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => p[Math.round(i * paso)]);
}

@Injectable()
export class GpsService {
  constructor(private readonly prisma: PrismaService, private readonly parametros: ParametrosService, private readonly audit: AuditService, private readonly licencia: LicenciaService, private readonly geocercas: GeocercasService) {}

  private sucursal(ctx: Ctx) {
    if (!ctx.sucursalId) throw reglaNegocio('SUCURSAL_REQUERIDA', 'Elija la sede de trabajo');
    return ctx.sucursalId;
  }

  /**
   * Lote de posiciones (proveedor con usuario propio, app del piloto o manual). Las repetidas (mismo cabezal y hora)
   * se ignoran. Desde la app, el piloto solo puede mandar las del cabezal de su viaje y dentro del tiempo del viaje.
   */
  async registrar(ctx: Ctx, body: unknown) {
    const d = validar(lotePosicionesZ, body);
    if (d.posiciones.some((p) => p.fecha > new Date(Date.now() + 10 * 60_000))) throw reglaNegocio('FECHA_FUTURA', 'Hay posiciones con hora en el futuro: revise el reloj del equipo');
    const placas = [...new Set(d.posiciones.filter((p) => !p.cabezalId && p.placa).map((p) => normalizar(p.placa!)))];
    const ids = [...new Set(d.posiciones.map((p) => p.cabezalId).filter((x): x is number => x != null))];
    const cabezales = await this.prisma.cabezal.findMany({
      where: { activo: true, OR: [{ id: { in: ids } }, { placa: { in: placas, mode: 'insensitive' } }], ...(ctx.sucursalId ? { sucursalId: ctx.sucursalId } : {}) },
      select: { id: true, placa: true },
    });
    const porPlaca = new Map(cabezales.map((c) => [normalizar(c.placa), c.id]));
    const validos = new Set(cabezales.map((c) => c.id));
    const desconocidos = new Set<string>();
    const filas = d.posiciones.flatMap((p) => {
      const cabezalId = p.cabezalId ?? porPlaca.get(normalizar(p.placa!));
      if (!cabezalId || !validos.has(cabezalId)) { desconocidos.add(p.cabezalId ? `#${p.cabezalId}` : p.placa!); return []; }
      return [{ ...p, cabezalId }];
    });
    if (desconocidos.size) throw reglaNegocio('CABEZAL_DESCONOCIDO', `No se reconocen estas unidades en la sede: ${[...desconocidos].slice(0, 10).join(', ')}`);
    if (d.fuente === 'APP') {
      // El celular del piloto: solo el cabezal de SUS viajes y solo dentro del tiempo del viaje (salida real → llegada + 30 min).
      // Así los puntos guardados sin señal se aceptan aunque el viaje ya haya terminado cuando el teléfono vuelve a tener red.
      const desde = new Date(Math.min(...filas.map((f) => f.fecha.getTime())));
      const propios = await this.prisma.viaje.findMany({
        where: {
          piloto: { empleado: { usuario: { id: ctx.usuario.sub } } }, iniciadoEn: { not: null },
          OR: [{ estado: 'EN_RUTA' }, { estado: { in: ['FINALIZADO', 'LIQUIDADO'] }, fechaLlegada: { gte: new Date(desde.getTime() - 30 * 60_000) } }],
        },
        select: { cabezalId: true, iniciadoEn: true, fechaLlegada: true, estado: true },
      });
      const cubre = (f: { cabezalId: number; fecha: Date }) => propios.some((v) => v.cabezalId === f.cabezalId
        && f.fecha.getTime() >= v.iniciadoEn!.getTime() - 10 * 60_000
        && (v.estado === 'EN_RUTA' || !v.fechaLlegada || f.fecha.getTime() <= v.fechaLlegada.getTime() + 30 * 60_000));
      if (filas.some((f) => !propios.some((v) => v.cabezalId === f.cabezalId))) throw reglaNegocio('RASTREO_SIN_VIAJE', 'Solo se registra el recorrido del cabezal de su viaje');
      const fuera = filas.filter((f) => !cubre(f)).length;
      const dentro = filas.filter(cubre);
      const r = await this.guardar(dentro, d.fuente);
      return { data: { recibidas: filas.length, nuevas: r.nuevas, repetidas: dentro.length - r.nuevas, fueraDeViaje: fuera }, message: `${r.nuevas} posición(es) registrada(s)` };
    }
    const r = await this.guardar(filas, d.fuente);
    return { data: { recibidas: filas.length, nuevas: r.nuevas, repetidas: filas.length - r.nuevas }, message: `${r.nuevas} posición(es) registrada(s)` };
  }

  /** Guarda posiciones ya ligadas a su cabezal, cada una con el viaje que estaba en ruta a esa hora. */
  private async guardar(filas: { cabezalId: number; fecha: Date; latitud: number; longitud: number; velocidad?: number | null; rumbo?: number | null; odometro?: number | null; motorEncendido?: boolean | null }[], fuente: 'GPS' | 'APP' | 'MANUAL') {
    if (!filas.length) return { nuevas: 0 };
    const cabIds = [...new Set(filas.map((f) => f.cabezalId))];
    const minFecha = new Date(Math.min(...filas.map((f) => f.fecha.getTime())));
    const viajes = await this.prisma.viaje.findMany({
      where: { cabezalId: { in: cabIds }, iniciadoEn: { not: null }, estado: { not: 'CANCELADO' }, OR: [{ fechaLlegada: null }, { fechaLlegada: { gte: minFecha } }] },
      select: { id: true, cabezalId: true, iniciadoEn: true, fechaLlegada: true, estado: true },
    });
    const viajeDe = (cabezalId: number, f: Date) =>
      viajes.find((v) => v.cabezalId === cabezalId && v.iniciadoEn! <= f && (v.fechaLlegada ? v.fechaLlegada >= f : v.estado === 'EN_RUTA'))?.id ?? null;
    const r = await this.prisma.posicionGps.createMany({
      data: filas.map((f) => ({
        cabezalId: f.cabezalId, viajeId: viajeDe(f.cabezalId, f.fecha), fecha: f.fecha, latitud: f.latitud, longitud: f.longitud,
        velocidad: f.velocidad ?? null, rumbo: f.rumbo ?? null, odometro: f.odometro ?? null, motorEncendido: f.motorEncendido ?? null, fuente,
      })),
      skipDuplicates: true,
    });
    return { nuevas: r.count };
  }

  // ─────────────────────────────── Integración con proveedores ───────────────────────────────

  /** Cabezales que corresponden a las posiciones leídas: por IMEI/id del proveedor (gpsId) o, si no, por placa. */
  private async ligar(leidas: PosicionLeida[], sucursalId: number | null) {
    const cabezales = await this.prisma.cabezal.findMany({ where: { activo: true, ...(sucursalId ? { sucursalId } : {}) }, select: { id: true, codigo: true, placa: true, gpsId: true } });
    const porGps = new Map(cabezales.filter((c) => c.gpsId).map((c) => [normalizar(c.gpsId!), c]));
    const porPlaca = new Map(cabezales.map((c) => [normalizar(c.placa), c]));
    const ahora = Date.now();
    const sinUnidad = new Set<string>();
    let futuras = 0;
    const codigos: (string | null)[] = [];
    const filas = leidas.flatMap((p) => {
      const c = (p.ident && porGps.get(normalizar(p.ident))) || (p.placa && porPlaca.get(normalizar(p.placa))) || (p.ident && porPlaca.get(normalizar(p.ident))) || null;
      codigos.push(c?.codigo ?? null);
      if (!c) { sinUnidad.add(p.ident ?? p.placa ?? '?'); return []; }
      if (p.fecha.getTime() > ahora + 10 * 60_000) { futuras += 1; return []; }
      return [{ ...p, cabezalId: c.id, codigo: c.codigo }];
    });
    return { filas, sinUnidad: [...sinUnidad], futuras, codigos };
  }

  /**
   * Entrada del proveedor (sin sesión: se autentica con el token de la integración). Nunca rechaza el lote entero por
   * una unidad desconocida, para que el proveedor no lo reintente sin fin: la cuenta y lo deja en el aviso.
   */
  async entrada(id: number, token: string | undefined, cuerpo: unknown) {
    const integ = await this.prisma.integracionGps.findUnique({ where: { id } });
    if (!integ || !integ.activo || !token || !tokenValido(token, integ.tokenHash)) throw new ErrorDominio('TOKEN_INVALIDO', 'Integración o token no válidos', HttpStatus.UNAUTHORIZED);
    if (!(await this.licencia.tieneModulo('gps'))) throw new ErrorDominio('MODULO_NO_CONTRATADO', 'La licencia no incluye el rastreo GPS', HttpStatus.FORBIDDEN);
    const mapeo = integ.formato === 'GENERICO' ? mapeoZ.safeParse(integ.mapeo) : null;
    const { posiciones, descartadas } = adaptar(integ.formato as FormatoGps, cuerpo, mapeo?.success ? mapeo.data : null);
    const { filas, sinUnidad, futuras } = await this.ligar(posiciones, integ.sucursalId);
    const { nuevas } = await this.guardar(filas, 'GPS');
    const avisos = [
      ...(sinUnidad.length ? [`Unidades sin cabezal (registre su IMEI en el cabezal): ${sinUnidad.slice(0, 10).join(', ')}`] : []),
      ...(descartadas ? [`${descartadas} mensaje(s) sin coordenadas, fecha o unidad`] : []),
      ...(futuras ? [`${futuras} posición(es) con hora en el futuro: revise el reloj del equipo`] : []),
      ...(integ.formato === 'GENERICO' && !mapeo?.success ? ['El mapeo de campos no está completo'] : []),
    ];
    await this.prisma.integracionGps.update({
      where: { id },
      data: { recibidas: { increment: nuevas }, descartadas: { increment: descartadas + futuras + (posiciones.length - filas.length - futuras) }, ultimaRecepcion: new Date(), ...(avisos.length ? { ultimoAviso: `${new Date().toISOString()} · ${avisos.join(' · ')}` } : {}) },
    });
    return { ok: true, recibidas: posiciones.length + descartadas, guardadas: nuevas, repetidas: filas.length - nuevas, sinUnidad: sinUnidad.length, descartadas };
  }

  /** Prueba sin guardar: cómo se lee un mensaje de ejemplo del proveedor y a qué cabezal va cada posición. */
  async probar(ctx: Ctx, body: unknown) {
    const d = validar(probarZ, body);
    const { posiciones, descartadas } = adaptar(d.formato, d.cuerpo, d.mapeo ?? null);
    const { sinUnidad, codigos } = await this.ligar(posiciones, ctx.sucursalId);
    return {
      data: {
        leidas: posiciones.length, descartadas, sinUnidad,
        posiciones: posiciones.slice(0, 20).map((p, i) => ({ ...p, fecha: p.fecha.toISOString(), cabezal: codigos[i] })),
      },
    };
  }

  async integraciones() {
    const lista = await this.prisma.integracionGps.findMany({ orderBy: { id: 'asc' }, select: { id: true, nombre: true, formato: true, mapeo: true, tokenFinal: true, sucursalId: true, activo: true, recibidas: true, descartadas: true, ultimaRecepcion: true, ultimoAviso: true, creadoEn: true } });
    const cabezales = await this.prisma.cabezal.findMany({ where: { activo: true }, select: { id: true, codigo: true, placa: true, gpsId: true }, orderBy: { codigo: 'asc' } });
    return { data: { integraciones: lista.map((i) => ({ ...i, ruta: `/gps/entrada/${i.id}` })), cabezales } };
  }

  /** Crea la integración y devuelve su token UNA sola vez. */
  async crearIntegracion(ctx: Ctx, body: unknown) {
    const d = validar(integracionZ, body);
    const token = randomBytes(24).toString('base64url');
    const i = await this.prisma.integracionGps.create({ data: { nombre: d.nombre, formato: d.formato, mapeo: d.mapeo ?? undefined, sucursalId: d.soloEstaSede ? ctx.sucursalId : null, tokenHash: hashToken(token), tokenFinal: token.slice(-4), creadoPorId: ctx.usuario.sub } });
    await this.audit.registrar(ctx, { accion: 'CREAR', entidad: 'IntegracionGps', entidadId: i.id, despues: { nombre: d.nombre, formato: d.formato } });
    return { data: { id: i.id, ruta: `/gps/entrada/${i.id}`, token }, message: 'Integración creada: copie el token ahora, no se vuelve a mostrar' };
  }

  async editarIntegracion(ctx: Ctx, id: number, body: unknown) {
    const d = validar(integracionEditarZ, body);
    const antes = await this.prisma.integracionGps.findUnique({ where: { id } });
    if (!antes) throw noEncontrado('Integración');
    await this.prisma.integracionGps.update({ where: { id }, data: { ...(d.nombre ? { nombre: d.nombre } : {}), ...(d.formato ? { formato: d.formato } : {}), ...(d.mapeo !== undefined ? { mapeo: d.mapeo ?? undefined } : {}), ...(d.activo !== undefined ? { activo: d.activo } : {}) } });
    await this.audit.registrar(ctx, { accion: 'EDITAR', entidad: 'IntegracionGps', entidadId: id, antes: { activo: antes.activo, formato: antes.formato }, despues: d });
    return { message: 'Integración actualizada' };
  }

  async nuevoToken(ctx: Ctx, id: number) {
    if (!(await this.prisma.integracionGps.findUnique({ where: { id }, select: { id: true } }))) throw noEncontrado('Integración');
    const token = randomBytes(24).toString('base64url');
    await this.prisma.integracionGps.update({ where: { id }, data: { tokenHash: hashToken(token), tokenFinal: token.slice(-4) } });
    await this.audit.registrar(ctx, { accion: 'EDITAR', entidad: 'IntegracionGps', entidadId: id, despues: { token: 'renovado' } });
    return { data: { token }, message: 'Token renovado: el anterior dejó de funcionar. Cópielo en el proveedor.' };
  }

  /** IMEI / id de cada cabezal en el proveedor. */
  async asignarIds(ctx: Ctx, body: unknown) {
    const d = validar(idsZ, body);
    const vistos = new Set<string>();
    for (const x of d.cabezales) {
      if (!x.gpsId) continue;
      const k = normalizar(x.gpsId);
      if (vistos.has(k)) throw reglaNegocio('GPS_ID_REPETIDO', `El IMEI / id ${x.gpsId} está en dos cabezales`);
      vistos.add(k);
    }
    await this.prisma.$transaction([
      ...d.cabezales.map((x) => this.prisma.cabezal.update({ where: { id: x.cabezalId }, data: { gpsId: null } })),
      ...d.cabezales.filter((x) => x.gpsId).map((x) => this.prisma.cabezal.update({ where: { id: x.cabezalId }, data: { gpsId: x.gpsId!.trim() } })),
    ]);
    await this.audit.registrar(ctx, { accion: 'EDITAR', entidad: 'Cabezal', entidadId: 0, despues: { gpsIds: d.cabezales } });
    return { message: 'Identificadores guardados' };
  }

  /** Última ubicación conocida de cada cabezal de la sede, con su viaje en ruta y hace cuánto se reportó. */
  async ultimas(ctx: Ctx) {
    const sucursalId = this.sucursal(ctx);
    const [velMax, sinSenal] = await Promise.all([this.parametros.numero('gps.velocidad_max'), this.parametros.numero('gps.sin_senal_horas')]);
    const ahora = Date.now();
    const cabezales = await this.prisma.cabezal.findMany({
      where: { activo: true, sucursalId, fechaBaja: null },
      select: {
        id: true, codigo: true, placa: true, estado: true,
        viajes: {
          where: { estado: 'EN_RUTA' }, take: 1,
          select: { id: true, numero: true, origen: true, destino: true, iniciadoEn: true, fechaCompromiso: true, piloto: { select: { empleado: { select: { nombres: true, apellidos: true } } } } },
        },
      },
      orderBy: { codigo: 'asc' },
    });
    const filas = await Promise.all(cabezales.map(async (c) => {
      const [gps, evento] = await Promise.all([
        this.prisma.posicionGps.findFirst({ where: { cabezalId: c.id }, orderBy: { fecha: 'desc' } }),
        this.prisma.eventoViaje.findFirst({ where: { viaje: { cabezalId: c.id }, latitud: { not: null }, longitud: { not: null } }, orderBy: { ocurridoEn: 'desc' }, select: { tipo: true, texto: true, latitud: true, longitud: true, ocurridoEn: true } }),
      ]);
      const usarEvento = evento && (!gps || evento.ocurridoEn > gps.fecha);
      const pos = usarEvento
        ? { fuente: 'REPORTE', fecha: evento.ocurridoEn, latitud: num(evento.latitud)!, longitud: num(evento.longitud)!, velocidad: null as number | null, rumbo: null as number | null, motorEncendido: null as boolean | null, detalle: evento.texto ?? evento.tipo }
        : gps ? { fuente: gps.fuente, fecha: gps.fecha, latitud: num(gps.latitud)!, longitud: num(gps.longitud)!, velocidad: num(gps.velocidad), rumbo: gps.rumbo, motorEncendido: gps.motorEncendido, detalle: null as string | null } : null;
      const v = c.viajes[0] ?? null;
      const horasSinSenal = pos ? Math.round(((ahora - pos.fecha.getTime()) / HORA) * 10) / 10 : null;
      return {
        cabezalId: c.id, codigo: c.codigo, placa: c.placa, estadoUnidad: c.estado, tieneGps: !!gps,
        posicion: pos ? { ...pos, fecha: pos.fecha.toISOString() } : null,
        horasSinSenal, sinSenal: !!v && (horasSinSenal == null || horasSinSenal > sinSenal), excesoVelocidad: pos?.velocidad != null && pos.velocidad > velMax,
        viaje: v ? { id: v.id, numero: v.numero, origen: v.origen, destino: v.destino, piloto: nombre(v.piloto.empleado), iniciadoEn: v.iniciadoEn?.toISOString() ?? null, fechaCompromiso: v.fechaCompromiso?.toISOString() ?? null } : null,
      };
    }));
    return {
      data: {
        velocidadMaxima: velMax, sinSenalHoras: sinSenal,
        resumen: {
          unidades: filas.length, enRuta: filas.filter((f) => f.viaje).length, conGps: filas.filter((f) => f.tieneGps).length,
          sinSenal: filas.filter((f) => f.sinSenal).length, sinUbicacion: filas.filter((f) => !f.posicion).length,
        },
        unidades: filas,
      },
    };
  }

  /** Recorrido de un cabezal en un período: km, paradas, excesos de velocidad y los puntos para dibujarlo. */
  async recorrido(ctx: Ctx, q: unknown) {
    const sucursalId = this.sucursal(ctx);
    const d = validar(recorridoZ, q);
    const cabezal = await this.prisma.cabezal.findFirst({ where: { id: d.cabezalId!, sucursalId }, select: { id: true, codigo: true, placa: true } });
    if (!cabezal) throw noEncontrado('Cabezal');
    const [velMax, paradaMin] = await Promise.all([this.parametros.numero('gps.velocidad_max'), this.parametros.numero('gps.parada_min')]);
    const rango = { gte: d.desde, lte: d.hasta };
    const gps = await this.prisma.posicionGps.findMany({ where: { cabezalId: cabezal.id, fecha: rango }, orderBy: { fecha: 'asc' }, take: 50_000, select: { fecha: true, latitud: true, longitud: true, velocidad: true } });
    let fuente: 'GPS' | 'REPORTES' = 'GPS';
    let puntos: Punto[] = gps.map((p) => ({ fecha: p.fecha, lat: num(p.latitud)!, lng: num(p.longitud)!, velocidad: num(p.velocidad) }));
    if (!puntos.length) {
      // Sin GPS: se arma con los reportes del piloto que traen ubicación (menos puntos, sin velocidad)
      fuente = 'REPORTES';
      const ev = await this.prisma.eventoViaje.findMany({ where: { viaje: { cabezalId: cabezal.id }, ocurridoEn: rango, latitud: { not: null }, longitud: { not: null } }, orderBy: { ocurridoEn: 'asc' }, select: { ocurridoEn: true, latitud: true, longitud: true } });
      puntos = ev.map((e) => ({ fecha: e.ocurridoEn, lat: num(e.latitud)!, lng: num(e.longitud)!, velocidad: null }));
    }
    const r = recorrido(puntos, velMax, paradaMin);
    // Con reportes del piloto la velocidad sale de puntos muy separados: no se marcan excesos
    const excesos = fuente === 'GPS' ? r.excesos : [];
    const viajes = await this.prisma.viaje.findMany({
      where: { cabezalId: cabezal.id, iniciadoEn: { not: null, lte: d.hasta }, estado: { not: 'CANCELADO' }, OR: [{ fechaLlegada: null }, { fechaLlegada: { gte: d.desde } }] },
      select: { id: true, numero: true, origen: true, destino: true, iniciadoEn: true, fechaLlegada: true }, orderBy: { iniciadoEn: 'asc' },
    });
    const iso = (x: Date) => x.toISOString();
    return {
      data: {
        cabezal, fuente, velocidadMaxima: velMax, paradaMinutos: paradaMin,
        resumen: { puntos: r.puntos, km: r.km, velocidadMaxima: fuente === 'GPS' ? r.velocidadMaxima : null, excesos: excesos.length, paradas: r.paradas.length, minutosDetenido: r.paradas.reduce((a, p) => a + p.minutos, 0) },
        excesos: excesos.map((e) => ({ ...e, desde: iso(e.desde), hasta: iso(e.hasta) })),
        paradas: r.paradas.map((p) => ({ ...p, desde: iso(p.desde), hasta: iso(p.hasta) })),
        viajes: viajes.map((v) => ({ ...v, iniciadoEn: v.iniciadoEn ? iso(v.iniciadoEn) : null, fechaLlegada: v.fechaLlegada ? iso(v.fechaLlegada) : null })),
        trazo: reducir(puntos.sort((a, b) => a.fecha.getTime() - b.fecha.getTime()), MAX_PUNTOS_MAPA).map((p) => ({ fecha: iso(p.fecha), lat: p.lat, lng: p.lng, velocidad: p.velocidad })),
      },
    };
  }

  /** Campana: excesos de velocidad de las últimas 24 h y cabezales en ruta sin señal (solo los que tienen GPS). */
  async avisos(ctx: Ctx) {
    const out: { id: string; tipo: string; nivel: 'info' | 'aviso' | 'critico'; titulo: string; detalle: string; ruta: string }[] = [];
    if (!ctx.sucursalId) return out;
    const sucursalId = ctx.sucursalId;
    const [velMax, sinSenal] = await Promise.all([this.parametros.numero('gps.velocidad_max'), this.parametros.numero('gps.sin_senal_horas')]);
    const ahora = Date.now();
    const dia = aYmd(fechaContable());
    const excesos = await this.prisma.posicionGps.groupBy({
      by: ['cabezalId'], where: { cabezal: { sucursalId }, fecha: { gte: new Date(ahora - 24 * HORA) }, velocidad: { gt: velMax } }, _count: true, _max: { velocidad: true },
    });
    if (excesos.length) {
      const cods = await this.prisma.cabezal.findMany({ where: { id: { in: excesos.map((e) => e.cabezalId) } }, select: { id: true, codigo: true } });
      const cod = new Map(cods.map((c) => [c.id, c.codigo]));
      out.push({
        id: `gps-excesos:${dia}:${excesos.map((e) => e.cabezalId).join('-')}`, tipo: 'gps', nivel: 'aviso',
        titulo: `${excesos.length} unidad(es) pasaron de ${velMax} km/h en las últimas 24 h`,
        detalle: excesos.map((e) => `${cod.get(e.cabezalId)}: hasta ${num(e._max.velocidad)} km/h`).join(', '), ruta: '/home/rastreo',
      });
    }
    const enRuta = await this.prisma.viaje.findMany({
      where: { sucursalId, estado: 'EN_RUTA', cabezal: { posiciones: { some: { fecha: { gte: new Date(ahora - 7 * 24 * HORA) } } } } },
      select: { numero: true, cabezal: { select: { id: true, codigo: true } } },
    });
    const mudos: string[] = [];
    for (const v of enRuta) {
      const u = await this.prisma.posicionGps.findFirst({ where: { cabezalId: v.cabezal.id }, orderBy: { fecha: 'desc' }, select: { fecha: true } });
      if (!u || (ahora - u.fecha.getTime()) / HORA > sinSenal) mudos.push(`${v.cabezal.codigo} (${v.numero})`);
    }
    if (mudos.length) out.push({ id: `gps-sin-senal:${dia}:${mudos.join('-')}`, tipo: 'gps', nivel: 'critico', titulo: `${mudos.length} unidad(es) en ruta sin señal hace más de ${sinSenal} h`, detalle: `${mudos.join(', ')}. Llame al piloto.`, ruta: '/home/rastreo' });
    out.push(...(await this.geocercas.avisos(ctx)));
    return out;
  }

}
