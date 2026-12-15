/**
 * INCIDENTES Y MULTAS (lógica pura, sin base de datos).
 *
 * Cuánto le cuesta a la empresa un incidente:
 *   costo total   = multa (si no la absorbió el piloto) + daños fuera del taller + la orden de taller de la reparación
 *   recuperado    = lo que pagó el seguro o el tercero + lo que se le descuenta al piloto
 *   costo neto    = costo total − recuperado (nunca negativo)
 *
 * Para el costo por km no se cuenta dos veces: la orden de taller ya está en «Taller y repuestos» y una multa que ya es
 * gasto de un viaje ya está en ese viaje. Lo que se recupera de una reparación sí rebaja el costo de la flota.
 */
import { z } from 'zod';
import { D, Decimal, Num, r2, suma, ZERO } from '../../common/money';
import { evidenciasZ, zLatitud, zLongitud } from '../../common/evidencias';
import { zIdOpt, zNum } from '../../common/pipes/zod';

export const TIPOS = ['ACCIDENTE', 'MULTA', 'ROBO', 'DANO_CARGA', 'DANO_UNIDAD', 'DANO_TERCEROS', 'OTRO'] as const;
export const NOMBRE_TIPO: Record<(typeof TIPOS)[number], string> = {
  ACCIDENTE: 'Accidente', MULTA: 'Multa', ROBO: 'Robo o asalto', DANO_CARGA: 'Daño a la carga', DANO_UNIDAD: 'Daño a la unidad', DANO_TERCEROS: 'Daño a terceros', OTRO: 'Otro',
};
export const GRAVEDADES = ['LEVE', 'MODERADA', 'GRAVE'] as const;
export const RESPONSABLES = ['POR_DETERMINAR', 'PILOTO', 'EMPRESA', 'TERCERO'] as const;
export const RECLAMOS = ['NO_APLICA', 'EN_TRAMITE', 'APROBADO', 'RECHAZADO', 'PAGADO'] as const;
const DIA = 86_400_000;

const texto = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const zFecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha no válida (AAAA-MM-DD)').transform((s) => new Date(`${s}T00:00:00.000Z`));
const monto = zNum(z.number().nonnegative('No puede ser negativo').max(10_000_000).multipleOf(0.01, 'Máximo 2 decimales').optional().nullable());

const campos = {
  tipo: z.enum(TIPOS),
  gravedad: z.enum(GRAVEDADES).default('LEVE'),
  fecha: z.coerce.date({ errorMap: () => ({ message: 'Fecha y hora no válidas' }) }),
  lugar: texto(200),
  latitud: zLatitud.optional().nullable(),
  longitud: zLongitud.optional().nullable(),
  descripcion: z.string().trim().min(5, 'Describa lo que pasó (mínimo 5 letras)').max(2000),
  cabezalId: zIdOpt, remolqueId: zIdOpt, pilotoId: zIdOpt, viajeId: zIdOpt, ordenTrabajoId: zIdOpt,
  responsable: z.enum(RESPONSABLES).default('POR_DETERMINAR'),
  autoridad: texto(80), boleta: texto(40), montoMulta: monto, fechaLimitePago: zFecha.optional().nullable(),
  pagadaEn: zFecha.optional().nullable(), pagadaPor: z.enum(['EMPRESA', 'PILOTO']).optional().nullable(),
  costoDanos: monto, aseguradora: texto(80), numeroReclamo: texto(60), deducible: monto,
  estadoReclamo: z.enum(RECLAMOS).default('NO_APLICA'), montoRecuperado: monto, descuentoPiloto: monto,
  /** En cuántas planillas se descuenta al piloto (con el tope de incidentes.max_cuota_piloto). */
  cuotasDescuento: zNum(z.number().int().min(1, 'Al menos una cuota').max(24, 'Máximo 24 cuotas').optional()),
};

/** Reglas que cruzan campos (se aplican al crear y, sobre el incidente completo, al editar). */
export function errorIncidente(d: Record<string, unknown>): string | null {
  const n = (k: string) => Number(d[k] ?? 0);
  if (d.tipo === 'MULTA' && !(n('montoMulta') > 0)) return 'Una multa necesita su monto';
  if (d.pagadaEn && !d.pagadaPor) return 'Indique quién pagó la multa';
  if (d.pagadaEn && !(n('montoMulta') > 0)) return 'Registre el monto de la multa que se pagó';
  if (n('descuentoPiloto') > 0 && (d.responsable !== 'PILOTO' || !d.pilotoId)) return 'Solo se descuenta al piloto si él es el responsable';
  if ((d.estadoReclamo ?? 'NO_APLICA') !== 'NO_APLICA' && !d.aseguradora) return 'Indique la aseguradora del reclamo';
  if (d.estadoReclamo === 'PAGADO' && !(n('montoRecuperado') > 0)) return 'Registre cuánto pagó el seguro';
  if (!d.cabezalId && !d.remolqueId && !d.pilotoId && !d.viajeId && !d.casoId) return 'Indique la unidad, el piloto o el viaje';
  return null;
}

