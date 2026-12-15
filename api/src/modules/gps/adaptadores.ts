/**
 * ADAPTADORES DE GPS (lógica pura): convierten lo que manda cada proveedor en posiciones del sistema.
 * Así la empresa puede cambiar de proveedor sin tocar el resto: solo se elige el formato o se describe el mapeo.
 *
 *   TRACCAR  · servidor Traccar (propio o en la nube) con «forward» de posiciones en JSON.
 *   FLESPI   · flespi (agrega cientos de modelos de equipos: Teltonika, Queclink, Concox…) con su HTTP stream.
 *   GENERICO · cualquier otro proveedor que mande JSON por HTTP: se indica en qué campo viene cada dato.
 */
import { z } from 'zod';

export const FORMATOS = ['TRACCAR', 'FLESPI', 'GENERICO'] as const;
export type FormatoGps = (typeof FORMATOS)[number];

/** Posición leída del proveedor, antes de saber a qué cabezal pertenece. */
export interface PosicionLeida {
  ident: string | null; // IMEI o id de la unidad en el proveedor (se compara con Cabezal.gpsId)
  placa: string | null;
  fecha: Date;
  latitud: number;
  longitud: number;
  velocidad: number | null; // km/h
  rumbo: number | null;
  odometro: number | null; // km
  motorEncendido: boolean | null;
}

export const mapeoZ = z.object({
  lista: z.string().trim().max(100).optional().nullable(), // dónde viene la lista de posiciones (vacío = el mensaje es la lista o una sola)
  ident: z.string().trim().max(100).optional().nullable(),
  placa: z.string().trim().max(100).optional().nullable(),
  latitud: z.string().trim().min(1, 'Indique el campo de la latitud').max(100),
  longitud: z.string().trim().min(1, 'Indique el campo de la longitud').max(100),
  fecha: z.string().trim().min(1, 'Indique el campo de la fecha').max(100),
  fechaFormato: z.enum(['ISO', 'UNIX_S', 'UNIX_MS']).default('ISO'),
  velocidad: z.string().trim().max(100).optional().nullable(),
  velocidadUnidad: z.enum(['KMH', 'MPH', 'NUDOS', 'MS']).default('KMH'),
  rumbo: z.string().trim().max(100).optional().nullable(),
  odometro: z.string().trim().max(100).optional().nullable(),
  odometroUnidad: z.enum(['KM', 'M', 'MI']).default('KM'),
  motor: z.string().trim().max(100).optional().nullable(),
}).refine((m) => m.ident || m.placa, { message: 'Indique el campo del IMEI / id de la unidad o el de la placa' });
export type Mapeo = z.infer<typeof mapeoZ>;

const A_KMH = { KMH: 1, MPH: 1.609344, NUDOS: 1.852, MS: 3.6 } as const;
const A_KM = { KM: 1, M: 0.001, MI: 1.609344 } as const;

/**
 * Lee un campo por ruta con puntos ("position.latitude"). Primero prueba la clave completa, porque flespi y otros
 * mandan claves que ya traen puntos ({"position.latitude": 14.6}).
 */
export function leer(obj: unknown, ruta: string | null | undefined): unknown {
  if (!ruta || obj == null || typeof obj !== 'object') return undefined;
  const o = obj as Record<string, unknown>;
  if (ruta in o) return o[ruta];
  // Si no, se baja un nivel por cada prefijo que exista: "position.latitude" en {"position": {"latitude": …}}
  for (let i = ruta.indexOf('.'); i > 0; i = ruta.indexOf('.', i + 1)) {
    const cabeza = ruta.slice(0, i);
    if (cabeza in o) {
      const v = leer(o[cabeza], ruta.slice(i + 1));
      if (v !== undefined) return v;
    }
  }
  return undefined;
}

const numero = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const texto = (v: unknown): string | null => (v == null || v === '' ? null : String(v).trim() || null);
const booleano = (v: unknown): boolean | null => {
  if (v == null || v === '') return null;
  if (typeof v === 'boolean') return v;
  const t = String(v).toLowerCase();
  return ['1', 'true', 'on', 'si', 'sí', 'yes'].includes(t) ? true : ['0', 'false', 'off', 'no'].includes(t) ? false : null;
};
function fechaDe(v: unknown, formato: 'ISO' | 'UNIX_S' | 'UNIX_MS'): Date | null {
  if (v == null || v === '') return null;
  const n = numero(v);
  const d = formato === 'UNIX_S' && n != null ? new Date(n * 1000) : formato === 'UNIX_MS' && n != null ? new Date(n) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}
const r1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);

