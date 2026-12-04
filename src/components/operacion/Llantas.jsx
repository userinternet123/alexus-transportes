// ─────────────────────────────────────────────────────────────────────────────
// LLANTAS: el mapa de cada unidad (qué llanta va en cada posición y cuánto labrado le queda), el inventario, y por
// cada llanta sus vidas (nueva, reencauches) con km y costo por km. Montar, rotar, medir, reencauchar y desechar.
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { usePermisos } from '../../hooks/usePermisos'
import { useEstadoOpciones } from '../../hooks/useOpcionesRemotas'
import { Q } from '../comun/formato'
import Campo from '../comun/Campo'
import Hoja from '../comun/Hoja'
import Modal from '../comun/Modal'
import { Boton, BotonPrimario, Etiqueta, Pestanas } from './comun'
import { ent, enviar, fecha, hay, hoy, nombreTercero, num, useCatalogos, useConsulta } from './util'

const VISTAS = [['UNIDAD', 'Por unidad'], ['INVENTARIO', 'Inventario'], ['RENDIMIENTO', 'Rendimiento por marca']]
const ESTADO = { EN_BODEGA: ['En bodega', 'gris'], MONTADA: ['Montada', 'azul'], EN_REENCAUCHE: ['En reencauche', 'morado'], DESECHADA: ['Desechada', 'gris'] }
const LABRADO = { OK: ['bg-green-100 text-green-900 border-green-300', 'Bien'], AVISO: ['bg-amber-100 text-amber-900 border-amber-400', 'Cerca del mínimo'], RETIRAR: ['bg-red-100 text-red-900 border-red-400', 'En el mínimo'], SIN_MEDIR: ['bg-white text-gray-700 border-gray-300', 'Sin medir'] }
const MOTIVOS = [['DESGASTE', 'Desgaste'], ['DANO', 'Daño'], ['PONCHADURA', 'Ponchadura'], ['ROTACION', 'Rotación'], ['REENCAUCHE', 'A reencauche'], ['OTRO', 'Otro']]
/** Las mismas posiciones que el servidor: dirección sencilla en el cabezal, ejes duales en lo demás. */
const posicionesDe = (tipo, ejes = tipo === 'C' ? 3 : 2) => Array.from({ length: Number(ejes) }, (_, i) => i + 1)
  .flatMap((e) => (tipo === 'C' && e === 1 ? [['E1-I', 'Eje 1, izquierda'], ['E1-D', 'Eje 1, derecha']] : [[`E${e}-IE`, `Eje ${e}, izquierda exterior`], [`E${e}-II`, `Eje ${e}, izquierda interior`], [`E${e}-DI`, `Eje ${e}, derecha interior`], [`E${e}-DE`, `Eje ${e}, derecha exterior`]]))
const cpk = (v) => (hay(v) ? `Q${num(v, 4)}/km` : '—')

export default function Llantas() {
  const [params, setParams] = useSearchParams()
  const vista = VISTAS.some(([k]) => k === params.get('vista')) ? params.get('vista') : 'UNIDAD'
  const setVista = (v) => setParams((p) => { p.set('vista', v); return p }, { replace: true })
  const [abierta, setAbierta] = useState(null)
  const [version, setVersion] = useState(0)
  const cambio = () => setVersion((v) => v + 1)
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <Pestanas opciones={VISTAS} valor={vista} onCambio={setVista} />
      {vista === 'UNIDAD' && <PorUnidad key={version} onAbrir={setAbierta} onCambio={cambio} />}
      {vista === 'INVENTARIO' && <Inventario key={version} onAbrir={setAbierta} />}
      {vista === 'RENDIMIENTO' && <Rendimiento />}
      <Detalle id={abierta} onCerrar={() => setAbierta(null)} onCambio={cambio} />
    </div>
  )
}

