// ─────────────────────────────────────────────────────────────────────────────
// INTEGRACIÓN GPS: conectar cualquier proveedor sin tocar código. El proveedor manda sus posiciones a una dirección
// propia de la integración con un token; aquí se elige el formato (Traccar, flespi o genérico con mapeo de campos),
// se prueba con un mensaje de ejemplo y se anota el IMEI / id de cada cabezal.
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from 'react'
import api from '../../services/api'
import { Etiqueta } from './comun'
import { enviar, ent, fechaHora, hace, num, useConsulta } from './util'

const FORMATOS = {
  TRACCAR: { texto: 'Traccar (recomendado)', ayuda: 'Traccar recibe a casi cualquier equipo (Teltonika, Queclink, Concox, Coban, Ruptela…) y reenvía cada posición aquí. Al crear la integración verá la configuración lista para copiar en traccar.xml.' },
  FLESPI: { texto: 'flespi', ayuda: 'En flespi cree un «stream» HTTP hacia la dirección de abajo y ponga el token en el encabezado X-Token.' },
  GENERICO: { texto: 'Genérico (JSON)', ayuda: 'Cualquier proveedor que mande JSON por webhook. Indique en qué campo viene cada dato (puede usar puntos: posicion.lat).' },
}
const MAPEO_VACIO = { lista: '', ident: 'imei', placa: '', latitud: 'lat', longitud: 'lng', fecha: 'time', fechaFormato: 'ISO', velocidad: 'speed', velocidadUnidad: 'KMH', rumbo: '', odometro: '', odometroUnidad: 'KM', motor: '' }
const EJEMPLO = {
  TRACCAR: { position: { latitude: 14.6349, longitude: -90.5069, speed: 32.4, course: 90, fixTime: new Date().toISOString(), attributes: { ignition: true, totalDistance: 152340000 } }, device: { name: 'C-001', uniqueId: '356307042441013' } },
  FLESPI: [{ ident: '356307042441013', 'position.latitude': 14.6349, 'position.longitude': -90.5069, 'position.speed': 60, timestamp: Math.floor(Date.now() / 1000) }],
  GENERICO: { imei: '356307042441013', lat: 14.6349, lng: -90.5069, time: new Date().toISOString(), speed: 60 },
}

const urlEntrada = (ruta) => new URL(`${api.defaults.baseURL ?? ''}${ruta}`, window.location.origin).href
const copiar = (t) => navigator.clipboard?.writeText(t)

