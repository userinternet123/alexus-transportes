/**
 * LLANTAS (lógica pura, sin base de datos): posiciones por unidad, vidas, km, costo por km y rendimiento por marca.
 *
 * Una llanta tiene vidas: 0 = nueva, 1 = primer reencauche, 2 = segundo… Cada vida tiene su costo (la compra o el
 * reencauche) y los km que dio en sus montajes. Costo por km (CPK) de la vida = costo ÷ km; de la llanta completa =
 * (compra + reencauches) ÷ km totales. Las llantas ya desechadas son las que dan el dato definitivo.
 *
 * Km de un montaje: odómetro al retirar (o el actual si sigue montada) − odómetro al montar. Los remolques no tienen
 * odómetro: se usa el acumulado de km de sus viajes terminados.
 */
import { z } from 'zod';
import { D, Decimal, Num, r2, suma, ZERO } from '../../common/money';
import { zIdOpt, zIdReq, zNum } from '../../common/pipes/zod';

const texto = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const zFecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha no válida (AAAA-MM-DD)').transform((s) => new Date(`${s}T00:00:00.000Z`));
const km = zNum(z.number().min(0).max(99_999_999).optional().nullable());
const mm = zNum(z.number().min(0).max(40, 'Profundidad no válida (mm)').optional().nullable());

export const MOTIVOS_RETIRO = ['ROTACION', 'DESGASTE', 'DANO', 'PONCHADURA', 'REENCAUCHE', 'OTRO'] as const;
export const NOMBRE_MOTIVO: Record<(typeof MOTIVOS_RETIRO)[number], string> = { ROTACION: 'Rotación', DESGASTE: 'Desgaste', DANO: 'Daño', PONCHADURA: 'Ponchadura', REENCAUCHE: 'A reencauche', OTRO: 'Otro' };

/** Posiciones según la unidad: el cabezal lleva el eje de dirección sencillo; los demás ejes, duales. */
export function posiciones(tipo: 'CABEZAL' | 'REMOLQUE', ejes: number): string[] {
  const p: string[] = [];
  for (let e = 1; e <= Math.max(1, Math.min(ejes, 6)); e++) {
    if (tipo === 'CABEZAL' && e === 1) p.push('E1-I', 'E1-D');
    else p.push(`E${e}-IE`, `E${e}-II`, `E${e}-DI`, `E${e}-DE`);
  }
  return p;
}
export function nombrePosicion(p: string): string {
  const m = /^E(\d)-(I|D)(E|I)?$/.exec(p);
  if (!m) return p;
  const lado = m[2] === 'I' ? 'izquierda' : 'derecha';
  return `Eje ${m[1]}, ${lado}${m[3] ? (m[3] === 'E' ? ' exterior' : ' interior') : ''}`;
}

const unidadZ = { cabezalId: zIdOpt, remolqueId: zIdOpt };
const unaUnidad = (d: { cabezalId?: number | null; remolqueId?: number | null }) => Boolean(d.cabezalId) !== Boolean(d.remolqueId);

export const montarZ = z.object({ ...unidadZ, posicion: z.string().trim().regex(/^E\d-(I|D)(E|I)?$/, 'Posición no válida'), fecha: zFecha, km, profundidadMm: mm })
  .refine(unaUnidad, { message: 'Indique el cabezal o el remolque (uno de los dos)', path: ['cabezalId'] });
export const retirarZ = z.object({
  fecha: zFecha, km, profundidadMm: mm, motivo: z.enum(MOTIVOS_RETIRO), destino: z.enum(['BODEGA', 'REENCAUCHE', 'DESECHO']),
  proveedorId: zIdOpt, notas: texto(300),
}).refine((d) => d.motivo !== 'REENCAUCHE' || d.destino === 'REENCAUCHE', { message: 'Si va a reencauche, el destino es reencauche', path: ['destino'] });
export const rotarZ = z.object({ ...unidadZ, posicion: z.string().trim().regex(/^E\d-(I|D)(E|I)?$/, 'Posición no válida'), fecha: zFecha, km, profundidadMm: mm, intercambiar: z.boolean().default(false) })
  .refine(unaUnidad, { message: 'Indique el cabezal o el remolque (uno de los dos)', path: ['cabezalId'] });
export const medicionZ = z.object({ fecha: zFecha, profundidadMm: zNum(z.number().min(0).max(40)), presionPsi: zNum(z.number().int().min(0).max(200).optional().nullable()), km });
export const enviarReencaucheZ = z.object({ fechaEnvio: zFecha, proveedorId: zIdOpt, documento: texto(60), notas: texto(300) });
export const resultadoReencaucheZ = z.object({
  resultado: z.enum(['REGRESO', 'RECHAZADA']), fecha: zFecha,
  costo: zNum(z.number().positive().max(1_000_000).optional().nullable()), profundidadMm: mm, documento: texto(60), notas: texto(300),
}).refine((d) => d.resultado !== 'REGRESO' || (d.costo ?? 0) > 0, { message: 'Registre el costo del reencauche', path: ['costo'] });
export const desecharZ = z.object({ motivo: z.string().trim().min(3, 'Escriba el motivo').max(200) });
export const filtroLlantasZ = z.object({
  estado: z.enum(['EN_BODEGA', 'MONTADA', 'EN_REENCAUCHE', 'DESECHADA', 'ACTIVAS', 'TODAS']).default('ACTIVAS'),
  q: z.string().trim().max(60).optional(), cabezalId: zIdOpt, remolqueId: zIdOpt,
});
export const unidadConsultaZ = z.object(unidadZ).refine(unaUnidad, { message: 'Indique el cabezal o el remolque' });
export { zIdReq };