function PorUnidad({ onAbrir, onCambio }) {
  const { puede } = usePermisos()
  const { cabezales, remolques } = useCatalogos()
  const [params, setParams] = useSearchParams()
  const unidad = params.get('unidad') ?? ''
  const setUnidad = (v) => setParams((p) => { p.set('unidad', v); return p }, { replace: true })
  const elegida = unidad || (cabezales[0] ? `C:${cabezales[0].id}` : '')
  const [tipo, id] = elegida.split(':')
  const { datos: m, recargar } = useConsulta(id ? '/gestion-llantas/mapa' : null, tipo === 'C' ? { cabezalId: id } : { remolqueId: id })
  const [montar, setMontar] = useState(null)
  const ejes = m ? [...new Set(m.posiciones.map((p) => p.eje))] : []
  return (
    <>
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label>Unidad<select value={elegida} onChange={(e) => setUnidad(e.target.value)} className="mt-1 block rounded-control border px-2 py-1.5"><optgroup label="Cabezales">{cabezales.map((c) => <option key={c.id} value={`C:${c.id}`}>{c.codigo} · {c.placa}</option>)}</optgroup><optgroup label="Remolques">{remolques.map((r) => <option key={r.id} value={`R:${r.id}`}>{r.codigo} · {r.placa}</option>)}</optgroup></select></label>
        {m && <p className="text-gray-500">{m.unidad.ejes} ejes · {num(m.unidad.km)} km{m.unidad.tipo === 'REMOLQUE' ? ' (de sus viajes)' : ''} · labrado: aviso a {m.umbral.aviso} mm, mínimo {m.umbral.retiro} mm</p>}
      </div>
      {m && (
        <section className="rounded-superficie border bg-white p-4">
          <p className="mb-3 text-center text-xs uppercase tracking-wide text-gray-400">Frente</p>
          <div className="mx-auto max-w-xl space-y-4">
            {ejes.map((e) => {
              const fila = m.posiciones.filter((p) => p.eje === e)
              const izq = fila.filter((p) => /-I/.test(p.posicion)).sort((a, b) => (a.posicion.endsWith('E') ? -1 : 1) - (b.posicion.endsWith('E') ? -1 : 1))
              const der = fila.filter((p) => /-D/.test(p.posicion)).sort((a, b) => (a.posicion.endsWith('I') ? -1 : 1) - (b.posicion.endsWith('I') ? -1 : 1))
              return (
                <div key={e} className="flex items-center justify-between gap-2">
                  <div className="flex gap-1.5">{izq.map((p) => <Posicion key={p.posicion} p={p} onAbrir={onAbrir} onMontar={puede('llantas.editar') ? () => setMontar(p) : null} />)}</div>
                  <div className="flex flex-1 flex-col items-center"><span className="h-1 w-full rounded bg-gray-300" aria-hidden /><span className="mt-1 text-xs text-gray-500">Eje {e}{m.unidad.tipo === 'CABEZAL' && e === 1 ? ' · dirección' : ''}</span></div>
                  <div className="flex gap-1.5">{der.map((p) => <Posicion key={p.posicion} p={p} onAbrir={onAbrir} onMontar={puede('llantas.editar') ? () => setMontar(p) : null} />)}</div>
                </div>
              )
            })}
          </div>
          <ul className="mt-4 flex flex-wrap justify-center gap-3 text-xs text-gray-600">{Object.entries(LABRADO).map(([k, [cls, t]]) => <li key={k} className="flex items-center gap-1.5"><span className={`h-3 w-3 rounded border ${cls}`} aria-hidden />{t}</li>)}</ul>
        </section>
      )}
      {montar && m && <Montar posicion={montar} unidad={m.unidad} onCerrar={() => setMontar(null)} onListo={() => { setMontar(null); recargar(); onCambio() }} />}
    </>
  )
}

