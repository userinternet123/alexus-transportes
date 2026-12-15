// Rastreo del viaje en ruta: el celular del piloto manda su posición mientras el viaje está EN_RUTA, y solo entonces.
// - Con permiso de ubicación «Todo el tiempo», sigue con la pantalla apagada (servicio con aviso fijo en Android).
// - Sin ese permiso, registra mientras la app está abierta.
// - Sin señal, los puntos esperan cifrados en el teléfono y salen cuando vuelve la conexión (sin duplicar).
// Al llegar (el viaje deja de estar en ruta) se detiene solo.
import type { AxiosError } from 'axios'
import * as Location from 'expo-location'
import * as TaskManager from 'expo-task-manager'
import { api } from '../api'
import { guardarCache, leerCache } from '../offline/almacen'
import { agregar, lote, tocaEnviar, type PuntoGps } from './logica'

const TAREA = 'alexus-rastreo-viaje'
const K_PUNTOS = 'gps:puntos'
const K_ESTADO = 'gps:estado'

export type ModoRastreo = 'segundo-plano' | 'app-abierta' | 'sin-permiso'
export interface EstadoRastreo {
  viajeId: number; numero: string; cabezalId: number
  activo: boolean // false: el viaje terminó y solo quedan puntos por mandar
  modo: ModoRastreo; desde: number; ultimoEnvio: number; ultimoError: string | null
}

// Un solo cambio a la vez (la tarea en segundo plano y la pantalla comparten los puntos)
let cadena: Promise<unknown> = Promise.resolve()
function enSerie<T>(fn: () => Promise<T>): Promise<T> {
  const r = cadena.then(fn)
  cadena = r.catch(() => undefined)
  return r
}

const leerEstado = async () => (await leerCache<EstadoRastreo>(K_ESTADO))?.valor ?? null
const leerPuntos = async () => (await leerCache<PuntoGps[]>(K_PUNTOS))?.valor ?? []
const aPunto = (l: Location.LocationObject): PuntoGps => ({
  t: l.timestamp, lat: Number(l.coords.latitude.toFixed(6)), lng: Number(l.coords.longitude.toFixed(6)),
  vel: l.coords.speed ?? null, rumbo: l.coords.heading ?? null, prec: l.coords.accuracy ?? null,
})

// La tarea se define al cargar el módulo (también cuando Android despierta la app solo para entregar ubicaciones)
TaskManager.defineTask(TAREA, async ({ data, error }) => {
  if (error) return
  const ubicaciones = (data as { locations?: Location.LocationObject[] } | undefined)?.locations ?? []
  if (ubicaciones.length) await recibir(ubicaciones)
})

async function recibir(ubicaciones: Location.LocationObject[]) {
  await enSerie(async () => {
    const e = await leerEstado()
    if (!e?.activo) return
    await guardarCache(K_PUNTOS, agregar(await leerPuntos(), ubicaciones.map(aPunto)))
  })
  await enviarPendientes().catch(() => {})
}

/**
 * Manda lo que espera en el teléfono, en lotes de 500. Sin señal se queda para la próxima. Un lote que el servidor
 * rechaza por sus datos (no por la conexión) se descarta, para no trabar a los demás.
 */
export function enviarPendientes(forzar = false): Promise<number> {
  return enSerie(async () => {
    const e = await leerEstado()
    if (!e) return 0
    let puntos = await leerPuntos()
    if (!forzar && !tocaEnviar(puntos.length, e.ultimoEnvio, Date.now())) return 0
    let enviados = 0
    let ultimoError: string | null = null
    while (puntos.length) {
      const l = lote(puntos, e.cabezalId)
      try {
        await api.post('/gps/posiciones', l)
        enviados += l.posiciones.length
      } catch (err) {
        const r = (err as AxiosError<{ codigo?: string; message?: string }>).response
        if (!r || r.status === 401 || r.status === 429 || r.status >= 500) { ultimoError = 'Sin conexión: se enviará al volver la señal'; break }
        ultimoError = r.data?.message ?? `El servidor rechazó ${l.posiciones.length} punto(s)`
      }
      puntos = puntos.slice(l.posiciones.length)
    }
    await guardarCache(K_PUNTOS, puntos)
    if (!e.activo && !puntos.length) await guardarCache(K_ESTADO, null)
    else await guardarCache(K_ESTADO, { ...e, ultimoEnvio: enviados ? Date.now() : e.ultimoEnvio, ultimoError })
    return enviados
  })
}

