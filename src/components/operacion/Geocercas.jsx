// ─────────────────────────────────────────────────────────────────────────────
// GEOCERCAS: lugares que importan (clientes, predio, puertos, aduanas, zonas de riesgo) y las visitas que salen del GPS:
// cuándo llegó y salió cada unidad, cuánto esperó (estadía que se puede cobrar) y si llegó a tiempo al cliente del viaje.
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from 'react'
import { usePermisos } from '../../hooks/usePermisos'
import { Cifra, Etiqueta } from './comun'
import { ahoraLocal, deLocal, enlaceMapa, enviar, ent, fechaHora, hay, nombreTercero, num, useCatalogos, useConsulta } from './util'

const TIPOS = {
  CLIENTE: { texto: 'Cliente', color: 'azul' }, PREDIO: { texto: 'Predio propio', color: 'verde' }, PUERTO: { texto: 'Puerto', color: 'azul' },
  ADUANA: { texto: 'Aduana', color: 'morado' }, TALLER: { texto: 'Taller', color: 'gris' }, GASOLINERA: { texto: 'Gasolinera', color: 'gris' },
  ZONA_RIESGO: { texto: 'Zona de riesgo', color: 'rojo' }, OTRO: { texto: 'Otro', color: 'gris' },
}
const duracion = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`)

export default function Geocercas() {
  const { puede } = usePermisos()
  const config = puede('gps.configurar')
  const [desde, setDesde] = useState(ahoraLocal(-24 * 7))
  const [hasta, setHasta] = useState(ahoraLocal())
  const lista = useConsulta('/gps/geocercas')
  const vis = useConsulta('/gps/geocercas/visitas', { desde: deLocal(desde), hasta: deLocal(hasta) })
  const [editando, setEditando] = useState(null) // null | 'nueva' | geocerca
  const listo = () => { setEditando(null); lista.recargar(); vis.recargar() }
  const d = vis.datos
  return (
    <div className="space-y-4">
      {d && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Cifra titulo="Visitas" valor={d.resumen.visitas} detalle={`${d.resumen.adentroAhora} unidad(es) adentro ahora`} />
          <Cifra titulo="Con estadía" valor={d.resumen.conEstadia} detalle={`Más de ${d.libreHoras} h en cliente, puerto o aduana`} tono={d.resumen.conEstadia ? 'malo' : null} />
          <Cifra titulo="Horas de estadía" valor={num(d.resumen.horasEstadia, 1)} detalle="Para cobrar al cliente" />
          <Cifra titulo="Zonas de riesgo" valor={d.resumen.zonaRiesgo} detalle="Entradas en el período" tono={d.resumen.zonaRiesgo ? 'malo' : 'bueno'} />
        </div>
      )}

      <section className="rounded-superficie border bg-white p-4">
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <h2 className="mr-auto font-medium">Visitas</h2>
          <label>Desde<input type="datetime-local" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} className={ent} /></label>
          <label>Hasta<input type="datetime-local" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} className={ent} /></label>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs text-gray-500"><tr><th className="px-3 py-2">Unidad</th><th className="px-3 py-2">Lugar</th><th className="px-3 py-2">Viaje</th><th className="px-3 py-2">Entrada</th><th className="px-3 py-2">Salida</th><th className="px-3 py-2 text-right">Tiempo</th><th className="px-3 py-2 text-right">Estadía</th></tr></thead>
            <tbody className="divide-y">
              {(d?.visitas ?? []).map((v) => (
                <tr key={`${v.cabezalId}-${v.geocercaId}-${v.entrada}`} className={v.tipo === 'ZONA_RIESGO' ? 'bg-red-50' : ''}>
                  <td className="px-3 py-2 font-medium">{v.cabezal}</td>
                  <td className="px-3 py-2">{v.geocerca} <Etiqueta color={TIPOS[v.tipo]?.color}>{TIPOS[v.tipo]?.texto ?? v.tipo}</Etiqueta></td>
                  <td className="px-3 py-2">{v.viaje ?? '—'}{v.cliente && <span className="block text-xs text-gray-500">{v.cliente}{v.delViaje ? ' · destino del viaje' : ''}</span>}{v.aTiempo !== null && <Etiqueta color={v.aTiempo ? 'verde' : 'rojo'}>{v.aTiempo ? 'Llegó a tiempo' : 'Llegó tarde'}</Etiqueta>}</td>
                  <td className="px-3 py-2">{fechaHora(v.entrada)}</td>
                  <td className="px-3 py-2">{v.adentro ? <Etiqueta color="azul">Adentro</Etiqueta> : fechaHora(v.salida)}</td>
                  <td className="cifra px-3 py-2 text-right">{duracion(v.minutos)}</td>
                  <td className="cifra px-3 py-2 text-right">{v.estadiaMin ? <span className="font-semibold text-red-700">{duracion(v.estadiaMin)}</span> : '—'}</td>
                </tr>
              ))}
              {d && !d.visitas.length && <tr><td colSpan={7} className="px-3 py-8 text-center text-gray-500">Sin visitas en el período.</td></tr>}
              {!d && <tr><td colSpan={7} className="px-3 py-8 text-center text-gray-500">{vis.cargando ? 'Calculando…' : 'Sin datos'}</td></tr>}
            </tbody>
          </table>
        </div>
        {d?.porLugar.length > 0 && (
          <p className="mt-3 text-xs text-gray-600">Tiempo promedio por lugar: {d.porLugar.map((l) => `${l.geocerca} ${l.promedioMin !== null ? duracion(l.promedioMin) : '—'} (${l.visitas} visita${l.visitas === 1 ? '' : 's'})`).join(' · ')}</p>
        )}
      </section>

      <section className="rounded-superficie border bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-medium">Geocercas</h2>
            <p className="text-sm text-gray-500">Un círculo por lugar. Las visitas se calculan con las posiciones del GPS y de la app del piloto.</p>
          </div>
          {config && editando !== 'nueva' && <button type="button" onClick={() => setEditando('nueva')} className="rounded-control bg-green-700 px-3 py-2 text-sm text-white hover:bg-green-800">Nueva geocerca</button>}
        </div>
        {editando === 'nueva' && <Formulario onListo={listo} onCancelar={() => setEditando(null)} />}
        <ul className="mt-3 divide-y text-sm">
          {(lista.datos ?? []).map((g) => (
            <li key={g.id} className={`py-2 ${g.activo ? '' : 'text-gray-400'}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{g.nombre}</span>
                <Etiqueta color={TIPOS[g.tipo]?.color}>{TIPOS[g.tipo]?.texto ?? g.tipo}</Etiqueta>
                {!g.activo && <Etiqueta>Inactiva</Etiqueta>}
                {g.adentro.map((c) => <Etiqueta key={c} color="azul">{c} adentro</Etiqueta>)}
                <span className="ml-auto flex gap-3">
                  <a href={enlaceMapa(g.latitud, g.longitud)} target="_blank" rel="noreferrer" className="text-green-700 hover:underline">Mapa</a>
                  {config && <button type="button" onClick={() => setEditando(g)} className="text-green-700 hover:underline">Editar</button>}
                </span>
              </div>
              <p className="text-xs text-gray-500">{g.cliente ? `${g.cliente} · ` : ''}radio {num(g.radioM)} m · {g.latitud}, {g.longitud}</p>
              {editando?.id === g.id && <Formulario actual={g} onListo={listo} onCancelar={() => setEditando(null)} />}
            </li>
          ))}
          {lista.datos && !lista.datos.length && <li className="py-6 text-center text-gray-500">Aún no hay geocercas. Empiece por su predio, sus clientes principales, el puerto y las aduanas.</li>}
        </ul>
      </section>
    </div>
  )
}

