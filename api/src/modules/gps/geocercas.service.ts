// ─────────────────────────────────────────────────────────────────────────────
// Geocercas: lugares que importan (clientes, predio propio, puertos, aduanas, zonas de riesgo). De las posiciones GPS
// salen las visitas: cuándo llegó y salió cada unidad, cuánto esperó (estadía que se puede cobrar al cliente) y las
// entradas a zonas de riesgo. Todo se calcula al consultar, así las posiciones que llegan tarde también cuentan.
// ─────────────────────────────────────────────────────────────────────────────
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../common/audit/audit.service';
import { Ctx } from '../../common/auth/tipos';
import { noEncontrado, reglaNegocio } from '../../common/errors';
import { aYmd, fechaContable } from '../../common/fecha';
import { ParametrosService } from '../../common/parametros/parametros.service';
import { validar } from '../../common/pipes/zod';
import { PrismaService } from '../../common/prisma/prisma.service';
import { caja, Cerca, dentro, geocercaZ, minutos, TIPOS_CON_ESTADIA, TipoGeocerca, visitas, visitasZ } from './geocercas.logica';

const HUECO_MIN = 30;
const MAX_PUNTOS = 60_000;
const n = (v: unknown) => Number(v);
const nombreTercero = (t: { nombreComercial: string | null; razonSocial: string | null; nombres: string | null; apellidos: string | null }) =>
  t.nombreComercial || t.razonSocial || [t.nombres, t.apellidos].filter(Boolean).join(' ') || '—';

@Injectable()
export class GeocercasService {
  constructor(private readonly prisma: PrismaService, private readonly parametros: ParametrosService, private readonly audit: AuditService) {}

  private sucursal(ctx: Ctx) {
    if (!ctx.sucursalId) throw reglaNegocio('SUCURSAL_REQUERIDA', 'Elija la sede de trabajo');
    return ctx.sucursalId;
  }

  private async clientes(ids: (number | null)[]) {
    const lista = [...new Set(ids.filter((x): x is number => x != null))];
    if (!lista.length) return new Map<number, string>();
    const ts = await this.prisma.tercero.findMany({ where: { id: { in: lista } }, select: { id: true, nombreComercial: true, razonSocial: true, nombres: true, apellidos: true } });
    return new Map(ts.map((t) => [t.id, nombreTercero(t)]));
  }

  /** Geocercas de la sede y qué unidades están adentro ahora (según su última posición). */
  async listar(ctx: Ctx) {
    const sucursalId = this.sucursal(ctx);
    const gs = await this.prisma.geocerca.findMany({ where: { sucursalId }, orderBy: [{ activo: 'desc' }, { nombre: 'asc' }] });
    const cab = await this.prisma.cabezal.findMany({ where: { sucursalId, activo: true }, select: { id: true, codigo: true } });
    const ultimas = await Promise.all(cab.map((c) => this.prisma.posicionGps.findFirst({ where: { cabezalId: c.id }, orderBy: { fecha: 'desc' }, select: { latitud: true, longitud: true, fecha: true } }).then((p) => ({ ...c, p }))));
    const nombres = await this.clientes(gs.map((g) => g.terceroId));
    return {
      data: gs.map((g) => {
        const cerca = { id: g.id, latitud: n(g.latitud), longitud: n(g.longitud), radioM: g.radioM };
        return {
          id: g.id, nombre: g.nombre, tipo: g.tipo, latitud: cerca.latitud, longitud: cerca.longitud, radioM: g.radioM, activo: g.activo,
          terceroId: g.terceroId, cliente: g.terceroId ? nombres.get(g.terceroId) ?? null : null,
          adentro: g.activo ? ultimas.filter((u) => u.p && dentro(cerca, { lat: n(u.p.latitud), lng: n(u.p.longitud) })).map((u) => u.codigo) : [],
        };
      }),
    };
  }

  async crear(ctx: Ctx, body: unknown) {
    const sucursalId = this.sucursal(ctx);
    const d = validar(geocercaZ, body);
    await this.revisarCliente(d.terceroId);
    const g = await this.prisma.geocerca.create({ data: { sucursalId, nombre: d.nombre, tipo: d.tipo, latitud: d.latitud, longitud: d.longitud, radioM: d.radioM, terceroId: d.terceroId ?? null, activo: d.activo ?? true, creadoPorId: ctx.usuario.sub } });
    await this.audit.registrar(ctx, { accion: 'CREAR', entidad: 'Geocerca', entidadId: g.id, despues: d });
    return { data: { id: g.id }, message: `Geocerca «${d.nombre}» creada` };
  }

  async editar(ctx: Ctx, id: number, body: unknown) {
    const sucursalId = this.sucursal(ctx);
    const antes = await this.prisma.geocerca.findFirst({ where: { id, sucursalId } });
    if (!antes) throw noEncontrado('Geocerca');
    const d = validar(geocercaZ.partial(), body);
    if (d.terceroId !== undefined) await this.revisarCliente(d.terceroId);
    await this.prisma.geocerca.update({ where: { id }, data: d });
    await this.audit.registrar(ctx, { accion: 'EDITAR', entidad: 'Geocerca', entidadId: id, antes: { nombre: antes.nombre, radioM: antes.radioM, activo: antes.activo }, despues: d });
    return { message: 'Geocerca actualizada' };
  }

