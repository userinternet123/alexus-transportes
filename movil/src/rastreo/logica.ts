// Rastreo del viaje en ruta (lógica pura, sin módulos nativos): qué puntos se guardan y cómo se mandan.
// Se guarda un punto si pasó el tiempo mínimo y el camión se movió, o cada tanto aunque esté detenido (así la
// oficina sabe que el celular sigue reportando). Los puntos esperan en el teléfono hasta que haya señal.

export interface PuntoGps { t: number; lat: number; lng: number; vel: number | null; rumbo: number | null; prec: number | null }
export interface Ajustes { minSegundos: number; minMetros: number; latidoSegundos: number; maxPrecisionM: number; maxPuntos: number }
export const AJUSTES: Ajustes = { minSegundos: 30, minMetros: 150, latidoSegundos: 300, maxPrecisionM: 150, maxPuntos: 5000 }

/** Distancia en metros (haversine). */
export function metros(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (g: number) => (g * Math.PI) / 180
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** ¿Vale la pena guardar este punto después del último guardado? */
export function sirve(ultimo: PuntoGps | null, p: PuntoGps, a: Ajustes = AJUSTES): boolean {
  if (p.prec != null && p.prec > a.maxPrecisionM) return false // señal muy imprecisa
  if (!ultimo) return true
  const seg = (p.t - ultimo.t) / 1000
  if (seg < a.minSegundos) return false
  return metros(ultimo, p) >= a.minMetros || seg >= a.latidoSegundos
}

/** Agrega los puntos que sirven; si se llena (muchos días sin señal) se quedan los más recientes. */
export function agregar(buffer: PuntoGps[], nuevos: PuntoGps[], a: Ajustes = AJUSTES): PuntoGps[] {
  const r = [...buffer]
  for (const p of [...nuevos].sort((x, y) => x.t - y.t)) if (sirve(r[r.length - 1] ?? null, p, a)) r.push(p)
  return r.length > a.maxPuntos ? r.slice(r.length - a.maxPuntos) : r
}

/** Cuerpo para POST /gps/posiciones con los primeros `max` puntos. La velocidad del celular viene en m/s. */
export function lote(buffer: PuntoGps[], cabezalId: number, max = 500) {
  return {
    fuente: 'APP' as const,
    posiciones: buffer.slice(0, max).map((p) => ({
      cabezalId, fecha: new Date(p.t).toISOString(), latitud: p.lat, longitud: p.lng,
      velocidad: p.vel != null && p.vel >= 0 ? Math.min(250, Math.round(p.vel * 3.6 * 10) / 10) : null,
      rumbo: p.rumbo != null && p.rumbo >= 0 ? Math.round(p.rumbo) % 360 : null,
    })),
  }
}

/** ¿Toca mandar ya? Con muchos puntos juntos o si pasó un rato desde el último envío. */
export const tocaEnviar = (pendientes: number, ultimoEnvio: number, ahora: number) => pendientes > 0 && (pendientes >= 20 || ahora - ultimoEnvio >= 120_000)