function Posicion({ p, onAbrir, onMontar }) {
  const l = p.llanta
  if (!l) {
    return <button type="button" disabled={!onMontar} onClick={onMontar} title={`${p.nombre}: vacía`} className="flex h-24 w-16 flex-col items-center justify-center rounded-lg border-2 border-dashed border-gray-300 text-xs text-gray-400 hover:border-green-600 hover:text-green-700 disabled:hover:border-gray-300">Vacía{onMontar && <span className="font-medium">Montar</span>}</button>
  }
  const [cls] = LABRADO[l.estadoLabrado] ?? LABRADO.SIN_MEDIR
  return (
    <button type="button" onClick={() => onAbrir(l.id)} title={`${p.nombre}: ${l.codigo} · ${l.marca ?? ''} · ${hay(l.labrado) ? `${l.labrado} mm` : 'sin medir'} · ${num(l.km)} km en esta posición desde ${fecha(l.desde)}`} className={`flex h-24 w-16 flex-col items-center justify-center rounded-lg border-2 px-1 text-center text-xs leading-tight ${cls}`}>
      <span className="font-semibold">{l.codigo.slice(-4)}</span>
      <span className="truncate">{l.marca ?? ''}</span>
      <span className="cifra mt-1 font-semibold">{hay(l.labrado) ? `${num(l.labrado, 1)} mm` : '—'}</span>
      <span className="text-[10px] opacity-80">{num(l.km)} km</span>
    </button>
  )
}

function Montar({ posicion, unidad, onCerrar, onListo }) {
  const { datos: bodega } = useConsulta('/gestion-llantas', { estado: 'EN_BODEGA' })
  const [f, setF] = useState({ llantaId: '', fecha: hoy(), km: '', profundidadMm: '' })
  const [enviando, setEnviando] = useState(false)
  const ir = async () => {
    setEnviando(true)
    const r = await enviar('post', `/gestion-llantas/${f.llantaId}/montar`, { [unidad.tipo === 'CABEZAL' ? 'cabezalId' : 'remolqueId']: unidad.id, posicion: posicion.posicion, fecha: f.fecha, km: f.km || null, profundidadMm: f.profundidadMm || null })
    setEnviando(false)
    if (r) { onListo() }
  }
  return (
    <Modal abierto titulo={`Montar en ${unidad.codigo} · ${posicion.nombre.toLowerCase()}`} onCerrar={onCerrar} ancho="max-w-md"
      pie={<><Boton onClick={onCerrar}>Cancelar</Boton><BotonPrimario disabled={enviando || !f.llantaId} onClick={ir}>Montar</BotonPrimario></>}>
      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <Campo etiqueta="Llanta en bodega" id="llantaId" requerido className="sm:col-span-2"><select value={f.llantaId} onChange={(e) => setF((x) => ({ ...x, llantaId: e.target.value }))} className={ent}><option value="">{bodega?.length === 0 ? 'No hay llantas en bodega' : 'Elija…'}</option>{bodega?.map((l) => <option key={l.id} value={l.id}>{l.codigo} · {l.marca ?? ''} {l.medida} · {l.vidaNombre.toLowerCase()}</option>)}</select></Campo>
        <Campo etiqueta="Fecha" id="fechaMontaje"><input type="date" max={hoy()} value={f.fecha} onChange={(e) => setF((x) => ({ ...x, fecha: e.target.value }))} className={ent} /></Campo>
        <Campo etiqueta="Odómetro (km)" id="kmMontaje"><input inputMode="numeric" value={f.km} onChange={(e) => setF((x) => ({ ...x, km: e.target.value }))} placeholder={num(unidad.km)} className={`${ent} text-right`} /></Campo>
        <Campo etiqueta="Labrado (mm)" id="mmMontaje"><input inputMode="decimal" value={f.profundidadMm} onChange={(e) => setF((x) => ({ ...x, profundidadMm: e.target.value }))} className={`${ent} text-right`} /></Campo>
      </div>
    </Modal>
  )
}