export default function IntegracionGps() {
  const { datos: d, cargando, recargar } = useConsulta('/gps/integraciones')
  const [editando, setEditando] = useState(null) // null | 'nueva' | integración
  const [tokenNuevo, setTokenNuevo] = useState(null) // { id, token } mostrado una sola vez
  if (!d) {return <p className="text-sm text-gray-500">{cargando ? 'Cargando…' : 'Sin datos'}</p>}
  const renovar = async (i) => {
    if (!window.confirm(`¿Renovar el token de «${i.nombre}»? El actual deja de funcionar y hay que cambiarlo en el proveedor.`)) {return}
    const r = await enviar('post', `/gps/integraciones/${i.id}/token`)
    if (r?.data) { setTokenNuevo({ id: i.id, token: r.data.token }); recargar() }
  }
  const activar = async (i) => { if (await enviar('put', `/gps/integraciones/${i.id}`, { activo: !i.activo })) {recargar()} }
  return (
    <div className="space-y-4">
      <section className="rounded-superficie border bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-medium">Proveedores de GPS conectados</h2>
            <p className="text-sm text-gray-500">Cada proveedor manda sus posiciones a su propia dirección con un token. No hace falta programar nada al cambiar de proveedor.</p>
          </div>
          {editando !== 'nueva' && <button type="button" onClick={() => setEditando('nueva')} className="rounded-control bg-green-700 px-3 py-2 text-sm text-white hover:bg-green-800">Conectar proveedor</button>}
        </div>
        {editando === 'nueva' && <Formulario onListo={(r) => { setEditando(null); if (r?.token) {setTokenNuevo({ id: r.id, token: r.token })} recargar() }} onCancelar={() => setEditando(null)} />}
        {d.integraciones.length === 0 && editando !== 'nueva' && <p className="mt-3 text-sm text-gray-500">Aún no hay proveedor conectado. Mientras tanto, la ubicación sale de la app del piloto.</p>}
        <ul className="mt-3 space-y-3">
          {d.integraciones.map((i) => (
            <li key={i.id} className="rounded-control border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{i.nombre}</span>
                <Etiqueta>{FORMATOS[i.formato]?.texto ?? i.formato}</Etiqueta>
                {i.activo ? <Etiqueta color="verde">Activa</Etiqueta> : <Etiqueta color="gris">Pausada</Etiqueta>}
                <span className="ml-auto flex flex-wrap gap-3">
                  <button type="button" onClick={() => setEditando(i)} className="text-green-700 hover:underline">Editar</button>
                  <button type="button" onClick={() => activar(i)} className="text-green-700 hover:underline">{i.activo ? 'Pausar' : 'Activar'}</button>
                  <button type="button" onClick={() => renovar(i)} className="text-green-700 hover:underline">Renovar token</button>
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="break-all rounded bg-gray-100 px-2 py-1 text-xs">{urlEntrada(i.ruta)}</code>
                <button type="button" onClick={() => copiar(urlEntrada(i.ruta))} className="text-xs text-green-700 hover:underline">Copiar</button>
                <span className="text-xs text-gray-500">Token terminado en …{i.tokenFinal}</span>
              </div>
              {tokenNuevo?.id === i.id && (
                <div className="mt-2 rounded-control border border-amber-300 bg-amber-50 p-2">
                  <p className="text-xs text-amber-800">Copie este token ahora: no se vuelve a mostrar.</p>
                  <div className="flex flex-wrap items-center gap-2"><code className="break-all text-sm">{tokenNuevo.token}</code><button type="button" onClick={() => copiar(tokenNuevo.token)} className="text-xs text-green-700 hover:underline">Copiar</button></div>
                </div>
              )}
              <p className="mt-2 text-xs text-gray-600">
                {num(i.recibidas)} posiciones recibidas · {num(i.descartadas)} descartadas · {i.ultimaRecepcion ? `última ${hace(i.ultimaRecepcion)} (${fechaHora(i.ultimaRecepcion)})` : 'aún no llega nada'}
              </p>
              {i.ultimoAviso && <p className="mt-1 text-xs text-amber-700">Último aviso: {i.ultimoAviso}</p>}
              {i.formato === 'TRACCAR' && <ConfigTraccar url={urlEntrada(i.ruta)} token={tokenNuevo?.id === i.id ? tokenNuevo.token : null} abierto={tokenNuevo?.id === i.id} />}
              {editando?.id === i.id && <Formulario actual={i} onListo={() => { setEditando(null); recargar() }} onCancelar={() => setEditando(null)} />}
            </li>
          ))}
        </ul>
      </section>
      <Identificadores key={d.cabezales.map((c) => `${c.id}:${c.gpsId ?? ''}`).join('|')} cabezales={d.cabezales} onGuardado={recargar} />
    </div>
  )
}

/** Lo que se pega en traccar.xml (Traccar 5 y 6) para que reenvíe cada posición a esta integración. */
function configTraccar(url, token) {
  const destino = `${url}?token=${token ?? 'PEGUE_AQUI_EL_TOKEN'}`.replace(/&/g, '&amp;')
  return [
    '<!-- ALEXUS Transportes: reenviar cada posición -->',
    '<entry key=\'forward.enable\'>true</entry>',
    '<entry key=\'forward.type\'>json</entry>',
    '<entry key=\'forward.json\'>true</entry>',
    `<entry key='forward.url'>${destino}</entry>`,
    '<entry key=\'forward.retry.enable\'>true</entry>',
  ].join('\n')
}