export const crearIncidenteZ = z.object({
  ...campos,
  casoId: zIdOpt,
  /** Multa de un viaje: NO = solo aquí; YA_REGISTRADA = ya es un gasto del viaje; CARGAR = crearla como gasto del viaje. */
  enViaje: z.enum(['NO', 'YA_REGISTRADA', 'CARGAR']).default('NO'),
  /** Abre la orden de taller de la reparación (accidente o daño a la unidad) y la liga al incidente. */
  abrirOrden: z.boolean().default(false),
  ponerEnTaller: z.boolean().default(false),
  evidencias: evidenciasZ,
}).superRefine((d, c) => {
  // Las reglas que cruzan campos se revisan en el servicio, después de completar unidad y piloto desde el viaje o el caso
  if (d.tipo === 'MULTA' && !(Number(d.montoMulta ?? 0) > 0)) c.addIssue({ code: 'custom', message: 'Una multa necesita su monto', path: ['montoMulta'] });
  if (d.abrirOrden && d.ordenTrabajoId) c.addIssue({ code: 'custom', message: 'Ya indicó una orden de taller', path: ['abrirOrden'] });
  if (d.enViaje !== 'NO' && (!d.viajeId || !(Number(d.montoMulta) > 0))) c.addIssue({ code: 'custom', message: 'Para ligar la multa al viaje indique el viaje y el monto', path: ['enViaje'] });
});

export const editarIncidenteZ = z.object(Object.fromEntries(Object.entries(campos).map(([k, v]) => [k, (v as z.ZodTypeAny).optional()]))).strict();

export const estadoIncidenteZ = z.object({
  estado: z.enum(['ABIERTO', 'EN_TRAMITE', 'CERRADO', 'ANULADO']),
  comentario: z.string().trim().min(5, 'Escriba la resolución o el motivo (mínimo 5 letras)').max(1000),
});
export const notaIncidenteZ = z.object({ texto: z.string().trim().min(3).max(2000), evidencias: evidenciasZ });

export const filtroIncidentesZ = z.object({
  vista: z.enum(['ABIERTOS', 'MULTAS_PENDIENTES', 'RECLAMOS', 'DESCUENTOS', 'CERRADOS', 'ANULADOS', 'TODOS']).default('ABIERTOS'),
  tipo: z.enum(TIPOS).optional(),
  pilotoId: zIdOpt, cabezalId: zIdOpt,
  q: z.string().trim().max(60).optional(),
  limit: zNum(z.number().int().min(1).max(500).default(200)),
});

export const TRANSICIONES: Record<string, string[]> = {
  ABIERTO: ['EN_TRAMITE', 'CERRADO', 'ANULADO'], EN_TRAMITE: ['ABIERTO', 'CERRADO', 'ANULADO'], CERRADO: ['ABIERTO'], ANULADO: [],
};

export interface Montos {
  montoMulta: Num | null; pagadaPor: string | null; costoDanos: Num; montoRecuperado: Num; descuentoPiloto: Num; costoViajeId: number | null;
  /** Total de la orden de taller de la reparación (0 si no tiene). */
  costoTaller?: Num;
}

export function costos(i: Montos) {
  const multaEmpresa = i.pagadaPor === 'PILOTO' ? ZERO : r2(i.montoMulta ?? 0);
  const costoTaller = r2(i.costoTaller ?? 0);
  const costoTotal = r2(multaEmpresa.plus(D(i.costoDanos)).plus(costoTaller));
  const recuperado = r2(D(i.montoRecuperado).plus(D(i.descuentoPiloto)));
  const costoNeto = Decimal.max(ZERO, costoTotal.minus(recuperado));
  // Para el costo por km: sin el taller (ya contado) ni la multa que ya es gasto de un viaje; lo recuperado rebaja hasta el taller
  const ajusteCostoKm = Decimal.max(costoTaller.neg(), (i.costoViajeId ? ZERO : multaEmpresa).plus(D(i.costoDanos)).minus(recuperado));
  return { multaEmpresa, costoTaller, costoTotal, recuperado, costoNeto, ajusteCostoKm: r2(ajusteCostoKm) };
}

export type EstadoMulta = 'NO_APLICA' | 'PAGADA' | 'VENCIDA' | 'POR_VENCER' | 'PENDIENTE';
/** Situación del pago de la multa a la fecha `hoy`. */
export function estadoMulta(i: { montoMulta: Num | null; pagadaEn: Date | null; fechaLimitePago: Date | null; estado?: string }, hoy: Date, avisarDias: number): { estado: EstadoMulta; dias: number | null } {
  if (!(Number(i.montoMulta ?? 0) > 0) || i.estado === 'ANULADO') return { estado: 'NO_APLICA', dias: null };
  if (i.pagadaEn) return { estado: 'PAGADA', dias: null };
  if (!i.fechaLimitePago) return { estado: 'PENDIENTE', dias: null };
  const a = Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate());
  const dias = Math.round((i.fechaLimitePago.getTime() - a) / DIA);
  return { estado: dias < 0 ? 'VENCIDA' : dias <= avisarDias ? 'POR_VENCER' : 'PENDIENTE', dias };
}

