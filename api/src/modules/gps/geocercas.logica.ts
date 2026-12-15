// ─────────────────────────────────────────────────────────────────────────────
// Geocercas: círculos (centro + radio) en clientes, predios, puertos, aduanas y zonas de riesgo. Las visitas se calculan
// de las posiciones guardadas (no de eventos al vuelo), así las posiciones que llegan tarde o fuera de orden — la app sin
// señal, un proveedor que reintenta — también cuentan, y cambiar una geocerca recalcula su historia.
// ─────────────────────────────────────────────────────────────────────────────
import { z } from 'zod';
import { distanciaKm } from './gps.logica';

export const TIPOS_GEOCERCA = ['CLIENTE', 'PREDIO', 'PUERTO', 'ADUANA', 'TALLER', 'GASOLINERA', 'ZONA_RIESGO', 'OTRO'] as const;
export type TipoGeocerca = (typeof TIPOS_GEOCERCA)[number];
/** Donde la unidad espera por el cliente: lo que pasa del tiempo libre es estadía (se puede cobrar). */
export const TIPOS_CON_ESTADIA: TipoGeocerca[] = ['CLIENTE', 'PUERTO', 'ADUANA'];

export const geocercaZ = z.object({
  nombre: z.string().trim().min(3, 'Escriba un nombre').max(80),
  tipo: z.enum(TIPOS_GEOCERCA),
  latitud: z.coerce.number().min(-90).max(90),
  longitud: z.coerce.number().min(-180).max(180),
  radioM: z.coerce.number().int().min(50, 'El radio mínimo es 50 m').max(20_000, 'El radio máximo es 20 km'),
  terceroId: z.coerce.number().int().positive().nullable().optional(),
  activo: z.boolean().optional(),
});
export const visitasZ = z.object({
  desde: z.coerce.date(), hasta: z.coerce.date(),
  cabezalId: z.coerce.number().int().positive().optional(), geocercaId: z.coerce.number().int().positive().optional(),
}).refine((d) => d.hasta > d.desde, { message: 'La fecha final debe ser posterior a la inicial', path: ['hasta'] })
  .refine((d) => d.hasta.getTime() - d.desde.getTime() <= 31 * 86_400_000, { message: 'Consulte como mucho 31 días', path: ['hasta'] });

export interface Cerca { id: number; latitud: number; longitud: number; radioM: number }
export interface PuntoCerca { cabezalId: number; fecha: Date; lat: number; lng: number; viajeId: number | null }
export interface Visita {
  geocercaId: number; cabezalId: number; viajeId: number | null
  entrada: Date; salida: Date | null // null: la última posición sigue adentro
  ultimo: Date; puntos: number
}

export const dentro = (c: Cerca, p: { lat: number; lng: number }) => distanciaKm({ lat: c.latitud, lng: c.longitud }, p) * 1000 <= c.radioM;

/** Rectángulo que contiene el círculo agrandado `factor` veces: para traer de la base solo las posiciones cercanas. */
export function caja(c: Cerca, factor = 2) {
  const dLat = (c.radioM * factor) / 111_320;
  const dLng = dLat / Math.max(0.01, Math.cos((c.latitud * Math.PI) / 180));
  return { latMin: c.latitud - dLat, latMax: c.latitud + dLat, lngMin: c.longitud - dLng, lngMax: c.longitud + dLng };
}

/**
 * Visitas a cada geocerca. Una visita empieza en la primera posición adentro y termina en la primera posición afuera.
 * Si entre dos posiciones pasan más de `huecoMin` minutos sin datos, se cierra en la última posición adentro (no se sabe
 * qué pasó en medio). Las visitas más cortas que `minMin` minutos (pasó de largo) se descartan.
 */
export function visitas(cercas: Cerca[], puntos: PuntoCerca[], huecoMin = 30, minMin = 0): Visita[] {
  const hueco = huecoMin * 60_000;
  const out: Visita[] = [];
  const orden = [...puntos].sort((a, b) => a.cabezalId - b.cabezalId || a.fecha.getTime() - b.fecha.getTime());
  let abiertas = new Map<number, Visita>();
  let cab: number | null = null;
  const cerrar = (v: Visita, salida: Date | null) => {
    v.salida = salida;
    if ((salida ?? v.ultimo).getTime() - v.entrada.getTime() >= minMin * 60_000 || salida === null) out.push(v);
  };
  for (const p of orden) {
    if (p.cabezalId !== cab) { for (const v of abiertas.values()) cerrar(v, null); abiertas = new Map(); cab = p.cabezalId; }
    for (const c of cercas) {
      const v = abiertas.get(c.id);
      const pegado = v && p.fecha.getTime() - v.ultimo.getTime() <= hueco;
      if (dentro(c, p)) {
        if (v && pegado) { v.ultimo = p.fecha; v.puntos += 1; v.viajeId ??= p.viajeId; continue; }
        if (v) cerrar(v, v.ultimo);
        abiertas.set(c.id, { geocercaId: c.id, cabezalId: p.cabezalId, viajeId: p.viajeId, entrada: p.fecha, salida: null, ultimo: p.fecha, puntos: 1 });
      } else if (v) {
        cerrar(v, pegado ? p.fecha : v.ultimo);
        abiertas.delete(c.id);
      }
    }
  }
  for (const v of abiertas.values()) cerrar(v, null);
  return out.sort((a, b) => a.entrada.getTime() - b.entrada.getTime());
}

/** Minutos de una visita (si sigue adentro, hasta `ahora`). */
export const minutos = (v: Pick<Visita, 'entrada' | 'salida'>, ahora = new Date()) => Math.max(0, Math.round(((v.salida ?? ahora).getTime() - v.entrada.getTime()) / 60_000));