function ConfigTraccar({ url, token, abierto }) {
  const texto = configTraccar(url, token)
  return (
    <details open={abierto} className="mt-2 rounded-control border bg-gray-50 p-2 text-xs">
      <summary className="cursor-pointer font-medium text-gray-700">Configuración para Traccar</summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-gray-700">
        <li>En Traccar, cree cada equipo con su <b>IMEI como identificador</b> y anote ese mismo IMEI abajo, en el cabezal.</li>
        <li>Pegue estas líneas dentro de <code>&lt;properties&gt;</code> en <code>conf/traccar.xml</code>{token ? '' : ' (cambie PEGUE_AQUI_EL_TOKEN por el token; si no lo tiene, use «Renovar token»)'} y reinicie Traccar.</li>
        <li>Mueva una unidad o espere su siguiente reporte: aquí sube «posiciones recibidas» y en «Dónde están ahora» aparece como GPS.</li>
      </ol>
      <pre className="mt-2 overflow-x-auto rounded bg-white p-2">{texto}</pre>
      <button type="button" onClick={() => copiar(texto)} className="text-green-700 hover:underline">Copiar configuración</button>
      <span className="ml-2 text-gray-500">La dirección debe ser alcanzable desde el servidor de Traccar (use la dirección pública del sistema, no localhost).</span>
    </details>
  )
}

