/**
 * CUMPLIMIENTO por sede: documentos de cada cabezal y remolque, licencias de los pilotos y horas de servicio y descanso.
 * También da la regla de descanso que usa VIAJES al iniciar (función `revisarDescanso`).
 * Lógica de cálculo en cumplimiento.logica.ts; aquí solo se juntan los datos.
 */
import { Injectable } from '@nestjs/common';
import { Ctx, tienePermiso } from '../../common/auth/tipos';
import { reglaNegocio } from '../../common/errors';
import { aYmd, fechaContable } from '../../common/fecha';
import { ParametrosService } from '../../common/parametros/parametros.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { documentosUnidad, estadoDocumento, estadoServicio, horasServicio, LimitesServicio, TramoServicio } from './cumplimiento.logica';

const DIA = 86_400_000;
const nombre = (e: { nombres: string; apellidos: string }) => `${e.nombres} ${e.apellidos}`;
const lista = (v: string) => v.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
const NOMBRE_DOC: Record<string, string> = {
  SEGURO: 'Seguro', TARJETA_CIRCULACION: 'Tarjeta de circulación', CALCOMANIA: 'Calcomanía', PERMISO_PESO: 'Permiso de peso', REVISION: 'Revisión técnica', OTRO: 'Otro',
};

type Db = PrismaService | Tx;

/** Tramos de servicio (viajes iniciados) de los pilotos que tocan los 7 días anteriores a `ahora`, más el último terminado. */
export async function tramosPilotos(db: Db, pilotoIds: number[], ahora: Date, excluirViajeId?: number) {
  const desde = new Date(ahora.getTime() - 7 * DIA);
  const viajes = await db.viaje.findMany({
    where: {
      pilotoId: { in: pilotoIds }, iniciadoEn: { not: null, lte: ahora }, estado: { not: 'CANCELADO' },
      ...(excluirViajeId ? { id: { not: excluirViajeId } } : {}),
      OR: [{ fechaLlegada: null }, { fechaLlegada: { gte: desde } }],
    },
    select: { id: true, numero: true, pilotoId: true, iniciadoEn: true, fechaLlegada: true, estado: true },
  });
  const m = new Map<number, (TramoServicio & { numero: string })[]>();
  for (const v of viajes) {
    // Un viaje FINALIZADO sin llegada registrada no cuenta como abierto
    if (!v.fechaLlegada && v.estado !== 'EN_RUTA') continue;
    const t = { inicio: v.iniciadoEn!, fin: v.fechaLlegada, numero: v.numero };
    m.set(v.pilotoId, [...(m.get(v.pilotoId) ?? []), t]);
  }
  return m;
}

export async function limitesServicio(parametros: ParametrosService): Promise<LimitesServicio & { exigir: boolean }> {
  const [maxHorasDia, maxHorasSemana, descansoMinHoras, exigir] = await Promise.all([
    parametros.numero('pilotos.max_horas_dia'), parametros.numero('pilotos.max_horas_semana'), parametros.numero('pilotos.descanso_min_horas'), parametros.booleano('pilotos.exigir_descanso'),
  ]);
  return { maxHorasDia, maxHorasSemana, descansoMinHoras, exigir };
}

/**
 * Regla de descanso al iniciar un viaje (no mira el viaje que se está iniciando): `bloqueo` si el piloto no puede salir
 * aún (jornada completa sin descanso o semana pasada); `aviso` si sale dentro de una jornada ya empezada.
 */
export async function revisarDescanso(db: Db, pilotoId: number, fecha: Date, viajeId: number, l: LimitesServicio) {
  const tramos = (await tramosPilotos(db, [pilotoId], fecha, viajeId)).get(pilotoId) ?? [];
  const h = horasServicio(tramos, fecha, l.descansoMinHoras);
  const e = estadoServicio(h, l);
  const bloqueo = e.estado === 'DESCANSANDO' || e.estado === 'EXCEDIDO' ? e : null;
  const aviso = !bloqueo && h.jornadaHoras > 0 ? `El piloto sale con ${h.jornadaHoras} h de jornada sin descanso: le quedan ${e.horasRestantes} h` : null;
  return { bloqueo, aviso };
}

@Injectable()
export class CumplimientoService {
  constructor(private readonly prisma: PrismaService, private readonly parametros: ParametrosService) {}

  private sucursal(ctx: Ctx) {
    if (!ctx.sucursalId) throw reglaNegocio('SUCURSAL_REQUERIDA', 'Elija la sede de trabajo');
    return ctx.sucursalId;
  }