function Formulario({ actual, onListo, onCancelar }) {
  const { clientes } = useCatalogos()
  const { datos: u } = useConsulta('/gps/ultimas')
  const [f, setF] = useState({ nombre: actual?.nombre ?? '', tipo: actual?.tipo ?? 'CLIENTE', terceroId: actual?.terceroId ?? '', latitud: actual?.latitud ?? '', longitud: actual?.longitud ?? '', radioM: actual?.radioM ?? 300, activo: actual?.activo ?? true })
  const [pegar, setPegar] = useState('')
  const [enviando, setEnviando] = useState(false)
  const campo = (k) => ({ value: f[k], onChange: (e) => setF((x) => ({ ...x, [k]: e.target.value })) })
  // "14.6349, -90.5069" copiado de Google Maps (clic derecho en el punto)
  const usarPegado = (t) => {
    setPegar(t)
    const m = t.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/)
    if (m) {setF((x) => ({ ...x, latitud: m[1], longitud: m[2] }))}
  }
  const usarUnidad = (id) => {
    const p = u?.unidades.find((x) => String(x.cabezalId) === id)?.posicion
    if (p) {setF((x) => ({ ...x, latitud: String(p.latitud), longitud: String(p.longitud) }))}
  }
  const guardar = async () => {
    setEnviando(true)
    const cuerpo = { ...f, terceroId: f.terceroId ? Number(f.terceroId) : null }
    const r = actual ? await enviar('put', `/gps/geocercas/${actual.id}`, cuerpo) : await enviar('post', '/gps/geocercas', cuerpo)
    setEnviando(false)
    if (r) {onListo()}
  }
  const conUbicacion = (u?.unidades ?? []).filter((x) => x.posicion)
  return (
    <div className="mt-3 space-y-3 rounded-control border bg-gray-50 p-3 text-sm">
      <div className="grid gap-3 md:grid-cols-3">
        <label>Nombre<input {...campo('nombre')} placeholder="Ej. Bodega DICESA zona 12" className={ent} /></label>
        <label>Tipo<select {...campo('tipo')} className={ent}>{Object.entries(TIPOS).map(([k, t]) => <option key={k} value={k}>{t.texto}</option>)}</select></label>
        <label>Cliente (opcional)<select {...campo('terceroId')} className={ent}><option value="">—</option>{clientes.map((c) => <option key={c.id} value={c.id}>{nombreTercero(c)}</option>)}</select></label>
        <label className="md:col-span-2">Pegar coordenadas de Google Maps<input value={pegar} onChange={(e) => usarPegado(e.target.value)} placeholder="14.6349, -90.5069" className={ent} /></label>
        <label>O usar donde está la unidad<select value="" onChange={(e) => usarUnidad(e.target.value)} className={ent}><option value="">Elegir…</option>{conUbicacion.map((x) => <option key={x.cabezalId} value={x.cabezalId}>{x.codigo} · {x.placa}</option>)}</select></label>
        <label>Latitud<input {...campo('latitud')} inputMode="decimal" className={ent} /></label>
        <label>Longitud<input {...campo('longitud')} inputMode="decimal" className={ent} /></label>
        <label>Radio (metros)<input {...campo('radioM')} type="number" min={50} max={20000} step={50} className={ent} /></label>
      </div>
      <p className="text-xs text-gray-500">Radio sugerido: 150 a 300 m para una bodega, 500 m a 1.5 km para un puerto o aduana, 1 a 3 km para una zona de riesgo.</p>
      {actual && <label className="flex items-center gap-2"><input type="checkbox" checked={f.activo} onChange={(e) => setF((x) => ({ ...x, activo: e.target.checked }))} />Activa</label>}
      <div className="flex flex-wrap gap-2">
        {hay(f.latitud) && f.latitud !== '' && <a href={enlaceMapa(f.latitud, f.longitud)} target="_blank" rel="noreferrer" className="rounded-control border px-3 py-2 hover:bg-white">Ver punto en el mapa</a>}
        <button type="button" disabled={enviando} onClick={guardar} className="rounded-control bg-green-700 px-3 py-2 text-white hover:bg-green-800 disabled:opacity-50">{actual ? 'Guardar cambios' : 'Crear geocerca'}</button>
        <button type="button" onClick={onCancelar} className="px-3 py-2 text-gray-600 hover:underline">Cancelar</button>
      </div>
    </div>
  )
}