export interface MontajeKm { vida: number; kmMontaje: Num; kmRetiro: Num | null }
/** Km de un montaje: hasta el retiro o, si sigue montada, hasta el odómetro actual de la unidad. */
export const kmDe = (m: MontajeKm, kmActual: Num | null) => Decimal.max(ZERO, D(m.kmRetiro ?? kmActual ?? m.kmMontaje).minus(D(m.kmMontaje)));

export interface Vida { vida: number; nombre: string; costo: Decimal; km: Decimal; cpk: Decimal | null; terminada: boolean }
export const nombreVida = (v: number) => (v === 0 ? 'Nueva' : `${v}.º reencauche`);

/**
 * Vidas de una llanta. `kmActual`: km del montaje abierto (si está montada). Una vida está terminada si ya empezó la
 * siguiente o si la llanta se desechó.
 */
export function vidas(l: { precio: Num; reencauches: number; kmAcumulados: Num; estado: string }, montajes: MontajeKm[], reencauches: { vida: number; resultado: string; costo: Num | null }[], kmActual: Num | null): Vida[] {
  const out: Vida[] = [];
  for (let v = 0; v <= l.reencauches; v++) {
    const costo = v === 0 ? D(l.precio) : D(reencauches.find((r) => r.vida === v && r.resultado === 'REGRESO')?.costo ?? 0);
    const ms = montajes.filter((m) => m.vida === v);
    let km = suma(ms.map((m) => kmDe(m, m.kmRetiro == null ? kmActual : null)));
    // Datos traídos de antes (sin montajes): los km acumulados son de la vida actual
    if (!montajes.length && v === l.reencauches) km = D(l.kmAcumulados);
    const terminada = v < l.reencauches || l.estado === 'DESECHADA';
    out.push({ vida: v, nombre: nombreVida(v), costo: r2(costo), km, cpk: km.gt(0) ? costo.div(km).toDecimalPlaces(4) : null, terminada });
  }
  return out;
}

export function resumen(vs: Vida[]) {
  const costo = r2(suma(vs.map((v) => v.costo)));
  const km = suma(vs.map((v) => v.km));
  return { costo, km, cpk: km.gt(0) ? costo.div(km).toDecimalPlaces(4) : null };
}

export type EstadoLabrado = 'OK' | 'AVISO' | 'RETIRAR' | 'SIN_MEDIR';
export const estadoLabrado = (mmMedido: Num | null, aviso: number, retiro: number): EstadoLabrado =>
  mmMedido == null ? 'SIN_MEDIR' : D(mmMedido).lte(retiro) ? 'RETIRAR' : D(mmMedido).lte(aviso) ? 'AVISO' : 'OK';

export interface LlantaRendimiento { marca: string; medida: string; estado: string; vidas: Vida[] }

/**
 * Por marca y medida: km promedio de la vida nueva y de los reencauches (solo vidas terminadas), CPK de las llantas
 * desechadas (costo total ÷ km totales) y, si aún no hay desechadas, el CPK parcial de las que siguen en uso.
 */
export function rendimientoPorMarca(llantas: LlantaRendimiento[]) {
  const grupos = new Map<string, { marca: string; medida: string; llantas: LlantaRendimiento[] }>();
  for (const l of llantas) {
    const k = `${l.marca}|${l.medida}`;
    const g = grupos.get(k) ?? { marca: l.marca, medida: l.medida, llantas: [] };
    g.llantas.push(l);
    grupos.set(k, g);
  }
  const prom = (xs: Decimal[]) => (xs.length ? suma(xs).div(xs.length).toDecimalPlaces(0) : null);
  return [...grupos.values()].map((g) => {
    const nuevas = g.llantas.flatMap((l) => l.vidas.filter((v) => v.vida === 0 && v.terminada && v.km.gt(0)));
    const reenc = g.llantas.flatMap((l) => l.vidas.filter((v) => v.vida > 0 && v.terminada && v.km.gt(0)));
    const terminadas = g.llantas.filter((l) => l.estado === 'DESECHADA');
    const base = terminadas.length ? terminadas : g.llantas;
    const r = resumen(base.flatMap((l) => l.vidas));
    return {
      marca: g.marca, medida: g.medida, llantas: g.llantas.length, desechadas: terminadas.length,
      enUso: g.llantas.filter((l) => l.estado === 'MONTADA').length,
      reencauches: g.llantas.reduce((a, l) => a + l.vidas.length - 1, 0),
      kmNueva: prom(nuevas.map((v) => v.km)), medidasNueva: nuevas.length,
      kmReencauche: prom(reenc.map((v) => v.km)), medidasReencauche: reenc.length,
      cpk: r.cpk, cpkDefinitivo: terminadas.length > 0,
    };
  }).sort((a, b) => a.medida.localeCompare(b.medida) || (a.cpk && b.cpk ? a.cpk.comparedTo(b.cpk) : a.cpk ? -1 : b.cpk ? 1 : 0));
}