  private async reglasDocs() {
    const [cab, rem, avisar] = await Promise.all([
      this.parametros.texto('cumplimiento.docs_cabezal'), this.parametros.texto('cumplimiento.docs_remolque'), this.parametros.numero('flota.aviso_documentos_dias'),
    ]);
    return { cab: lista(cab), rem: lista(rem), avisar };
  }

  /** Documentos de cada cabezal de la sede y de los remolques que usó (o están libres), con su estado. */
  async documentos(ctx: Ctx) {
    const sucursalId = this.sucursal(ctx);
    const { cab, rem, avisar } = await this.reglasDocs();
    const hoy = fechaContable();
    const docSel = { where: { activo: true }, select: { id: true, tipo: true, numero: true, vence: true, emisor: true } } as const;
    const [cabezales, remolques] = await Promise.all([
      this.prisma.cabezal.findMany({ where: { activo: true, sucursalId, fechaBaja: null }, select: { id: true, codigo: true, placa: true, estado: true, documentos: docSel }, orderBy: { codigo: 'asc' } }),
      this.prisma.remolque.findMany({ where: { activo: true, fechaBaja: null }, select: { id: true, codigo: true, placa: true, tipo: true, estado: true, documentos: docSel }, orderBy: { codigo: 'asc' } }),
    ]);
    const fila = (u: { id: number; codigo: string; placa: string; estado: string; documentos: { id: number; tipo: string; numero: string | null; vence: Date }[] }, clase: 'CABEZAL' | 'REMOLQUE', req: string[]) => {
      const r = documentosUnidad(u.documentos, req, hoy, avisar);
      return {
        clase, id: u.id, codigo: u.codigo, placa: u.placa, estadoUnidad: u.estado, cumplimiento: r.cumplimiento, estado: r.estado,
        documentos: r.documentos.map((d) => ({ ...d, nombre: NOMBRE_DOC[d.tipo] ?? d.tipo, vence: d.vence ? aYmd(d.vence) : null })),
      };
    };
    const unidades = [...cabezales.map((c) => fila(c, 'CABEZAL', cab)), ...remolques.map((x) => fila(x, 'REMOLQUE', rem))];
    const docs = unidades.flatMap((u) => u.documentos.filter((d) => d.requerido || d.estado !== 'FALTA'));
    const cuenta = (e: string) => docs.filter((d) => d.estado === e).length;
    const requeridos = unidades.flatMap((u) => u.documentos.filter((d) => d.requerido));
    return {
      data: {
        avisarDias: avisar, requeridos: { cabezal: cab, remolque: rem },
        resumen: {
          unidades: unidades.length, alDia: unidades.filter((u) => u.estado === 'VIGENTE').length,
          vigentes: cuenta('VIGENTE'), porVencer: cuenta('POR_VENCER'), vencidos: cuenta('VENCIDO'), faltan: cuenta('FALTA'),
          cumplimiento: requeridos.length ? Math.round((requeridos.filter((d) => d.estado === 'VIGENTE' || d.estado === 'POR_VENCER').length / requeridos.length) * 100) : 100,
        },
        unidades,
      },
    };
  }

  /** Pilotos de la sede: licencia, horas de servicio (24 h y 7 días), descanso y si pueden salir ya. */
  async pilotos(ctx: Ctx) {
    const sucursalId = this.sucursal(ctx);
    const ahora = new Date();
    const hoy = fechaContable(ahora);
    const [l, avisar] = await Promise.all([limitesServicio(this.parametros), this.parametros.numero('flota.aviso_documentos_dias')]);
    const pilotos = await this.prisma.piloto.findMany({
      where: { activo: true, empleado: { sucursalId, estado: 'ACTIVO' } },
      select: { id: true, licenciaTipo: true, licenciaNumero: true, licenciaVence: true, empleado: { select: { nombres: true, apellidos: true, telefono: true } } },
    });
    const tramos = await tramosPilotos(this.prisma, pilotos.map((p) => p.id), ahora);
    const filas = pilotos.map((p) => {
      const t = tramos.get(p.id) ?? [];
      const h = horasServicio(t, ahora, l.descansoMinHoras);
      const s = estadoServicio(h, l);
      const lic = estadoDocumento(p.licenciaVence, hoy, avisar);
      const enCurso = t.find((x) => !x.fin);
      return {
        id: p.id, nombre: nombre(p.empleado), telefono: p.empleado.telefono,
        licencia: { tipo: p.licenciaTipo, numero: p.licenciaNumero, vence: aYmd(p.licenciaVence), ...lic },
        ...h, viajeEnCurso: enCurso?.numero ?? null, viajes7d: t.length,
        servicio: s.estado, motivo: s.motivo, disponibleEnHoras: s.disponibleEnHoras, horasRestantes: s.horasRestantes,
        puedeSalir: s.estado === 'DISPONIBLE' && lic.estado !== 'VENCIDO',
      };
    }).sort((a, b) => a.nombre.localeCompare(b.nombre));
    return {
      data: {
        limites: l,
        resumen: {
          pilotos: filas.length, disponibles: filas.filter((f) => f.puedeSalir).length, enRuta: filas.filter((f) => f.servicio === 'EN_RUTA').length,
          descansando: filas.filter((f) => f.servicio === 'DESCANSANDO').length, excedidos: filas.filter((f) => f.servicio === 'EXCEDIDO').length,
          licenciasPorVencer: filas.filter((f) => f.licencia.estado === 'POR_VENCER').length, licenciasVencidas: filas.filter((f) => f.licencia.estado === 'VENCIDO').length,
        },
        pilotos: filas,
      },
    };
  }