  private async revisarCliente(id: number | null | undefined) {
    if (id && !(await this.prisma.tercero.findFirst({ where: { id, esCliente: true }, select: { id: true } }))) throw reglaNegocio('CLIENTE_NO_EXISTE', 'El cliente no existe');
  }

  /** Visitas calculadas de las posiciones del período (sede actual). */
  private async calcular(sucursalId: number, desde: Date, hasta: Date, filtro: { cabezalId?: number; geocercaId?: number } = {}) {
    const gs = await this.prisma.geocerca.findMany({ where: { sucursalId, activo: true, ...(filtro.geocercaId ? { id: filtro.geocercaId } : {}) } });
    if (!gs.length) return { gs, lista: [] as ReturnType<typeof visitas> };
    const cercas: Cerca[] = gs.map((g) => ({ id: g.id, latitud: n(g.latitud), longitud: n(g.longitud), radioM: g.radioM }));
    const puntos = await this.prisma.posicionGps.findMany({
      where: {
        cabezal: { sucursalId }, ...(filtro.cabezalId ? { cabezalId: filtro.cabezalId } : {}),
        fecha: { gte: new Date(desde.getTime() - HUECO_MIN * 60_000), lte: hasta },
        OR: cercas.map((c) => { const b = caja(c); return { latitud: { gte: b.latMin, lte: b.latMax }, longitud: { gte: b.lngMin, lte: b.lngMax } }; }),
      },
      select: { cabezalId: true, fecha: true, latitud: true, longitud: true, viajeId: true },
      orderBy: { fecha: 'asc' }, take: MAX_PUNTOS,
    });
    const minMin = await this.parametros.numero('gps.geocerca_min_minutos');
    const tipo = new Map(gs.map((g) => [g.id, g.tipo as TipoGeocerca]));
    const todas = visitas(cercas, puntos.map((p) => ({ cabezalId: p.cabezalId, fecha: p.fecha, lat: n(p.latitud), lng: n(p.longitud), viajeId: p.viajeId })), HUECO_MIN, 0);
    // Solo se traen las posiciones cercanas a las geocercas: una visita que quedó abierta se cierra con la primera
    // posición posterior de la unidad (aunque esté lejos), o en la última adentro si pasó mucho tiempo sin datos.
    const cercaDe = new Map(cercas.map((c) => [c.id, c]));
    for (const v of todas.filter((x) => x.salida === null)) {
      const sig = await this.prisma.posicionGps.findFirst({ where: { cabezalId: v.cabezalId, fecha: { gt: v.ultimo } }, orderBy: { fecha: 'asc' }, select: { fecha: true, latitud: true, longitud: true } });
      if (!sig || dentro(cercaDe.get(v.geocercaId)!, { lat: n(sig.latitud), lng: n(sig.longitud) })) continue;
      v.salida = sig.fecha.getTime() - v.ultimo.getTime() <= HUECO_MIN * 60_000 ? sig.fecha : v.ultimo;
    }
    // Pasar de largo no es visita, salvo en zonas de riesgo (ahí cuenta cualquier entrada)
    const lista = todas.filter((v) => (v.salida ?? hasta) >= desde && (tipo.get(v.geocercaId) === 'ZONA_RIESGO' || v.salida === null || minutos(v) >= minMin));
    return { gs, lista };
  }

