/**
 * RASTREO GPS (lógica pura): distancia entre puntos, recorrido de una unidad con sus excesos de velocidad y paradas.
 * Las posiciones llegan de un proveedor de GPS (integración) o de la app del piloto al reportar.
 */
import { z } from 'zod';
import { zIdOpt, zNum } from '../../common/pipes/zod';

export interface Punto { fecha: Date; lat: number; lng: number; velocidad: number | null }

/** Distancia en km entre dos coordenadas (fórmula de haversine). */
export function distanciaKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Recorrido: km, velocidad máxima, excesos (tramos seguidos sobre el límite, uno por tramo) y paradas (sin moverse más
 * de 300 m durante al menos `paradaMin` minutos). Si un punto no trae velocidad se calcula con el anterior.
 */
export function recorrido(puntos: Punto[], velMax: number, paradaMin: number) {
  const p = [...puntos].sort((a, b) => a.fecha.getTime() - b.fecha.getTime());
  let km = 0;
  let maxVel = 0;
  const excesos: { desde: Date; hasta: Date; velocidad: number; lat: number; lng: number }[] = [];
  const paradas: { desde: Date; hasta: Date; minutos: number; lat: number; lng: number }[] = [];
  let enExceso: (typeof excesos)[number] | null = null;
  let ancla = p[0] ?? null;
  for (let i = 0; i < p.length; i += 1) {
    const x = p[i];
    let v = x.velocidad;
    if (i > 0) {
      const d = distanciaKm(p[i - 1], x);
      km += d;
      const horas = (x.fecha.getTime() - p[i - 1].fecha.getTime()) / 3_600_000;
      if (v == null && horas > 0) v = Math.round(d / horas);
    }
    v ??= 0;
    maxVel = Math.max(maxVel, v);
    if (v > velMax) {
      if (enExceso) { enExceso.hasta = x.fecha; enExceso.velocidad = Math.max(enExceso.velocidad, v); } else { enExceso = { desde: x.fecha, hasta: x.fecha, velocidad: v, lat: x.lat, lng: x.lng }; excesos.push(enExceso); }
    } else enExceso = null;
    // Paradas: mientras siga a menos de 300 m del ancla, la parada se alarga
    if (ancla && distanciaKm(ancla, x) > 0.3) {
      const prev = p[i - 1];
      const min = (prev.fecha.getTime() - ancla.fecha.getTime()) / 60_000;
      if (min >= paradaMin) paradas.push({ desde: ancla.fecha, hasta: prev.fecha, minutos: Math.round(min), lat: ancla.lat, lng: ancla.lng });
      ancla = x;
    }
  }
  const ult = p[p.length - 1];
  if (ancla && ult && ancla !== ult) {
    const min = (ult.fecha.getTime() - ancla.fecha.getTime()) / 60_000;
    if (min >= paradaMin) paradas.push({ desde: ancla.fecha, hasta: ult.fecha, minutos: Math.round(min), lat: ancla.lat, lng: ancla.lng });
  }
  return { puntos: p.length, km: Math.round(km * 10) / 10, velocidadMaxima: maxVel, excesos, paradas };
}

const zLat = zNum(z.number().min(-90).max(90));
const zLng = zNum(z.number().min(-180).max(180));
export const posicionZ = z.object({
  cabezalId: zIdOpt,
  placa: z.string().trim().max(20).optional(),
  fecha: z.coerce.date({ errorMap: () => ({ message: 'Fecha y hora no válidas' }) }),
  latitud: zLat, longitud: zLng,
  velocidad: zNum(z.number().min(0).max(250).optional().nullable()),
  rumbo: zNum(z.number().int().min(0).max(360).optional().nullable()),
  odometro: zNum(z.number().min(0).max(9_999_999).optional().nullable()),
  motorEncendido: z.boolean().optional().nullable(),
}).refine((d) => d.cabezalId || d.placa, { message: 'Indique el cabezal o su placa' });
export const lotePosicionesZ = z.object({ posiciones: z.array(posicionZ).min(1).max(500), fuente: z.enum(['GPS', 'APP', 'MANUAL']).default('GPS') });
export const recorridoZ = z.object({
  cabezalId: zIdOpt.refine((v) => v != null, 'Elija el cabezal'),
  desde: z.coerce.date(), hasta: z.coerce.date(),
}).refine((d) => d.hasta > d.desde, { message: 'La hora final debe ser posterior a la inicial' }).refine((d) => d.hasta.getTime() - d.desde.getTime() <= 7 * 86_400_000, { message: 'Consulte hasta 7 días a la vez' });
