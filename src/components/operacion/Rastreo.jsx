// ─────────────────────────────────────────────────────────────────────────────
// RASTREO: dónde está cada cabezal ahora (GPS o último reporte del piloto) y el recorrido de un período con sus
// paradas y excesos de velocidad. Las posiciones llegan del proveedor de GPS o de la app del piloto.
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { usePermisos } from '../../hooks/usePermisos'
import { Cifra, Etiqueta, Pestanas } from './comun'
import Geocercas from './Geocercas'
import IntegracionGps from './IntegracionGps'
import { ahoraLocal, deLocal, enlaceMapa, ent, fechaHora, hace, hay, num, useConsulta } from './util'

const FUENTE = { GPS: 'GPS', APP: 'App del piloto', MANUAL: 'Manual', REPORTE: 'Reporte del piloto' }

export default function Rastreo() {
  const [params, setParams] = useSearchParams()
  const { puede } = usePermisos()
  const config = puede('gps.configurar')
  const t = params.get('tab')
  const tab = t === 'recorrido' || t === 'geocercas' || (t === 'integracion' && config) ? t : 'ahora'
  const ir = (v, extra = {}) => setParams((p) => { p.set('tab', v); Object.entries(extra).forEach(([k, x]) => p.set(k, x)); return p }, { replace: true })
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <Pestanas opciones={[['ahora', 'Dónde están ahora'], ['recorrido', 'Recorrido'], ['geocercas', 'Geocercas'], ...(config ? [['integracion', 'Conectar GPS']] : [])]} valor={tab} onCambio={(v) => ir(v)} />
      {tab === 'ahora' && <Ahora onRecorrido={(id) => ir('recorrido', { cabezal: id })} />}
      {tab === 'recorrido' && <Recorrido inicial={params.get('cabezal')} />}
      {tab === 'geocercas' && <Geocercas />}
      {tab === 'integracion' && <IntegracionGps />}
    </div>
  )
}