  async visitas(ctx: Ctx, q: unknown) {
    const sucursalId = this.sucursal(ctx);
    const d = validar(visitasZ, q);
    const { gs, lista } = await this.calcular(sucursalId, d.desde, d.hasta, d);
    const libreMin = (await this.parametros.numero('gps.estadia_libre_horas')) * 60;
    const porId = new Map(gs.map((g) => [g.id, g]));
    const [cabs, viajes] = await Promise.all([
      this.prisma.cabezal.findMany({ where: { id: { in: [...new Set(lista.map((v) => v.cabezalId))] } }, select: { id: true, codigo: true, placa: true } }),
      this.prisma.viaje.findMany({ where: { id: { in: [...new Set(lista.map((v) => v.viajeId).filter((x): x is number => x != null))] } }, select: { id: true, numero: true, clienteId: true, fechaCompromiso: true } }),
    ]);
    const cab = new Map(cabs.map((c) => [c.id, c]));
    const via = new Map(viajes.map((v) => [v.id, v]));
    const nombres = await this.clientes([...gs.map((g) => g.terceroId), ...viajes.map((v) => v.clienteId)]);
    const ahora = new Date();
    const filas = lista.map((v) => {
      const g = porId.get(v.geocercaId)!;
      const vj = v.viajeId ? via.get(v.viajeId) : undefined;
      const mins = minutos(v, ahora);
      const conEstadia = TIPOS_CON_ESTADIA.includes(g.tipo as TipoGeocerca);
      const delViaje = Boolean(vj && g.terceroId && vj.clienteId === g.terceroId);
      return {
        geocercaId: g.id, geocerca: g.nombre, tipo: g.tipo, cabezalId: v.cabezalId, cabezal: cab.get(v.cabezalId)?.codigo ?? `#${v.cabezalId}`,
        viajeId: v.viajeId, viaje: vj?.numero ?? null, cliente: vj ? nombres.get(vj.clienteId) ?? null : null, delViaje,
        // Llegada al cliente del viaje según GPS, contra la hora comprometida
        aTiempo: delViaje && vj?.fechaCompromiso ? v.entrada <= vj.fechaCompromiso : null,
        entrada: v.entrada, salida: v.salida, adentro: v.salida === null, minutos: mins,
        estadiaMin: conEstadia ? Math.max(0, mins - libreMin) : 0,
      };
    }).sort((a, b) => b.entrada.getTime() - a.entrada.getTime());
    const conEstadia = filas.filter((f) => f.estadiaMin > 0);
    const porLugar = [...porId.values()].map((g) => {
      const vs = filas.filter((f) => f.geocercaId === g.id && !f.adentro);
      return { geocercaId: g.id, geocerca: g.nombre, tipo: g.tipo, visitas: filas.filter((f) => f.geocercaId === g.id).length, promedioMin: vs.length ? Math.round(vs.reduce((s, f) => s + f.minutos, 0) / vs.length) : null, estadiaMin: vs.reduce((s, f) => s + f.estadiaMin, 0) };
    }).filter((x) => x.visitas).sort((a, b) => b.visitas - a.visitas);
    return {
      data: {
        libreHoras: libreMin / 60,
        resumen: {
          visitas: filas.length, adentroAhora: filas.filter((f) => f.adentro).length,
          conEstadia: conEstadia.length, horasEstadia: Math.round((conEstadia.reduce((s, f) => s + f.estadiaMin, 0) / 60) * 10) / 10,
          zonaRiesgo: filas.filter((f) => f.tipo === 'ZONA_RIESGO').length,
        },
        porLugar, visitas: filas.slice(0, 500),
      },
    };
  }

  /** Campana: entradas a zonas de riesgo en 24 h y unidades que ya pasaron su tiempo libre en cliente, puerto o aduana. */
  async avisos(ctx: Ctx) {
    const out: { id: string; tipo: string; nivel: 'info' | 'aviso' | 'critico'; titulo: string; detalle: string; ruta: string }[] = [];
    if (!ctx.sucursalId) return out;
    const ahora = new Date();
    const { gs, lista } = await this.calcular(ctx.sucursalId, new Date(ahora.getTime() - 24 * 3_600_000), ahora);
    if (!lista.length) return out;
    const libreMin = (await this.parametros.numero('gps.estadia_libre_horas')) * 60;
    const g = new Map(gs.map((x) => [x.id, x]));
    const cods = new Map((await this.prisma.cabezal.findMany({ where: { id: { in: lista.map((v) => v.cabezalId) } }, select: { id: true, codigo: true } })).map((c) => [c.id, c.codigo]));
    const dia = aYmd(fechaContable());
    const riesgo = lista.filter((v) => g.get(v.geocercaId)?.tipo === 'ZONA_RIESGO');
    if (riesgo.length) {
      out.push({
        id: `geocerca-riesgo:${dia}:${riesgo.map((v) => `${v.cabezalId}-${v.geocercaId}-${v.entrada.getTime()}`).join('.')}`, tipo: 'gps', nivel: 'critico',
        titulo: `${riesgo.length} entrada(s) a zonas de riesgo en 24 h`,
        detalle: riesgo.map((v) => `${cods.get(v.cabezalId)} en ${g.get(v.geocercaId)?.nombre}${v.salida ? '' : ' (sigue adentro)'}`).join(', '), ruta: '/home/rastreo?tab=geocercas',
      });
    }
    const esperando = lista.filter((v) => v.salida === null && TIPOS_CON_ESTADIA.includes(g.get(v.geocercaId)?.tipo as TipoGeocerca) && minutos(v, ahora) > libreMin);
    if (esperando.length) {
      out.push({
        id: `geocerca-estadia:${dia}:${esperando.map((v) => `${v.cabezalId}-${v.geocercaId}`).join('.')}`, tipo: 'gps', nivel: 'aviso',
        titulo: `${esperando.length} unidad(es) en estadía (más de ${libreMin / 60} h esperando)`,
        detalle: `${esperando.map((v) => `${cods.get(v.cabezalId)} en ${g.get(v.geocercaId)?.nombre}: ${Math.round(minutos(v, ahora) / 6) / 10} h`).join(', ')}. Avise al cliente: la estadía se puede cobrar.`,
        ruta: '/home/rastreo?tab=geocercas',
      });
    }
    return out;
  }
}
