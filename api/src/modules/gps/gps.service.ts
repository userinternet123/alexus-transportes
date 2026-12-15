/**
 * RASTREO GPS por sede: recibe posiciones (proveedor de GPS o app del piloto), da la última ubicación de cada cabezal
 * (GPS o, si no tiene, el último reporte del piloto con ubicación), el recorrido de un período con paradas y excesos,
 * y avisa de excesos de velocidad y unidades en ruta sin señal.
 */
import { Injectable } from '@nestjs/common';
import { Ctx } from '../../common/auth/tipos';
import { noEncontrado, reglaNegocio } from '../../common/errors';
import { aYmd, fechaContable } from '../../common/fecha';
import { D } from '../../common/money';
import { ParametrosService } from '../../common/parametros/parametros.service';
import { validar } from '../../common/pipes/zod';
import { PrismaService } from '../../common/prisma/prisma.service';
import { lotePosicionesZ, Punto, recorrido, recorridoZ } from './gps.logica';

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
  constructor(private readonly prisma: PrismaService, private readonly parametros: ParametrosService) {}

  private sucursal(ctx: Ctx) {
    if (!ctx.sucursalId) throw reglaNegocio('SUCURSAL_REQUERIDA', 'Elija la sede de trabajo');
    return ctx.sucursalId;
  }

  /** Lote de posiciones. Las repetidas (mismo cabezal y hora) se ignoran; cada una se liga al viaje en ruta del cabezal. */
  async registrar(ctx: Ctx, body: unknown) {
    const d = validar(lotePosicionesZ, body);
    const limite = new Date(Date.now() + 10 * 60_000);
    if (d.posiciones.some((p) => p.fecha > limite)) throw reglaNegocio('FECHA_FUTURA', 'Hay posiciones con hora en el futuro: revise el reloj del equipo');
    const placas = [...new Set(d.posiciones.filter((p) => !p.cabezalId && p.placa).map((p) => p.placa!.toUpperCase().replace(/\s+/g, '')))];
    const ids = [...new Set(d.posiciones.map((p) => p.cabezalId).filter((x): x is number => x != null))];
    const cabezales = await this.prisma.cabezal.findMany({
      where: { activo: true, OR: [{ id: { in: ids } }, { placa: { in: placas, mode: 'insensitive' } }], ...(ctx.sucursalId ? { sucursalId: ctx.sucursalId } : {}) },
      select: { id: true, placa: true },
    });
    const porPlaca = new Map(cabezales.map((c) => [c.placa.toUpperCase().replace(/\s+/g, ''), c.id]));
    const validos = new Set(cabezales.map((c) => c.id));
    const desconocidos = new Set<string>();
    const filas = d.posiciones.flatMap((p) => {
      const cabezalId = p.cabezalId ?? porPlaca.get(p.placa!.toUpperCase().replace(/\s+/g, ''));
      if (!cabezalId || !validos.has(cabezalId)) { desconocidos.add(p.cabezalId ? `#${p.cabezalId}` : p.placa!); return []; }
      return [{ ...p, cabezalId }];
    });
    if (desconocidos.size) throw reglaNegocio('CABEZAL_DESCONOCIDO', `No se reconocen estas unidades en la sede: ${[...desconocidos].slice(0, 10).join(', ')}`);

    // Viaje en ruta (o que estuvo en ruta a esa hora) de cada cabezal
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
        velocidad: f.velocidad ?? null, rumbo: f.rumbo ?? null, odometro: f.odometro ?? null, motorEncendido: f.motorEncendido ?? null, fuente: d.fuente,
      })),
      skipDuplicates: true,
    });
    return { data: { recibidas: filas.length, nuevas: r.count, repetidas: filas.length - r.count }, message: `${r.count} posición(es) registrada(s)` };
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
    return out;
  }

}