function Ahora({ onRecorrido }) {
  const { datos: d, cargando, recargar } = useConsulta('/gps/ultimas')
  if (!d) {return <p className="text-sm text-gray-500">{cargando ? 'Cargando…' : 'Sin datos'}</p>}
  const r = d.resumen
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Cifra titulo="En ruta" valor={`${r.enRuta} de ${r.unidades}`} />
        <Cifra titulo="Con GPS" valor={r.conGps} detalle="Las demás se ubican con los reportes del piloto" />
        <Cifra titulo="En ruta sin señal" valor={r.sinSenal} detalle={`Más de ${d.sinSenalHoras} h sin posición`} tono={r.sinSenal ? 'malo' : 'bueno'} />
        <Cifra titulo="Sin ubicación" valor={r.sinUbicacion} detalle="Nunca han reportado" />
      </div>
      <div className="flex items-center justify-between text-xs text-gray-500"><span>Velocidad máxima permitida: {d.velocidadMaxima} km/h (Parámetros del sistema).</span><button type="button" onClick={recargar} className="rounded-control border px-2 py-1 hover:bg-gray-50">Actualizar</button></div>
      <ul className="grid gap-3 md:grid-cols-2">
        {d.unidades.map((u) => {
          const p = u.posicion
          const mapa = p ? enlaceMapa(p.latitud, p.longitud) : null
          return (
            <li key={u.cabezalId} className={`rounded-superficie border bg-white p-4 ${u.sinSenal ? 'border-red-300' : ''}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{u.codigo}</span><span className="text-xs text-gray-500">{u.placa}</span>
                <span className="ml-auto flex flex-wrap gap-1">
                  {u.viaje ? <Etiqueta color="azul">En ruta</Etiqueta> : <Etiqueta>{u.estadoUnidad === 'EN_TALLER' ? 'En taller' : 'Sin viaje'}</Etiqueta>}
                  {u.sinSenal && <Etiqueta color="rojo">Sin señal</Etiqueta>}
                  {u.excesoVelocidad && <Etiqueta color="rojo">{num(p.velocidad)} km/h</Etiqueta>}
                </span>
              </div>
              {u.viaje && <p className="mt-1 text-sm">{u.viaje.numero} · {u.viaje.piloto} · {u.viaje.origen} → {u.viaje.destino}</p>}
              {p ? (
                <p className="mt-1 text-sm text-gray-600">
                  {hace(p.fecha)} · {FUENTE[p.fuente] ?? p.fuente}{hay(p.velocidad) ? ` · ${num(p.velocidad)} km/h` : ''}{p.motorEncendido === false ? ' · motor apagado' : ''}{p.detalle ? ` · ${p.detalle}` : ''}
                </p>
              ) : <p className="mt-1 text-sm text-gray-500">Sin ubicación registrada</p>}
              <div className="mt-2 flex flex-wrap gap-3 text-sm">
                {mapa && <a href={mapa} target="_blank" rel="noreferrer" className="text-green-700 hover:underline">Ver en el mapa</a>}
                {p && <button type="button" onClick={() => onRecorrido(u.cabezalId)} className="text-green-700 hover:underline">Recorrido</button>}
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}

function Recorrido({ inicial }) {
  const { datos: u } = useConsulta('/gps/ultimas')
  const [cabezalId, setCabezal] = useState(inicial ?? '')
  const [desde, setDesde] = useState(ahoraLocal(-24))
  const [hasta, setHasta] = useState(ahoraLocal())
  const id = cabezalId || u?.unidades.find((x) => x.posicion)?.cabezalId || ''
  const { datos: d, cargando } = useConsulta(id ? '/gps/recorrido' : null, id ? { cabezalId: id, desde: deLocal(desde), hasta: deLocal(hasta) } : null)
  return (
    <>
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label className="min-w-40">Cabezal<select value={id} onChange={(e) => setCabezal(e.target.value)} className={ent}>{(u?.unidades ?? []).map((x) => <option key={x.cabezalId} value={x.cabezalId}>{x.codigo} · {x.placa}</option>)}</select></label>
        <label>Desde<input type="datetime-local" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} className={ent} /></label>
        <label>Hasta<input type="datetime-local" value={hasta} onChange={(e) => setHasta(e.target.value)} className={ent} /></label>
      </div>
      {!d ? <p className="text-sm text-gray-500">{cargando ? 'Calculando…' : 'Elija un cabezal y un período de hasta 7 días'}</p> : <Detalle d={d} />}
    </>
  )
}

function Detalle({ d }) {
  const r = d.resumen
  if (!r.puntos) {return <p className="rounded-superficie border bg-white p-4 text-sm text-gray-500">{d.cabezal.codigo} no tiene posiciones ni reportes con ubicación en ese período.</p>}
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Cifra titulo="Recorrido" valor={`${num(r.km, 1)} km`} detalle={`${r.puntos} puntos · ${d.fuente === 'GPS' ? 'GPS' : 'reportes del piloto (aproximado)'}`} />
        <Cifra titulo="Velocidad máxima" valor={hay(r.velocidadMaxima) ? `${num(r.velocidadMaxima)} km/h` : '—'} tono={hay(r.velocidadMaxima) && r.velocidadMaxima > d.velocidadMaxima ? 'malo' : null} />
        <Cifra titulo="Excesos" valor={r.excesos} detalle={`Sobre ${d.velocidadMaxima} km/h`} tono={r.excesos ? 'malo' : 'bueno'} />
        <Cifra titulo="Paradas" valor={r.paradas} detalle={`${num(r.minutosDetenido)} min detenido (de ${d.paradaMinutos} min o más)`} />
      </div>
      <section className="rounded-superficie border bg-white p-4">
        <Trazo puntos={d.trazo} paradas={d.paradas} velMax={d.velocidadMaxima} />
        <p className="mt-2 flex flex-wrap gap-4 text-xs text-gray-500"><span><span className="mr-1 inline-block h-2 w-4 rounded bg-green-600 align-middle" />Normal</span><span><span className="mr-1 inline-block h-2 w-4 rounded bg-red-600 align-middle" />Exceso de velocidad</span><span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-amber-500 align-middle" />Parada</span><span>Croquis sin escala de calles: use «Ver en el mapa» para el detalle.</span></p>
      </section>
      <div className="grid gap-4 md:grid-cols-2">
        <Lista titulo="Excesos de velocidad" vacio="Sin excesos en el período" filas={d.excesos.map((e) => ({ k: e.desde, t: `${num(e.velocidad)} km/h`, s: `${fechaHora(e.desde)}${e.hasta !== e.desde ? ` a ${fechaHora(e.hasta).split(', ').pop()}` : ''}`, mapa: enlaceMapa(e.lat, e.lng) }))} />
        <Lista titulo="Paradas" vacio="Sin paradas largas" filas={d.paradas.map((p) => ({ k: p.desde, t: `${num(p.minutos)} min`, s: `${fechaHora(p.desde)} a ${fechaHora(p.hasta).split(', ').pop()}`, mapa: enlaceMapa(p.lat, p.lng) }))} />
      </div>
      {d.viajes.length > 0 && <p className="text-sm text-gray-600">Viajes en el período: {d.viajes.map((v) => `${v.numero} (${v.origen} → ${v.destino})`).join(' · ')}</p>}
    </>
  )
}

function Lista({ titulo, vacio, filas }) {
  return (
    <section className="rounded-superficie border bg-white p-4">
      <h2 className="mb-2 font-semibold">{titulo}</h2>
      {!filas.length ? <p className="text-sm text-gray-500">{vacio}</p> : (
        <ul className="divide-y text-sm">{filas.map((f) => <li key={f.k} className="flex flex-wrap items-center gap-2 py-1.5"><span className="cifra font-medium">{f.t}</span><span className="text-gray-600">{f.s}</span>{f.mapa && <a href={f.mapa} target="_blank" rel="noreferrer" className="ml-auto text-green-700 hover:underline">Ver en el mapa</a>}</li>)}</ul>
      )}
    </section>
  )
}

/** Croquis del recorrido en SVG (proyección simple: la longitud se corrige por la latitud). */
function Trazo({ puntos, paradas, velMax }) {
  const W = 800
  const H = 360
  const M = 16
  const lats = puntos.map((p) => p.lat)
  const lngs = puntos.map((p) => p.lng)
  const k = Math.cos(((Math.min(...lats) + Math.max(...lats)) / 2) * (Math.PI / 180))
  const [x0, x1, y0, y1] = [Math.min(...lngs) * k, Math.max(...lngs) * k, Math.min(...lats), Math.max(...lats)]
  const esc = Math.min((W - 2 * M) / Math.max(x1 - x0, 1e-6), (H - 2 * M) / Math.max(y1 - y0, 1e-6))
  const ox = (W - (x1 - x0) * esc) / 2
  const oy = (H - (y1 - y0) * esc) / 2
  const xy = (lat, lng) => [ox + (lng * k - x0) * esc, H - (oy + (lat - y0) * esc)]
  const tramos = puntos.slice(1).map((p, i) => ({ a: xy(puntos[i].lat, puntos[i].lng), b: xy(p.lat, p.lng), rojo: hay(p.velocidad) && p.velocidad > velMax }))
  const [ini, fin] = [xy(puntos[0].lat, puntos[0].lng), xy(puntos.at(-1).lat, puntos.at(-1).lng)]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full rounded-control bg-gray-50" role="img" aria-label="Croquis del recorrido">
      {tramos.map((t, i) => <line key={i} x1={t.a[0]} y1={t.a[1]} x2={t.b[0]} y2={t.b[1]} strokeWidth={t.rojo ? 5 : 3} strokeLinecap="round" className={t.rojo ? 'stroke-red-600' : 'stroke-green-600'} />)}
      {paradas.map((p) => { const [x, y] = xy(p.lat, p.lng); return <circle key={p.desde} cx={x} cy={y} r={7} className="fill-amber-500 stroke-white" strokeWidth={2}><title>{`Parada de ${p.minutos} min`}</title></circle> })}
      <circle cx={ini[0]} cy={ini[1]} r={6} className="fill-white stroke-gray-800" strokeWidth={2}><title>Inicio</title></circle>
      <circle cx={fin[0]} cy={fin[1]} r={7} className="fill-gray-800" ><title>Última posición</title></circle>
      <text x={ini[0] + 10} y={ini[1] + 4} className="fill-gray-700 text-xs">Inicio</text>
      <text x={fin[0] + 10} y={fin[1] + 4} className="fill-gray-700 text-xs">Fin</text>
    </svg>
  )
}