/** Valida coordenadas y arma la posición; null si no sirve (sin coordenadas, 0,0, fuera de rango o sin fecha). */
function armar(p: Omit<PosicionLeida, 'fecha' | 'latitud' | 'longitud'> & { fecha: Date | null; latitud: number | null; longitud: number | null }): PosicionLeida | null {
  if (p.latitud == null || p.longitud == null || !p.fecha) return null;
  if (Math.abs(p.latitud) > 90 || Math.abs(p.longitud) > 180 || (p.latitud === 0 && p.longitud === 0)) return null;
  if (!p.ident && !p.placa) return null;
  const velocidad = p.velocidad != null && p.velocidad >= 0 && p.velocidad <= 250 ? r1(p.velocidad) : null;
  const rumbo = p.rumbo != null && p.rumbo >= 0 && p.rumbo <= 360 ? Math.round(p.rumbo) : null;
  const odometro = p.odometro != null && p.odometro >= 0 ? r1(p.odometro) : null;
  return { ...p, fecha: p.fecha, latitud: Number(p.latitud.toFixed(6)), longitud: Number(p.longitud.toFixed(6)), velocidad, rumbo, odometro };
}

const comoLista = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v]);

/** Traccar «forward»: { position: {...}, device: {...} } (o una lista de esos). Velocidad en nudos; distancias en metros. */
function traccar(cuerpo: unknown) {
  return comoLista(cuerpo).map((m) => {
    const pos = (leer(m, 'position') ?? m) as Record<string, unknown>;
    const dev = leer(m, 'device') as Record<string, unknown> | undefined;
    const att = (pos?.attributes ?? {}) as Record<string, unknown>;
    const metros = numero(att.odometer) ?? numero(att.totalDistance);
    return armar({
      ident: texto(dev?.uniqueId) ?? texto(pos?.deviceId), placa: texto(dev?.name),
      fecha: fechaDe(pos?.fixTime ?? pos?.deviceTime, 'ISO'),
      latitud: numero(pos?.latitude), longitud: numero(pos?.longitude),
      velocidad: numero(pos?.speed) != null ? numero(pos?.speed)! * A_KMH.NUDOS : null,
      rumbo: numero(pos?.course), odometro: metros != null ? metros / 1000 : null, motorEncendido: booleano(att.ignition),
    });
  });
}

/** flespi HTTP stream: lista de mensajes con claves planas ("position.latitude"). Velocidad en km/h; kilometraje en km. */
function flespi(cuerpo: unknown) {
  return comoLista(cuerpo).map((m) => armar({
    ident: texto(leer(m, 'ident')), placa: texto(leer(m, 'device.name')),
    fecha: fechaDe(leer(m, 'timestamp'), 'UNIX_S'),
    latitud: numero(leer(m, 'position.latitude')), longitud: numero(leer(m, 'position.longitude')),
    velocidad: numero(leer(m, 'position.speed')), rumbo: numero(leer(m, 'position.direction')),
    odometro: numero(leer(m, 'vehicle.mileage')) ?? numero(leer(m, 'can.vehicle.mileage')),
    motorEncendido: booleano(leer(m, 'engine.ignition.status')),
  }));
}

function generico(cuerpo: unknown, m: Mapeo) {
  const lista = m.lista ? comoLista(leer(cuerpo, m.lista)) : comoLista(cuerpo);
  return lista.map((x) => {
    const vel = numero(leer(x, m.velocidad));
    const odo = numero(leer(x, m.odometro));
    return armar({
      ident: texto(leer(x, m.ident)), placa: texto(leer(x, m.placa)),
      fecha: fechaDe(leer(x, m.fecha), m.fechaFormato),
      latitud: numero(leer(x, m.latitud)), longitud: numero(leer(x, m.longitud)),
      velocidad: vel != null ? vel * A_KMH[m.velocidadUnidad] : null, rumbo: numero(leer(x, m.rumbo)),
      odometro: odo != null ? odo * A_KM[m.odometroUnidad] : null, motorEncendido: booleano(leer(x, m.motor)),
    });
  });
}

/** Lee un mensaje del proveedor: las posiciones que sirven y cuántas se descartaron (sin coordenadas, fecha o unidad). */
export function adaptar(formato: FormatoGps, cuerpo: unknown, mapeo?: Mapeo | null): { posiciones: PosicionLeida[]; descartadas: number } {
  const leidas = formato === 'TRACCAR' ? traccar(cuerpo) : formato === 'FLESPI' ? flespi(cuerpo) : mapeo ? generico(cuerpo, mapeo) : [];
  const posiciones = leidas.filter((p): p is PosicionLeida => p != null);
  return { posiciones, descartadas: leidas.length - posiciones.length };
}

/** Normaliza un identificador o placa para compararlo (sin espacios ni guiones, en mayúsculas). */
export const normalizar = (s: string) => s.toUpperCase().replace(/[\s-]+/g, '');