function Inventario({ onAbrir }) {
  const [estado, setEstado] = useState('ACTIVAS')
  const [q, setQ] = useState('')
  const { datos } = useConsulta('/gestion-llantas', { estado, q: q.trim() || undefined })
  return (
    <>
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label>Estado<select value={estado} onChange={(e) => setEstado(e.target.value)} className="mt-1 block rounded-control border px-2 py-1.5"><option value="ACTIVAS">En uso, bodega y reencauche</option><option value="MONTADA">Montadas</option><option value="EN_BODEGA">En bodega</option><option value="EN_REENCAUCHE">En reencauche</option><option value="DESECHADA">Desechadas</option><option value="TODAS">Todas</option></select></label>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Serie, marca o medida" aria-label="Buscar llanta" className="min-w-0 flex-1 rounded-control border px-3 py-2 sm:max-w-xs" />
      </div>
      <div className="overflow-x-auto rounded-superficie border bg-white">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="text-left text-xs text-gray-500"><tr><th className="px-4 py-2">Llanta</th><th className="py-2">Dónde</th><th className="py-2">Vida</th><th className="py-2 text-right">Km totales</th><th className="py-2 text-right">Costo por km</th><th className="py-2 pl-4">Labrado</th><th className="px-4 py-2">Estado</th></tr></thead>
          <tbody className="divide-y">{datos?.map((l) => {
            const [et, color] = ESTADO[l.estado]
            const [cls, txt] = l.labrado.estado ? LABRADO[l.labrado.estado] : []
            return (
              <tr key={l.id} className="cursor-pointer hover:bg-gray-50" onClick={() => onAbrir(l.id)}>
                <td className="px-4 py-2"><span className="font-medium">{l.codigo}</span><span className="block text-xs text-gray-500">{[l.marca, l.modelo, l.medida].filter(Boolean).join(' · ')}</span></td>
                <td className="py-2">{l.ubicacion ? <>{l.ubicacion.unidad}<span className="block text-xs text-gray-500">{l.ubicacion.posicionNombre}</span></> : l.enReencauche ? `en reencauche desde ${fecha(l.enReencauche.fechaEnvio)}` : '—'}</td>
                <td className="py-2">{l.vidaNombre}</td>
                <td className="cifra py-2 text-right">{num(l.kmTotal)}</td>
                <td className="cifra py-2 text-right">{cpk(l.cpk)}</td>
                <td className="py-2 pl-4">{l.labrado.estado ? <span className={`rounded border px-1.5 py-0.5 text-xs ${cls}`}>{hay(l.labrado.mm) ? `${num(l.labrado.mm, 1)} mm` : txt}</span> : '—'}</td>
                <td className="px-4 py-2"><Etiqueta color={color}>{et}</Etiqueta></td>
              </tr>
            )
          })}{datos && !datos.length && <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-500">No hay llantas en esta vista.</td></tr>}</tbody>
        </table>
      </div>
    </>
  )
}

function Rendimiento() {
  const { datos } = useConsulta('/gestion-llantas/rendimiento')
  if (!datos) { return <p className="text-sm text-gray-500">Cargando…</p> }
  const mejor = {}
  for (const r of datos) { if (r.cpkDefinitivo && hay(r.cpk) && (!mejor[r.medida] || Number(r.cpk) < Number(mejor[r.medida]))) { mejor[r.medida] = r.cpk } }
  return (
    <section className="rounded-superficie border bg-white">
      <p className="border-b px-4 py-3 text-sm text-gray-600">Costo por km = (compra + reencauches) ÷ km recorridos. El dato definitivo sale de las llantas ya desechadas; mientras no haya, se muestra el parcial de las que siguen en uso (cambia mucho al inicio).</p>
      <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm">
        <thead className="text-left text-xs text-gray-500"><tr><th className="px-4 py-2">Marca</th><th className="py-2">Medida</th><th className="py-2 text-right">Llantas</th><th className="py-2 text-right">Km de nueva</th><th className="py-2 text-right">Km por reencauche</th><th className="py-2 text-right">Reencauches</th><th className="px-4 py-2 text-right">Costo por km</th></tr></thead>
        <tbody className="divide-y">{datos.map((r) => {
          const esMejor = r.cpkDefinitivo && hay(r.cpk) && r.cpk === mejor[r.medida]
          return (
            <tr key={`${r.marca}-${r.medida}`} className={esMejor ? 'bg-green-50' : ''}>
              <td className="px-4 py-2 font-medium">{r.marca}{esMejor && <span className="ml-2"><Etiqueta color="verde">Mejor de su medida</Etiqueta></span>}</td>
              <td className="py-2">{r.medida}</td>
              <td className="cifra py-2 text-right">{r.llantas}<span className="block text-xs text-gray-500">{r.enUso} en uso · {r.desechadas} desechadas</span></td>
              <td className="cifra py-2 text-right">{hay(r.kmNueva) ? num(r.kmNueva) : '—'}<span className="block text-xs text-gray-500">{r.medidasNueva ? `${r.medidasNueva} vida(s) terminadas` : 'ninguna terminada'}</span></td>
              <td className="cifra py-2 text-right">{hay(r.kmReencauche) ? num(r.kmReencauche) : '—'}</td>
              <td className="cifra py-2 text-right">{r.reencauches}</td>
              <td className="cifra px-4 py-2 text-right">{cpk(r.cpk)}<span className="block text-xs text-gray-500">{r.cpkDefinitivo ? 'definitivo' : 'parcial'}</span></td>
            </tr>
          )
        })}</tbody>
      </table></div>
    </section>
  )
}

function Detalle({ id, onCerrar, onCambio }) {
  const { puede } = usePermisos()
  const { cabezales, remolques } = useCatalogos()
  const proveedores = useEstadoOpciones(id ? '/terceros/proveedores' : null).opciones
  const { datos: l, recargar } = useConsulta(id ? `/gestion-llantas/${id}` : null)
  const [modo, setModo] = useState(null)
  const [f, setF] = useState({})
  const [enviando, setEnviando] = useState(false)
  if (!id) { return null }
  const edita = puede('llantas.editar')
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const abrir = (m, inicial = {}) => { setModo(m); setF({ fecha: hoy(), ...inicial }) }
  const listo = (ok) => { if (ok) { setModo(null); recargar(); onCambio() } setEnviando(false) }
  const montado = l?.montajes.find((x) => !x.hasta)
  const reenc = l?.reencauches.find((x) => x.resultado === 'ENVIADA')
  const n = (v) => (v === '' || !hay(v) ? null : Number(v))
  const ir = async () => {
    setEnviando(true)
    if (modo === 'medir') { return listo(await enviar('post', `/gestion-llantas/${l.id}/mediciones`, { fecha: f.fecha, profundidadMm: n(f.mm), presionPsi: n(f.psi), km: n(f.km) })) }
    if (modo === 'retirar') { return listo(await enviar('post', `/gestion-llantas/${l.id}/retirar`, { fecha: f.fecha, km: n(f.km), profundidadMm: n(f.mm), motivo: f.motivo, destino: f.motivo === 'REENCAUCHE' ? 'REENCAUCHE' : f.destino, proveedorId: n(f.proveedorId), notas: f.notas || null })) }
    if (modo === 'rotar') { const [t, uid] = f.unidad.split(':'); return listo(await enviar('post', `/gestion-llantas/${l.id}/rotar`, { [t === 'C' ? 'cabezalId' : 'remolqueId']: Number(uid), posicion: f.posicion, fecha: f.fecha, km: n(f.km), profundidadMm: n(f.mm), intercambiar: Boolean(f.intercambiar) })) }
    if (modo === 'reencauche') { return listo(await enviar('post', `/gestion-llantas/${l.id}/reencauche`, { fechaEnvio: f.fecha, proveedorId: n(f.proveedorId), documento: f.documento || null })) }
    if (modo === 'resultado') { return listo(await enviar('put', `/gestion-llantas/${l.id}/reencauche/${reenc.id}`, { resultado: f.resultado, fecha: f.fecha, costo: n(f.costo), profundidadMm: n(f.mm), documento: f.documento || null })) }
    if (modo === 'desechar') { return listo(await enviar('put', `/gestion-llantas/${l.id}/desechar`, { motivo: f.motivo })) }
    return listo(false)
  }
  const [et, color] = l ? ESTADO[l.estado] : []
  return (
    <Hoja abierta titulo={l ? `Llanta ${l.codigo}` : 'Llanta'} onCerrar={() => { setModo(null); onCerrar() }}
      pie={l && edita && !modo && (
        <div className="flex w-full flex-wrap justify-end gap-2">
          {l.estado === 'MONTADA' && <><Boton onClick={() => abrir('medir')}>Medir labrado</Boton><Boton onClick={() => abrir('rotar', { unidad: montado?.cabezalId ? `C:${montado.cabezalId}` : montado?.remolqueId ? `R:${montado.remolqueId}` : '', intercambiar: true })}>Rotar o mover</Boton><BotonPrimario onClick={() => abrir('retirar', { motivo: 'DESGASTE', destino: 'BODEGA' })}>Retirar</BotonPrimario></>}
          {l.estado === 'EN_BODEGA' && <><Boton onClick={() => abrir('reencauche')}>Enviar a reencauche</Boton>{puede('llantas.eliminar') && <Boton peligro onClick={() => abrir('desechar')}>Desechar</Boton>}</>}
          {l.estado === 'EN_REENCAUCHE' && reenc && <BotonPrimario onClick={() => abrir('resultado', { resultado: 'REGRESO' })}>Registrar regreso del reencauche</BotonPrimario>}
        </div>
      )}>
      {!l ? <p className="text-sm text-gray-500">Cargando…</p> : (
        <div className="space-y-4 text-sm">
          <section className="rounded-tarjeta bg-white p-4">
            <div className="flex flex-wrap gap-2"><Etiqueta color={color}>{et}</Etiqueta><Etiqueta>{l.vidas[l.vidas.length - 1].nombre}</Etiqueta></div>
            <p className="mt-2 font-medium">{[l.marca, l.modelo, l.medida].filter(Boolean).join(' · ')}</p>
            {montado && <p className="text-gray-600">En {montado.unidad}, {montado.posicionNombre.toLowerCase()} desde {fecha(montado.desde)}</p>}
            {l.motivoBaja && <p className="text-gray-600">Baja: {l.motivoBaja}</p>}
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-control bg-gray-50 p-2"><p className="text-xs text-gray-500">Costo total</p><p className="cifra font-semibold">{Q(l.costo)}</p></div>
              <div className="rounded-control bg-gray-50 p-2"><p className="text-xs text-gray-500">Km</p><p className="cifra font-semibold">{num(l.km)}</p></div>
              <div className="rounded-control bg-gray-50 p-2"><p className="text-xs text-gray-500">Costo por km</p><p className="cifra font-semibold">{cpk(l.cpk)}</p></div>
            </div>
          </section>

          {modo && (
            <section className="grid gap-3 rounded-tarjeta border-2 border-green-600 bg-white p-4 sm:grid-cols-2">
              <h3 className="font-semibold sm:col-span-2">{{ medir: 'Medir labrado', retirar: 'Retirar', rotar: 'Rotar o mover', reencauche: 'Enviar a reencauche', resultado: 'Regreso del reencauche', desechar: 'Desechar' }[modo]}</h3>
              {modo !== 'desechar' && <Campo etiqueta="Fecha" id="fLlanta"><input type="date" max={hoy()} value={f.fecha} onChange={set('fecha')} className={ent} /></Campo>}
              {modo === 'rotar' && <>
                <Campo etiqueta="A la unidad" id="rotUnidad"><select value={f.unidad ?? ''} onChange={set('unidad')} className={ent}><option value="">Elija…</option><optgroup label="Cabezales">{cabezales.map((c) => <option key={c.id} value={`C:${c.id}`}>{c.codigo}</option>)}</optgroup><optgroup label="Remolques">{remolques.map((r) => <option key={r.id} value={`R:${r.id}`}>{r.codigo}</option>)}</optgroup></select></Campo>
                <Campo etiqueta="Posición" id="rotPos"><select value={f.posicion ?? ''} onChange={set('posicion')} className={ent}><option value="">Elija…</option>{f.unidad && posicionesDe(f.unidad.split(':')[0], (f.unidad.startsWith('C') ? cabezales : remolques).find((u) => String(u.id) === f.unidad.split(':')[1])?.ejes).map(([k, v]) => <option key={k} value={k} disabled={montado && k === montado.posicion && f.unidad === (montado.cabezalId ? `C:${montado.cabezalId}` : `R:${montado.remolqueId}`)}>{v}</option>)}</select></Campo>
                <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" checked={Boolean(f.intercambiar)} onChange={set('intercambiar')} className="accent-green-600" /> Si hay otra llanta ahí, intercambiarlas</label>
              </>}
              {['medir', 'retirar', 'rotar'].includes(modo) && <Campo etiqueta="Odómetro (km)" id="kmLlanta"><input inputMode="numeric" value={f.km ?? ''} onChange={set('km')} placeholder="el actual" className={`${ent} text-right`} /></Campo>}
              {['medir', 'retirar', 'rotar', 'resultado'].includes(modo) && <Campo etiqueta="Labrado (mm)" id="mmLlanta" requerido={modo === 'medir'}><input inputMode="decimal" value={f.mm ?? ''} onChange={set('mm')} className={`${ent} text-right`} /></Campo>}
              {modo === 'medir' && <Campo etiqueta="Presión (psi)" id="psiLlanta"><input inputMode="numeric" value={f.psi ?? ''} onChange={set('psi')} className={`${ent} text-right`} /></Campo>}
              {modo === 'retirar' && <>
                <Campo etiqueta="Motivo" id="motLlanta"><select value={f.motivo} onChange={set('motivo')} className={ent}>{MOTIVOS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
                {f.motivo !== 'REENCAUCHE' && <Campo etiqueta="Va a" id="destLlanta"><select value={f.destino} onChange={set('destino')} className={ent}><option value="BODEGA">Bodega</option><option value="REENCAUCHE">Reencauche</option><option value="DESECHO">Desecho</option></select></Campo>}
              </>}
              {(modo === 'reencauche' || (modo === 'retirar' && (f.motivo === 'REENCAUCHE' || f.destino === 'REENCAUCHE'))) && <Campo etiqueta="Reencauchadora" id="provLlanta"><select value={f.proveedorId ?? ''} onChange={set('proveedorId')} className={ent}><option value="">—</option>{proveedores.map((p) => <option key={p.id} value={p.id}>{nombreTercero(p)}</option>)}</select></Campo>}
              {modo === 'resultado' && <>
                <Campo etiqueta="Resultado" id="resLlanta"><select value={f.resultado} onChange={set('resultado')} className={ent}><option value="REGRESO">Regresó reencauchada</option><option value="RECHAZADA">Casco rechazado (se da de baja)</option></select></Campo>
                {f.resultado === 'REGRESO' && <Campo etiqueta="Costo (Q)" id="costoLlanta" requerido><input inputMode="decimal" value={f.costo ?? ''} onChange={set('costo')} className={`${ent} text-right`} /></Campo>}
              </>}
              {['reencauche', 'resultado'].includes(modo) && <Campo etiqueta="Documento" id="docLlanta"><input value={f.documento ?? ''} onChange={set('documento')} maxLength={60} className={ent} /></Campo>}
              {modo === 'desechar' && <Campo etiqueta="Motivo" id="motDesecho" requerido className="sm:col-span-2"><input value={f.motivo ?? ''} onChange={set('motivo')} maxLength={200} className={ent} /></Campo>}
              {modo === 'retirar' && <Campo etiqueta="Notas" id="notasLlanta" className="sm:col-span-2"><input value={f.notas ?? ''} onChange={set('notas')} maxLength={300} className={ent} /></Campo>}
              <div className="flex justify-end gap-2 sm:col-span-2"><Boton onClick={() => setModo(null)}>Cancelar</Boton><BotonPrimario disabled={enviando || (modo === 'medir' && !f.mm) || (modo === 'rotar' && (!f.unidad || !f.posicion)) || (modo === 'desechar' && (f.motivo ?? '').trim().length < 3)} onClick={ir}>{enviando ? 'Guardando…' : 'Guardar'}</BotonPrimario></div>
            </section>
          )}

          <section className="rounded-tarjeta bg-white p-4">
            <h3 className="mb-2 font-semibold">Vidas</h3>
            <table className="w-full"><thead className="text-left text-xs text-gray-500"><tr><th className="py-1">Vida</th><th className="py-1 text-right">Costo</th><th className="py-1 text-right">Km</th><th className="py-1 text-right">Costo por km</th></tr></thead>
              <tbody className="divide-y">{l.vidas.map((v) => <tr key={v.vida}><td className="py-1">{v.nombre}{v.terminada ? '' : <span className="text-xs text-gray-500"> · en curso</span>}</td><td className="cifra py-1 text-right">{Q(v.costo)}</td><td className="cifra py-1 text-right">{num(v.km)}</td><td className="cifra py-1 text-right">{cpk(v.cpk)}</td></tr>)}</tbody>
            </table>
          </section>

          <section className="rounded-tarjeta bg-white p-4">
            <h3 className="mb-2 font-semibold">Labrado</h3>
            <ul className="divide-y">{l.mediciones.map((x) => { const [cls] = LABRADO[x.estado]; return <li key={x.id} className="flex items-center gap-3 py-1.5"><span className={`cifra rounded border px-1.5 py-0.5 text-xs ${cls}`}>{num(x.profundidadMm, 1)} mm</span><span className="flex-1 text-gray-600">{fecha(x.fecha)}{hay(x.km) ? ` · ${num(x.km)} km` : ''}{hay(x.presionPsi) ? ` · ${x.presionPsi} psi` : ''}</span><span className="text-xs text-gray-500">{x.usuario}</span></li> })}
              {!l.mediciones.length && <li className="py-1.5 text-gray-500">Sin mediciones.</li>}</ul>
          </section>

          <section className="rounded-tarjeta bg-white p-4">
            <h3 className="mb-2 font-semibold">Montajes</h3>
            <ul className="divide-y">{l.montajes.map((x) => <li key={x.id} className="py-1.5"><p>{x.unidad} · {x.posicionNombre.toLowerCase()} · {x.vida.toLowerCase()}</p><p className="text-xs text-gray-500">{fecha(x.desde)} → {x.hasta ? fecha(x.hasta) : 'hoy'} · {num(x.km)} km{x.motivo ? ` · ${x.motivo.toLowerCase()}` : ''}</p></li>)}
              {!l.montajes.length && <li className="py-1.5 text-gray-500">Nunca se ha montado (o sus datos vienen de antes).</li>}</ul>
          </section>

          {l.reencauches.length > 0 && <section className="rounded-tarjeta bg-white p-4">
            <h3 className="mb-2 font-semibold">Reencauches</h3>
            <ul className="divide-y">{l.reencauches.map((x) => <li key={x.id} className="flex items-center gap-3 py-1.5"><span className="flex-1">{x.vida}.º · {x.proveedor ?? 'sin reencauchadora'}<span className="block text-xs text-gray-500">enviada {fecha(x.fechaEnvio)}{x.fechaRegreso ? ` · ${x.resultado === 'REGRESO' ? 'regresó' : 'rechazada'} ${fecha(x.fechaRegreso)}` : ' · sin regresar'}</span></span><span className="cifra">{hay(x.costo) ? Q(x.costo) : '—'}</span></li>)}</ul>
          </section>}
        </div>
      )}
    </Hoja>
  )
}