  /** Campana: documentos y licencias vencidos o por vencer, pilotos pasados de horas. */
  async avisos(ctx: Ctx) {
    const puede = (p: string) => tienePermiso(ctx.usuario, p);
    const out: { id: string; tipo: string; nivel: 'info' | 'aviso' | 'critico'; titulo: string; detalle: string; ruta: string }[] = [];
    if (!ctx.sucursalId) return out;
    const dia = aYmd(fechaContable());
    if (puede('flota.ver')) {
      const { data } = await this.documentos(ctx);
      const de = (e: string) => data.unidades.flatMap((u) => u.documentos.filter((d) => (d.requerido || e !== 'FALTA') && d.estado === e).map((d) => `${u.codigo} (${d.nombre.toLowerCase()})`));
      const vencidos = de('VENCIDO');
      const faltan = de('FALTA');
      const pronto = de('POR_VENCER');
      if (vencidos.length) out.push({ id: `docs-vencidos:${dia}:${vencidos.length}`, tipo: 'documento', nivel: 'critico', titulo: `${vencidos.length} documento(s) de unidades vencido(s)`, detalle: `${vencidos.slice(0, 4).join(', ')}${vencidos.length > 4 ? '…' : ''}. Esas unidades no pueden salir.`, ruta: '/home/cumplimiento' });
      if (faltan.length) out.push({ id: `docs-faltan:${dia}:${faltan.length}`, tipo: 'documento', nivel: 'aviso', titulo: `${faltan.length} documento(s) obligatorio(s) sin registrar`, detalle: `${faltan.slice(0, 4).join(', ')}${faltan.length > 4 ? '…' : ''}.`, ruta: '/home/cumplimiento' });
      if (pronto.length) out.push({ id: `docs-por-vencer:${dia}:${pronto.length}`, tipo: 'documento', nivel: 'aviso', titulo: `${pronto.length} documento(s) vencen en los próximos ${data.avisarDias} días`, detalle: `${pronto.slice(0, 4).join(', ')}${pronto.length > 4 ? '…' : ''}.`, ruta: '/home/cumplimiento' });
    }
    if (puede('pilotos.ver')) {
      const { data } = await this.pilotos(ctx);
      const venc = data.pilotos.filter((p) => p.licencia.estado === 'VENCIDO');
      const pronto = data.pilotos.filter((p) => p.licencia.estado === 'POR_VENCER');
      const exc = data.pilotos.filter((p) => p.servicio === 'EXCEDIDO');
      if (venc.length) out.push({ id: `licencias-vencidas:${dia}:${venc.length}`, tipo: 'documento', nivel: 'critico', titulo: `${venc.length} licencia(s) de piloto vencida(s)`, detalle: `${venc.map((p) => p.nombre).join(', ')}: no pueden salir a viaje.`, ruta: '/home/cumplimiento?tab=pilotos' });
      if (pronto.length) out.push({ id: `licencias-por-vencer:${dia}:${pronto.length}`, tipo: 'documento', nivel: 'aviso', titulo: `${pronto.length} licencia(s) de piloto por vencer`, detalle: pronto.map((p) => `${p.nombre} (${p.licencia.dias} días)`).join(', '), ruta: '/home/cumplimiento?tab=pilotos' });
      if (exc.length) out.push({ id: `pilotos-excedidos:${dia}:${exc.map((p) => p.id).join('-')}`, tipo: 'pilotos', nivel: 'critico', titulo: `${exc.length} piloto(s) pasado(s) de sus horas de servicio`, detalle: exc.map((p) => `${p.nombre}: ${p.motivo}`).join('; '), ruta: '/home/cumplimiento?tab=pilotos' });
    }
    return out;
  }
}