function Formulario({ actual, onListo, onCancelar }) {
  const [nombre, setNombre] = useState(actual?.nombre ?? '')
  const [formato, setFormato] = useState(actual?.formato ?? 'TRACCAR')
  const [mapeo, setMapeo] = useState({ ...MAPEO_VACIO, ...(actual?.mapeo ?? {}) })
  const [ejemplo, setEjemplo] = useState(JSON.stringify(EJEMPLO[actual?.formato ?? 'TRACCAR'], null, 2))
  const [prueba, setPrueba] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const cambiarFormato = (f) => { setFormato(f); setPrueba(null); if (!actual) {setEjemplo(JSON.stringify(EJEMPLO[f], null, 2))} }
  const m = (k) => ({ value: mapeo[k] ?? '', onChange: (e) => setMapeo((x) => ({ ...x, [k]: e.target.value })) })
  const mapeoLimpio = () => (formato === 'GENERICO' ? Object.fromEntries(Object.entries(mapeo).map(([k, v]) => [k, v === '' ? null : v])) : null)
  const probar = async () => {
    let cuerpo
    try { cuerpo = JSON.parse(ejemplo) } catch { setPrueba({ error: 'El mensaje de ejemplo no es JSON válido' }); return }
    const r = await enviar('post', '/gps/integraciones/probar', { formato, mapeo: mapeoLimpio(), cuerpo })
    setPrueba(r?.data ?? null)
  }
  const guardar = async () => {
    setEnviando(true)
    const cuerpo = { nombre, formato, mapeo: mapeoLimpio() }
    const r = actual ? await enviar('put', `/gps/integraciones/${actual.id}`, cuerpo) : await enviar('post', '/gps/integraciones', cuerpo)
    setEnviando(false)
    if (r) {onListo(r.data)}
  }
  return (
    <div className="mt-3 space-y-3 rounded-control border bg-gray-50 p-3 text-sm">
      <div className="grid gap-3 md:grid-cols-2">
        <label>Nombre<input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej. GPS Guatemala (Traccar)" className={ent} /></label>
        <label>Formato<select value={formato} onChange={(e) => cambiarFormato(e.target.value)} className={ent}>{Object.entries(FORMATOS).map(([k, f]) => <option key={k} value={k}>{f.texto}</option>)}</select></label>
      </div>
      <p className="text-xs text-gray-600">{FORMATOS[formato].ayuda}</p>
      {formato === 'GENERICO' && (
        <div className="grid gap-2 md:grid-cols-3">
          <label>Lista de posiciones<input {...m('lista')} placeholder="vacío si es una sola" className={ent} /></label>
          <label>IMEI / id<input {...m('ident')} className={ent} /></label>
          <label>Placa<input {...m('placa')} className={ent} /></label>
          <label>Latitud<input {...m('latitud')} className={ent} /></label>
          <label>Longitud<input {...m('longitud')} className={ent} /></label>
          <label>Fecha<input {...m('fecha')} className={ent} /></label>
          <label>Formato de fecha<select {...m('fechaFormato')} className={ent}><option value="ISO">ISO (2026-12-15T10:00:00Z)</option><option value="UNIX_S">Unix en segundos</option><option value="UNIX_MS">Unix en milisegundos</option></select></label>
          <label>Velocidad<input {...m('velocidad')} className={ent} /></label>
          <label>Unidad de velocidad<select {...m('velocidadUnidad')} className={ent}><option value="KMH">km/h</option><option value="MPH">mph</option><option value="NUDOS">nudos</option><option value="MS">m/s</option></select></label>
          <label>Rumbo<input {...m('rumbo')} className={ent} /></label>
          <label>Odómetro<input {...m('odometro')} className={ent} /></label>
          <label>Unidad de odómetro<select {...m('odometroUnidad')} className={ent}><option value="KM">km</option><option value="M">metros</option><option value="MI">millas</option></select></label>
          <label>Motor encendido<input {...m('motor')} className={ent} /></label>
        </div>
      )}
      <label className="block">Mensaje de ejemplo del proveedor<textarea value={ejemplo} onChange={(e) => setEjemplo(e.target.value)} rows={6} className={`${ent} font-mono text-xs`} /></label>
      {prueba && (prueba.error ? <p className="text-red-700">{prueba.error}</p> : (
        <div className="rounded-control border bg-white p-2 text-xs">
          <p>{prueba.leidas} posición(es) leída(s) · {prueba.descartadas} descartada(s){prueba.sinUnidad?.length ? ` · sin cabezal: ${prueba.sinUnidad.join(', ')} (anote su IMEI abajo)` : ''}</p>
          <ul className="mt-1 space-y-0.5">{prueba.posiciones.map((p, k) => <li key={k}>{p.cabezal ?? <span className="text-amber-700">{p.ident ?? p.placa} sin cabezal</span>} · {p.latitud}, {p.longitud} · {fechaHora(p.fecha)}{p.velocidad !== null && p.velocidad !== undefined ? ` · ${num(p.velocidad)} km/h` : ''}</li>)}</ul>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={probar} className="rounded-control border px-3 py-2 hover:bg-white">Probar con el ejemplo</button>
        <button type="button" disabled={enviando} onClick={guardar} className="rounded-control bg-green-700 px-3 py-2 text-white hover:bg-green-800 disabled:opacity-50">{actual ? 'Guardar cambios' : 'Crear y ver token'}</button>
        <button type="button" onClick={onCancelar} className="px-3 py-2 text-gray-600 hover:underline">Cancelar</button>
      </div>
    </div>
  )
}

function Identificadores({ cabezales, onGuardado }) {
  const [ids, setIds] = useState(() => Object.fromEntries(cabezales.map((c) => [c.id, c.gpsId ?? ''])))
  const cambios = cabezales.filter((c) => (c.gpsId ?? '') !== (ids[c.id] ?? '').trim())
  const guardar = async () => {
    const r = await enviar('put', '/gps/identificadores', { cabezales: cambios.map((c) => ({ cabezalId: c.id, gpsId: ids[c.id].trim() || null })) })
    if (r) {onGuardado()}
  }
  return (
    <section className="rounded-superficie border bg-white p-4">
      <h2 className="font-medium">IMEI / id de cada cabezal en el GPS</h2>
      <p className="text-sm text-gray-500">Con esto se sabe a qué cabezal pertenece cada posición. Si se deja vacío, se intenta por la placa.</p>
      <div className="mt-3 grid gap-2 md:grid-cols-2">
        {cabezales.map((c) => (
          <label key={c.id} className="flex items-center gap-2 text-sm">
            <span className="w-40 shrink-0">{c.codigo} · {c.placa}</span>
            <input value={ids[c.id] ?? ''} onChange={(e) => setIds((x) => ({ ...x, [c.id]: e.target.value }))} maxLength={40} placeholder="IMEI" className="w-full rounded-control border px-3 py-1.5" />
          </label>
        ))}
      </div>
      <button type="button" disabled={!cambios.length} onClick={guardar} className="mt-3 rounded-control bg-green-700 px-3 py-2 text-sm text-white hover:bg-green-800 disabled:opacity-50">Guardar {cambios.length ? `(${cambios.length})` : ''}</button>
    </section>
  )
}