let vigilancia: Location.LocationSubscription | null = null

async function corriendoEnSegundoPlano() {
  try { return await Location.hasStartedLocationUpdatesAsync(TAREA) } catch { return false }
}

async function arrancar(numero: string): Promise<ModoRastreo> {
  const fg = await Location.getForegroundPermissionsAsync()
  const conFg = fg.granted || (fg.canAskAgain && (await Location.requestForegroundPermissionsAsync()).granted)
  if (!conFg) return 'sin-permiso'
  const bg = await Location.getBackgroundPermissionsAsync().catch(() => null)
  const conBg = bg?.granted || (bg?.canAskAgain && (await Location.requestBackgroundPermissionsAsync().catch(() => null))?.granted)
  if (conBg) {
    if (!(await corriendoEnSegundoPlano())) {
      await Location.startLocationUpdatesAsync(TAREA, {
        accuracy: Location.Accuracy.Balanced, timeInterval: 30_000, distanceInterval: 100, deferredUpdatesInterval: 60_000,
        pausesUpdatesAutomatically: false, activityType: Location.ActivityType.AutomotiveNavigation, showsBackgroundLocationIndicator: true,
        foregroundService: { notificationTitle: 'Viaje en ruta', notificationBody: `ALEXUS Piloto registra el recorrido del viaje ${numero}. Se detiene al llegar.`, notificationColor: '#0B2D6B', killServiceOnDestroy: false },
      })
    }
    return 'segundo-plano'
  }
  // Sin permiso «Todo el tiempo»: solo con la app abierta
  vigilancia ??= await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, timeInterval: 30_000, distanceInterval: 100 }, (l) => { recibir([l]).catch(() => {}) })
  return 'app-abierta'
}

async function parar() {
  vigilancia?.remove()
  vigilancia = null
  if (await corriendoEnSegundoPlano()) await Location.stopLocationUpdatesAsync(TAREA).catch(() => {})
}

/**
 * Pone el rastreo de acuerdo con el viaje del piloto: lo arranca si hay uno EN_RUTA y lo detiene si ya no.
 * Se llama en cada sincronización (al abrir la app, cada 45 s y al volver a ella).
 */
export async function ajustarRastreo(viaje: { id: number; numero: string; estado: string; cabezalId: number } | null): Promise<EstadoRastreo | null> {
  const actual = await leerEstado()
  if (viaje?.estado === 'EN_RUTA') {
    const mismo = actual?.activo && actual.viajeId === viaje.id
    // Ya corre en segundo plano para este viaje: nada que hacer
    if (mismo && actual.modo === 'segundo-plano' && (await corriendoEnSegundoPlano())) return actual
    if (mismo && actual.modo === 'app-abierta' && vigilancia) return actual
    if (actual?.activo && actual.viajeId !== viaje.id) await parar()
    const modo = await arrancar(viaje.numero).catch(() => 'sin-permiso' as const)
    const e: EstadoRastreo = { viajeId: viaje.id, numero: viaje.numero, cabezalId: viaje.cabezalId, activo: modo !== 'sin-permiso', modo, desde: mismo ? actual.desde : Date.now(), ultimoEnvio: actual?.ultimoEnvio ?? 0, ultimoError: actual?.ultimoError ?? null }
    await enSerie(() => guardarCache(K_ESTADO, e))
    return e
  }
  if (actual?.activo) {
    await parar()
    await enSerie(() => guardarCache(K_ESTADO, { ...actual, activo: false }))
    await enviarPendientes(true).catch(() => {})
  } else if (actual) await enviarPendientes(true).catch(() => {})
  return leerEstado()
}

/** Para la pantalla: cómo va el rastreo y cuántos puntos esperan señal. */
export async function resumenRastreo() {
  const [e, puntos] = await Promise.all([leerEstado(), leerPuntos()])
  return e ? { ...e, pendientes: puntos.length } : null
}

/** Al cerrar sesión. */
export async function detenerRastreo() {
  await parar()
  await enSerie(async () => { await guardarCache(K_ESTADO, null); await guardarCache(K_PUNTOS, []) })
}