/** Lo que impide cerrar: multa sin pagar o reclamo al seguro todavía en trámite. */
export function bloqueoCierre(i: { montoMulta: Num | null; pagadaEn: Date | null; estadoReclamo: string }): string | null {
  if (Number(i.montoMulta ?? 0) > 0 && !i.pagadaEn) return 'La multa no está pagada: registre el pago antes de cerrar';
  if (i.estadoReclamo === 'EN_TRAMITE' || i.estadoReclamo === 'APROBADO') return 'El reclamo al seguro sigue abierto: registre si se pagó o se rechazó';
  return null;
}

export interface FilaIndicador { tipo: string; pilotoId: number | null; piloto: string | null; cabezalId: number | null; cabezal: string | null; autoridad: string | null; responsable: string; montoMulta: Num | null; costoNeto: Num }

/** Por piloto, cabezal, tipo y autoridad: cuántos, cuántas multas, accidentes y costo neto. Ordenado por costo. */
export function indicadores(filas: FilaIndicador[]) {
  const agrupar = (clave: (f: FilaIndicador) => string | null, nombre: (f: FilaIndicador) => string | null) => {
    const m = new Map<string, { clave: string; nombre: string; incidentes: number; multas: number; accidentes: number; responsable: number; montoMultas: Decimal; costoNeto: Decimal }>();
    for (const f of filas) {
      const k = clave(f);
      if (k == null) continue;
      const g = m.get(k) ?? { clave: k, nombre: nombre(f) ?? k, incidentes: 0, multas: 0, accidentes: 0, responsable: 0, montoMultas: ZERO, costoNeto: ZERO };
      g.incidentes += 1;
      if (f.tipo === 'MULTA' || Number(f.montoMulta ?? 0) > 0) { g.multas += 1; g.montoMultas = g.montoMultas.plus(D(f.montoMulta ?? 0)); }
      if (f.tipo === 'ACCIDENTE') g.accidentes += 1;
      if (f.responsable === 'PILOTO') g.responsable += 1;
      g.costoNeto = g.costoNeto.plus(D(f.costoNeto));
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.costoNeto.comparedTo(a.costoNeto) || b.incidentes - a.incidentes);
  };
  return {
    total: { incidentes: filas.length, costoNeto: r2(suma(filas.map((f) => f.costoNeto))), multas: filas.filter((f) => Number(f.montoMulta ?? 0) > 0).length, montoMultas: r2(suma(filas.map((f) => f.montoMulta ?? 0))) },
    porPiloto: agrupar((f) => (f.pilotoId ? String(f.pilotoId) : null), (f) => f.piloto),
    porCabezal: agrupar((f) => (f.cabezalId ? String(f.cabezalId) : null), (f) => f.cabezal),
    porTipo: agrupar((f) => f.tipo, (f) => NOMBRE_TIPO[f.tipo as keyof typeof NOMBRE_TIPO] ?? f.tipo),
    porAutoridad: agrupar((f) => (Number(f.montoMulta ?? 0) > 0 ? (f.autoridad?.trim() || 'Sin autoridad') : null), (f) => f.autoridad?.trim() || 'Sin autoridad'),
  };
}

export interface PendientePiloto { incidenteId: number; descuento: Num; cuotas: number; descontado: Num; reservado: Num }

/**
 * Cuotas a descontar al piloto en una planilla: cada incidente aporta su cuota (descuento ÷ cuotas) sin pasar de lo
 * pendiente (lo ya descontado y lo reservado en otra planilla en borrador); los más antiguos primero, hasta el tope.
 */
export function repartirDescuentos(pendientes: PendientePiloto[], tope: Num): { incidenteId: number; monto: Decimal }[] {
  let disponible = D(tope);
  const salida: { incidenteId: number; monto: Decimal }[] = [];
  for (const p of [...pendientes].sort((a, b) => a.incidenteId - b.incidenteId)) {
    if (disponible.lte(0)) break;
    const pendiente = D(p.descuento).minus(D(p.descontado)).minus(D(p.reservado));
    if (pendiente.lte(0)) continue;
    const cuota = r2(D(p.descuento).div(Math.max(1, p.cuotas)));
    const monto = r2(Decimal.min(pendiente, cuota, disponible));
    if (monto.lte(0)) continue;
    salida.push({ incidenteId: p.incidenteId, monto });
    disponible = disponible.minus(monto);
  }
  return salida;
}
