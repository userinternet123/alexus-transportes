// ─────────────────────────────────────────────────────────────────────────────
// INCIDENTES Y MULTAS: accidentes, multas, robos y daños. Quién fue responsable, cuánto costó, cuánto pagó el seguro
// o el tercero, cuánto se le descuenta al piloto, y las multas con su autoridad, boleta y fecha límite de pago.
// Se pueden registrar desde un caso que reportó el piloto en la app (con sus fotos).
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { usePermisos } from '../../hooks/usePermisos'
import { Q } from '../comun/formato'
import Campo from '../comun/Campo'
import Hoja from '../comun/Hoja'
import Modal from '../comun/Modal'
import { Boton, BotonPrimario, Cifra, Etiqueta, Pestanas } from './comun'
import { CapturaFotos, Galeria } from './Evidencias'
import { ahoraLocal, deLocal, ent, enviar, fecha, fechaHora, hay, hoy, nombrePiloto, paraEnviar, useCatalogos, useConsulta } from './util'

const VISTAS = [['ABIERTOS', 'Abiertos'], ['MULTAS_PENDIENTES', 'Multas por pagar'], ['RECLAMOS', 'Reclamos al seguro'], ['DESCUENTOS', 'Descuentos a pilotos'], ['CERRADOS', 'Cerrados'], ['ANULADOS', 'Anulados'], ['INDICADORES', 'Indicadores']]
const TIPOS = [['ACCIDENTE', 'Accidente'], ['MULTA', 'Multa'], ['ROBO', 'Robo o asalto'], ['DANO_CARGA', 'Daño a la carga'], ['DANO_UNIDAD', 'Daño a la unidad'], ['DANO_TERCEROS', 'Daño a terceros'], ['OTRO', 'Otro']]
const GRAVEDAD = { LEVE: ['Leve', 'gris'], MODERADA: ['Moderada', 'ambar'], GRAVE: ['Grave', 'rojo'] }
const ESTADO = { ABIERTO: ['Abierto', 'azul'], EN_TRAMITE: ['En trámite', 'ambar'], CERRADO: ['Cerrado', 'verde'], ANULADO: ['Anulado', 'gris'] }
const RESPONSABLE = { POR_DETERMINAR: 'Por determinar', PILOTO: 'Piloto', EMPRESA: 'Empresa', TERCERO: 'Tercero' }
const RECLAMO = { NO_APLICA: 'Sin reclamo', EN_TRAMITE: 'En trámite', APROBADO: 'Aprobado', RECHAZADO: 'Rechazado', PAGADO: 'Pagado' }
const MULTA = { PAGADA: ['Multa pagada', 'verde'], VENCIDA: ['Multa vencida', 'rojo'], POR_VENCER: ['Multa por vencer', 'ambar'], PENDIENTE: ['Multa por pagar', 'azul'] }
const AUTORIDADES = ['PMT', 'PNC — División de Tránsito', 'Provial', 'SAT', 'Municipalidad']
const vacio = (v) => (v === '' || !hay(v) ? null : v)

export default function Incidentes() {
  const { puede } = usePermisos()
  const [params, setParams] = useSearchParams()
  const vista = VISTAS.some(([k]) => k === params.get('vista')) ? params.get('vista') : 'ABIERTOS'
  const setVista = (v) => setParams((p) => { p.set('vista', v); p.delete('caso'); return p }, { replace: true })
  const [q, setQ] = useState('')
  const [abierto, setAbierto] = useState(null)
  const [formulario, setFormulario] = useState(null)
  const { datos, recargar } = useConsulta(vista === 'INDICADORES' ? null : '/incidentes', { vista, q: q.trim() || undefined })
  // Desde un caso: /home/incidentes?caso=ID abre el registro con el caso ligado
  const casoId = params.get('caso')
  const { datos: caso } = useConsulta(casoId ? `/casos/${casoId}` : null)
  const desdeCaso = caso && String(caso.id) === casoId && puede('incidentes.registrar')
    ? { casoId: caso.id, cabezalId: caso.cabezalId ?? '', remolqueId: caso.remolqueId ?? '', viajeId: caso.viajeId ?? '', descripcion: [caso.titulo, caso.descripcion].filter(Boolean).join('. '), fecha: ahoraLocal(), caso }
    : null
  const form = formulario ?? desdeCaso
  const cerrarForm = () => { setFormulario(null); if (casoId) { setParams((p) => { p.delete('caso'); return p }, { replace: true }) } }

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Pestanas opciones={VISTAS} valor={vista} onCambio={setVista} />
        {puede('incidentes.registrar') && <BotonPrimario className="ml-auto" onClick={() => setFormulario({})}><Plus className="h-4 w-4" aria-hidden /> Registrar</BotonPrimario>}
      </div>
      {vista === 'INDICADORES' ? <Indicadores /> : (
        <>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Número, boleta, lugar o unidad" aria-label="Buscar incidente" className="w-full rounded-control border px-3 py-2 text-sm sm:max-w-xs" />
          <ul className="divide-y rounded-superficie border bg-white">
            {datos?.map((i) => {
              const [et, color] = ESTADO[i.estado]
              const [gr, cgr] = GRAVEDAD[i.gravedad] ?? GRAVEDAD.LEVE
              return (
                <li key={i.id}><button type="button" onClick={() => setAbierto(i.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left text-sm hover:bg-gray-50">
                  <span className="w-24 font-medium">{i.numero}</span>
                  <span className="min-w-0 flex-1 basis-56"><span className="block truncate font-medium">{i.tipoNombre}{i.lugar ? ` · ${i.lugar}` : ''}</span><span className="block truncate text-xs text-gray-500">{[i.unidad, i.piloto, i.viaje].filter(Boolean).join(' · ') || 'sin unidad'} · {fechaHora(i.fecha)}</span></span>
                  {i.tipo !== 'MULTA' && <Etiqueta color={cgr}>{gr}</Etiqueta>}
                  {MULTA[i.multa.estado] && <Etiqueta color={MULTA[i.multa.estado][1]}>{MULTA[i.multa.estado][0]}{hay(i.multa.dias) && i.multa.estado !== 'PAGADA' ? ` · ${i.multa.dias < 0 ? `hace ${-i.multa.dias} d` : `${i.multa.dias} d`}` : ''}</Etiqueta>}
                  {['EN_TRAMITE', 'APROBADO'].includes(i.estadoReclamo) && <Etiqueta color="morado">Seguro {RECLAMO[i.estadoReclamo].toLowerCase()}</Etiqueta>}
                  {i.descuentoPendiente && <Etiqueta color="ambar">Descontar {Q(i.descuentoPendiente)}</Etiqueta>}
                  <Etiqueta color={color}>{et}</Etiqueta>
                  <span className="cifra w-28 text-right"><span className="block text-xs text-gray-500">costo neto</span>{Q(i.costoNeto)}</span>
                </button></li>
              )
            })}
            {datos && !datos.length && <li className="px-4 py-10 text-center text-sm text-gray-500">No hay incidentes en esta vista.</li>}
          </ul>
        </>
      )}
      {form && <Formulario key={form.id ?? form.casoId ?? 'nuevo'} inicial={form} onCerrar={cerrarForm} onListo={(id) => { cerrarForm(); recargar(); if (id) { setAbierto(id) } }} />}
      <Detalle id={abierto} onCerrar={() => setAbierto(null)} onCambio={recargar} onEditar={(i) => setFormulario({ ...i, editar: true })} />
    </div>
  )
}

/** Registrar (o editar) un incidente. Al editar no se cambia el caso ni cómo se ligó la multa al viaje. */
function Formulario({ inicial, onCerrar, onListo }) {
  const { cabezales, remolques, pilotos } = useCatalogos()
  const { datos: viajesResp } = useConsulta('/viajes', { limit: 60 })
  const viajes = (viajesResp?.viajes ?? []).filter((v) => v.estado !== 'CANCELADO')
  const editar = Boolean(inicial.editar)
  const [f, setF] = useState(() => editar ? {
    tipo: inicial.tipo, gravedad: inicial.gravedad, fecha: new Date(new Date(inicial.fecha).getTime() - 6 * 3_600_000).toISOString().slice(0, 16), lugar: inicial.lugar ?? '', descripcion: inicial.descripcion,
    cabezalId: inicial.cabezal?.id ?? '', remolqueId: inicial.remolque?.id ?? '', pilotoId: inicial.piloto?.id ?? '', viajeId: inicial.viaje?.id ?? '', responsable: inicial.responsable,
    autoridad: inicial.multa.autoridad ?? '', boleta: inicial.multa.boleta ?? '', montoMulta: inicial.multa.monto ?? '', fechaLimitePago: inicial.multa.fechaLimitePago ?? '', pagadaEn: inicial.multa.pagadaEn ?? '', pagadaPor: inicial.multa.pagadaPor ?? '',
    costoDanos: inicial.costoDanos ?? '', aseguradora: inicial.seguro.aseguradora ?? '', numeroReclamo: inicial.seguro.numeroReclamo ?? '', deducible: inicial.seguro.deducible ?? '', estadoReclamo: inicial.seguro.estado, montoRecuperado: inicial.seguro.recuperado ?? '', descuentoPiloto: inicial.descuentoPiloto ?? '', cuotasDescuento: inicial.cuotasDescuento ?? 1,
  } : {
    tipo: inicial.caso ? 'ACCIDENTE' : 'MULTA', gravedad: 'LEVE', fecha: inicial.fecha ?? ahoraLocal(), lugar: '', descripcion: inicial.descripcion ?? '', cabezalId: inicial.cabezalId ?? '', remolqueId: inicial.remolqueId ?? '', pilotoId: '', viajeId: inicial.viajeId ?? '',
    responsable: 'POR_DETERMINAR', autoridad: '', boleta: '', montoMulta: '', fechaLimitePago: '', pagadaEn: '', pagadaPor: '', enViaje: 'NO',
    costoDanos: '', aseguradora: '', numeroReclamo: '', deducible: '', estadoReclamo: 'NO_APLICA', montoRecuperado: '', descuentoPiloto: '', cuotasDescuento: 1, abrirOrden: false, ponerEnTaller: false,
  })
  const [fotos, setFotos] = useState([])
  const [enviando, setEnviando] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const conMulta = f.tipo === 'MULTA' || Number(f.montoMulta) > 0
  const ir = async () => {
    setEnviando(true)
    const cuerpo = {
      tipo: f.tipo, gravedad: f.gravedad, fecha: deLocal(f.fecha), lugar: vacio(f.lugar), descripcion: f.descripcion,
      cabezalId: vacio(f.cabezalId), remolqueId: vacio(f.remolqueId), pilotoId: vacio(f.pilotoId), viajeId: vacio(f.viajeId), responsable: f.responsable,
      autoridad: vacio(f.autoridad), boleta: vacio(f.boleta), montoMulta: vacio(f.montoMulta), fechaLimitePago: vacio(f.fechaLimitePago), pagadaEn: vacio(f.pagadaEn), pagadaPor: vacio(f.pagadaPor),
      costoDanos: vacio(f.costoDanos), aseguradora: vacio(f.aseguradora), numeroReclamo: vacio(f.numeroReclamo), deducible: vacio(f.deducible), estadoReclamo: f.estadoReclamo, montoRecuperado: vacio(f.montoRecuperado), descuentoPiloto: vacio(f.descuentoPiloto), cuotasDescuento: Number(f.cuotasDescuento) || 1,
      ...(editar ? {} : { casoId: inicial.casoId ?? null, enViaje: f.enViaje, evidencias: paraEnviar(fotos), abrirOrden: f.abrirOrden, ponerEnTaller: f.abrirOrden && f.ponerEnTaller }),
    }
    if (editar && inicial.costoViaje) { delete cuerpo.montoMulta }
    const r = await enviar(editar ? 'put' : 'post', editar ? `/incidentes/${inicial.id}` : '/incidentes', cuerpo)
    setEnviando(false)
    if (r) { onListo(editar ? inicial.id : r.data?.id) }
  }
  return (
    <Modal abierto titulo={editar ? `Editar ${inicial.numero}` : inicial.caso ? `Incidente del caso ${inicial.caso.numero}` : 'Registrar incidente o multa'} onCerrar={onCerrar} ancho="max-w-2xl"
      pie={<><Boton onClick={onCerrar}>Cancelar</Boton><BotonPrimario disabled={enviando || f.descripcion.trim().length < 5 || (f.tipo === 'MULTA' && !(Number(f.montoMulta) > 0))} onClick={ir}>{enviando ? 'Guardando…' : editar ? 'Guardar' : 'Registrar'}</BotonPrimario></>}>
      <div className="space-y-5 text-sm">
        {inicial.caso && <p className="rounded-control bg-blue-50 px-3 py-2 text-blue-900">Se liga al caso {inicial.caso.numero}: sus fotos se ven en el incidente.</p>}
        <fieldset className="grid gap-3 sm:grid-cols-3">
          <Campo etiqueta="Qué pasó" id="tipo"><select value={f.tipo} onChange={set('tipo')} className={ent}>{TIPOS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
          {f.tipo !== 'MULTA' && <Campo etiqueta="Gravedad" id="gravedad"><select value={f.gravedad} onChange={set('gravedad')} className={ent}>{Object.entries(GRAVEDAD).map(([k, [v]]) => <option key={k} value={k}>{v}</option>)}</select></Campo>}
          <Campo etiqueta="Cuándo" id="fecha" requerido><input type="datetime-local" value={f.fecha} max={ahoraLocal()} onChange={set('fecha')} className={ent} /></Campo>
          <Campo etiqueta="Dónde" id="lugar" className="sm:col-span-3"><input value={f.lugar} onChange={set('lugar')} maxLength={200} placeholder="Carretera, km, municipio" className={ent} /></Campo>
          <Campo etiqueta="Descripción" id="descripcion" requerido className="sm:col-span-3"><textarea rows={2} value={f.descripcion} onChange={set('descripcion')} maxLength={2000} className={ent} /></Campo>
        </fieldset>
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-1 font-semibold">Unidad, piloto y viaje</legend>
          <Campo etiqueta="Viaje" id="viajeId"><select value={f.viajeId} onChange={set('viajeId')} className={ent}><option value="">Ninguno</option>{viajes.map((v) => <option key={v.id} value={v.id}>{v.numero} · {v.destino} · {v.cabezal ?? ''} · {v.estado.toLowerCase().replace('_', ' ')}</option>)}</select></Campo>
          <Campo etiqueta="Cabezal" id="cabezalId"><select value={f.cabezalId} onChange={set('cabezalId')} className={ent}><option value="">{f.viajeId ? 'El del viaje' : 'Ninguno'}</option>{cabezales.map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.placa}</option>)}</select></Campo>
          <Campo etiqueta="Piloto" id="pilotoId"><select value={f.pilotoId} onChange={set('pilotoId')} className={ent}><option value="">{f.viajeId ? 'El del viaje' : 'Ninguno'}</option>{pilotos.map((p) => <option key={p.id} value={p.id}>{nombrePiloto(p)}</option>)}</select></Campo>
          <Campo etiqueta="Remolque" id="remolqueId"><select value={f.remolqueId} onChange={set('remolqueId')} className={ent}><option value="">{f.viajeId ? 'El del viaje' : 'Ninguno'}</option>{remolques.map((r) => <option key={r.id} value={r.id}>{r.codigo}</option>)}</select></Campo>
          <Campo etiqueta="Responsable" id="responsable"><select value={f.responsable} onChange={set('responsable')} className={ent}>{Object.entries(RESPONSABLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
        </fieldset>
        <fieldset className="grid gap-3 sm:grid-cols-3">
          <legend className="mb-1 font-semibold">{f.tipo === 'MULTA' ? 'Multa' : 'Multa (si hubo)'}</legend>
          <Campo etiqueta="Autoridad" id="autoridad"><input list="autoridades" value={f.autoridad} onChange={set('autoridad')} maxLength={80} className={ent} /></Campo>
          <datalist id="autoridades">{AUTORIDADES.map((a) => <option key={a} value={a} />)}</datalist>
          <Campo etiqueta="Boleta" id="boleta"><input value={f.boleta} onChange={set('boleta')} maxLength={40} className={ent} /></Campo>
          <Campo etiqueta="Monto (Q)" id="montoMulta" requerido={f.tipo === 'MULTA'}><input inputMode="decimal" value={f.montoMulta} onChange={set('montoMulta')} disabled={editar && Boolean(inicial.costoViaje)} className={`${ent} text-right`} /></Campo>
          {conMulta && <>
            <Campo etiqueta="Pagar a más tardar" id="fechaLimitePago"><input type="date" value={f.fechaLimitePago} onChange={set('fechaLimitePago')} className={ent} /></Campo>
            <Campo etiqueta="Pagada el" id="pagadaEn"><input type="date" max={hoy()} value={f.pagadaEn} onChange={set('pagadaEn')} className={ent} /></Campo>
            <Campo etiqueta="La pagó" id="pagadaPor"><select value={f.pagadaPor} onChange={set('pagadaPor')} className={ent}><option value="">—</option><option value="EMPRESA">La empresa</option><option value="PILOTO">El piloto, de su bolsa</option></select></Campo>
            {!editar && f.viajeId && <Campo etiqueta="En el viaje" id="enViaje" className="sm:col-span-3"><select value={f.enViaje} onChange={set('enViaje')} className={ent}><option value="NO">No la cargue al viaje</option><option value="CARGAR">Cargarla como gasto del viaje</option><option value="YA_REGISTRADA">Ya está como gasto del viaje (ligarla)</option></select></Campo>}
            {editar && inicial.costoViaje && <p className="text-xs text-gray-500 sm:col-span-3">La multa es un gasto del viaje {inicial.viaje?.numero}: su monto se cambia allá.</p>}
          </>}
        </fieldset>
        {f.tipo !== 'MULTA' && <fieldset className="grid gap-3 sm:grid-cols-3">
          <legend className="mb-1 font-semibold">Daños y seguro</legend>
          <Campo etiqueta="Daños fuera del taller (Q)" id="costoDanos"><input inputMode="decimal" value={f.costoDanos} onChange={set('costoDanos')} placeholder="carga, terceros, grúa" className={`${ent} text-right`} /></Campo>
          <Campo etiqueta="Aseguradora" id="aseguradora"><input value={f.aseguradora} onChange={set('aseguradora')} maxLength={80} className={ent} /></Campo>
          <Campo etiqueta="Reclamo" id="estadoReclamo"><select value={f.estadoReclamo} onChange={set('estadoReclamo')} className={ent}>{Object.entries(RECLAMO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
          {f.estadoReclamo !== 'NO_APLICA' && <>
            <Campo etiqueta="Número de reclamo" id="numeroReclamo"><input value={f.numeroReclamo} onChange={set('numeroReclamo')} maxLength={60} className={ent} /></Campo>
            <Campo etiqueta="Deducible (Q)" id="deducible"><input inputMode="decimal" value={f.deducible} onChange={set('deducible')} className={`${ent} text-right`} /></Campo>
          </>}
          <Campo etiqueta="Recuperado (Q)" id="montoRecuperado"><input inputMode="decimal" value={f.montoRecuperado} onChange={set('montoRecuperado')} placeholder="seguro o tercero" className={`${ent} text-right`} /></Campo>
          {!editar && (f.cabezalId || f.remolqueId || f.viajeId) && !inicial.ordenTrabajoId
            ? <div className="space-y-1 sm:col-span-3">
              <label className="flex items-center gap-2"><input type="checkbox" checked={f.abrirOrden} onChange={(e) => setF((x) => ({ ...x, abrirOrden: e.target.checked }))} /> Abrir la orden de taller de la reparación</label>
              {f.abrirOrden && <label className="ml-6 flex items-center gap-2"><input type="checkbox" checked={f.ponerEnTaller} onChange={(e) => setF((x) => ({ ...x, ponerEnTaller: e.target.checked }))} /> La unidad queda en taller (no sale a viajes) hasta cerrarla</label>}
            </div>
            : null}
          <p className="text-xs text-gray-500 sm:col-span-3">La reparación en taller se registra como orden de trabajo: su costo ya entra en «Taller y repuestos».</p>
        </fieldset>}
        {f.responsable === 'PILOTO' && <fieldset className="grid gap-3 sm:grid-cols-3">
          <legend className="mb-1 font-semibold">Descuento al piloto</legend>
          <Campo etiqueta="Monto a descontar (Q)" id="descuentoPiloto"><input inputMode="decimal" value={f.descuentoPiloto} onChange={set('descuentoPiloto')} className={`${ent} text-right`} /></Campo>
          <Campo etiqueta="En cuántas planillas" id="cuotasDescuento"><input type="number" min="1" max="24" value={f.cuotasDescuento} onChange={set('cuotasDescuento')} className={`${ent} text-right`} /></Campo>
          <p className="self-end pb-2 text-xs text-gray-500">La planilla lo descuenta en cuotas, sin pasar del tope por planilla. También se puede marcar como aplicado a mano.</p>
        </fieldset>}
        {!editar && <div><p className="mb-1 font-semibold">Fotos (boleta, daños, lugar)</p><CapturaFotos valor={fotos} onCambio={setFotos} /></div>}
      </div>
    </Modal>
  )
}

function Detalle({ id, onCerrar, onCambio, onEditar }) {
  const { puede } = usePermisos()
  const { datos: i, recargar } = useConsulta(id ? `/incidentes/${id}` : null)
  const [comentario, setComentario] = useState('')
  const [fotos, setFotos] = useState([])
  const [pago, setPago] = useState(null)
  const [enviando, setEnviando] = useState(false)
  if (!id) { return null }
  const edita = puede('incidentes.editar') && i && i.estado !== 'ANULADO'
  const hecho = (ok) => { if (ok) { setComentario(''); setFotos([]); setPago(null); recargar(); onCambio() } setEnviando(false) }
  const estado = async (nuevo) => { setEnviando(true); hecho(await enviar('put', `/incidentes/${i.id}/estado`, { estado: nuevo, comentario })) }
  const nota = async () => { setEnviando(true); hecho(await enviar('post', `/incidentes/${i.id}/notas`, { texto: comentario || 'Fotos agregadas', evidencias: paraEnviar(fotos) })) }
  const pagar = async () => { setEnviando(true); hecho(await enviar('put', `/incidentes/${i.id}`, { pagadaEn: pago.fecha, pagadaPor: pago.por })) }
  const descontar = async () => { setEnviando(true); hecho(await enviar('put', `/incidentes/${i.id}/descuento-aplicado`)) }
  const [et, color] = i ? ESTADO[i.estado] : []
  const multaPendiente = i && Number(i.multa.monto) > 0 && !i.multa.pagadaEn
  return (
    <Hoja abierta titulo={i ? `${i.numero} · ${i.tipoNombre}` : 'Incidente'} onCerrar={() => { setPago(null); onCerrar() }}
      pie={edita && (
        <div className="flex w-full flex-wrap justify-end gap-2">
          <Boton onClick={() => onEditar(i)}>Editar</Boton>
          {i.estado === 'ABIERTO' && <Boton disabled={enviando || comentario.trim().length < 5} onClick={() => estado('EN_TRAMITE')}>En trámite</Boton>}
          {['ABIERTO', 'EN_TRAMITE'].includes(i.estado) && <Boton peligro disabled={enviando || comentario.trim().length < 5} onClick={() => estado('ANULADO')}>Anular</Boton>}
          {['ABIERTO', 'EN_TRAMITE'].includes(i.estado) && <BotonPrimario disabled={enviando || comentario.trim().length < 5} onClick={() => estado('CERRADO')} title="Escriba la resolución">Cerrar incidente</BotonPrimario>}
          {i.estado === 'CERRADO' && <Boton disabled={enviando || comentario.trim().length < 5} onClick={() => estado('ABIERTO')}>Reabrir</Boton>}
        </div>
      )}>
      {!i ? <p className="text-sm text-gray-500">Cargando…</p> : (
        <div className="space-y-4 text-sm">
          <section className="rounded-tarjeta bg-white p-4">
            <div className="flex flex-wrap gap-2"><Etiqueta color={color}>{et}</Etiqueta>{i.tipo !== 'MULTA' && <Etiqueta color={GRAVEDAD[i.gravedad][1]}>{GRAVEDAD[i.gravedad][0]}</Etiqueta>}{MULTA[i.multa.estado] && <Etiqueta color={MULTA[i.multa.estado][1]}>{MULTA[i.multa.estado][0]}</Etiqueta>}</div>
            <p className="mt-2 font-medium">{i.descripcion}</p>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1">
              <dt className="text-gray-500">Cuándo</dt><dd>{fechaHora(i.fecha)}</dd>
              {i.lugar && <><dt className="text-gray-500">Dónde</dt><dd>{i.lugar}</dd></>}
              <dt className="text-gray-500">Unidad</dt><dd>{[i.cabezal && `${i.cabezal.codigo} · ${i.cabezal.placa}`, i.remolque?.codigo].filter(Boolean).join(' + ') || '—'}</dd>
              <dt className="text-gray-500">Piloto</dt><dd>{i.piloto?.nombre ?? '—'}</dd>
              {i.viaje && <><dt className="text-gray-500">Viaje</dt><dd>{i.viaje.numero} · {i.viaje.origen} → {i.viaje.destino}</dd></>}
              <dt className="text-gray-500">Responsable</dt><dd>{RESPONSABLE[i.responsable]}</dd>
              {i.caso && <><dt className="text-gray-500">Caso</dt><dd>{i.caso.numero}</dd></>}
              {i.ordenTrabajo && <><dt className="text-gray-500">Taller</dt><dd>{i.ordenTrabajo.numero} · {Q(i.ordenTrabajo.total)}</dd></>}
            </dl>
            {i.resolucion && <p className="mt-2 rounded-control bg-green-50 px-3 py-2 text-green-900">{i.resolucion}</p>}
            {i.motivoAnulacion && <p className="mt-2 rounded-control bg-gray-100 px-3 py-2">Anulado: {i.motivoAnulacion}</p>}
          </section>

          {Number(i.multa.monto) > 0 && <section className="rounded-tarjeta bg-white p-4">
            <h3 className="mb-2 font-semibold">Multa</h3>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
              <dt className="text-gray-500">Autoridad</dt><dd>{i.multa.autoridad ?? '—'}{i.multa.boleta ? ` · boleta ${i.multa.boleta}` : ''}</dd>
              <dt className="text-gray-500">Monto</dt><dd className="cifra">{Q(i.multa.monto)}</dd>
              <dt className="text-gray-500">Pagar a más tardar</dt><dd className={i.multa.estado === 'VENCIDA' ? 'font-semibold text-red-700' : ''}>{fecha(i.multa.fechaLimitePago)}</dd>
              {i.multa.pagadaEn && <><dt className="text-gray-500">Pagada</dt><dd>{fecha(i.multa.pagadaEn)} · {i.multa.pagadaPor === 'PILOTO' ? 'por el piloto' : 'por la empresa'}</dd></>}
              {i.costoViaje && <><dt className="text-gray-500">En el viaje</dt><dd>gasto del viaje {i.viaje?.numero}</dd></>}
            </dl>
            {edita && multaPendiente && (pago
              ? <div className="mt-3 flex flex-wrap items-end gap-2">
                <Campo etiqueta="Pagada el" id="pagoFecha"><input type="date" max={hoy()} value={pago.fecha} onChange={(e) => setPago((p) => ({ ...p, fecha: e.target.value }))} className={ent} /></Campo>
                <Campo etiqueta="La pagó" id="pagoPor"><select value={pago.por} onChange={(e) => setPago((p) => ({ ...p, por: e.target.value }))} className={ent}><option value="EMPRESA">La empresa</option><option value="PILOTO">El piloto, de su bolsa</option></select></Campo>
                <Boton onClick={() => setPago(null)}>Cancelar</Boton><BotonPrimario disabled={enviando} onClick={pagar}>Guardar pago</BotonPrimario>
              </div>
              : <div className="mt-3"><BotonPrimario onClick={() => setPago({ fecha: hoy(), por: 'EMPRESA' })}>Registrar pago</BotonPrimario></div>)}
          </section>}

          <section className="rounded-tarjeta bg-white p-4">
            <h3 className="mb-2 font-semibold">Costo para la empresa</h3>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
              {Number(i.costos.multaEmpresa) > 0 && <><dt className="text-gray-500">Multa</dt><dd className="cifra text-right">{Q(i.costos.multaEmpresa)}</dd></>}
              {Number(i.costoDanos) > 0 && <><dt className="text-gray-500">Daños fuera del taller</dt><dd className="cifra text-right">{Q(i.costoDanos)}</dd></>}
              {Number(i.costos.costoTaller) > 0 && <><dt className="text-gray-500">Reparación en taller</dt><dd className="cifra text-right">{Q(i.costos.costoTaller)}</dd></>}
              {Number(i.seguro.recuperado) > 0 && <><dt className="text-gray-500">Recuperado ({i.seguro.aseguradora ?? 'tercero'})</dt><dd className="cifra text-right text-green-700">− {Q(i.seguro.recuperado)}</dd></>}
              {Number(i.descuentoPiloto) > 0 && <><dt className="text-gray-500">Descuento al piloto{i.descuentoAplicadoEn ? ` (aplicado ${fecha(i.descuentoAplicadoEn)})` : Number(i.descontado) > 0 ? ` (${Q(i.descontado)} descontado en planilla)` : ` (pendiente${i.cuotasDescuento > 1 ? `, ${i.cuotasDescuento} cuotas` : ''})`}</dt><dd className="cifra text-right text-green-700">− {Q(i.descuentoPiloto)}</dd></>}
              <dt className="font-medium">Costo neto</dt><dd className="cifra text-right font-semibold">{Q(i.costos.costoNeto)}</dd>
            </dl>
            {i.seguro.estado !== 'NO_APLICA' && <p className="mt-2 text-gray-600">Reclamo {i.seguro.numeroReclamo ?? ''} con {i.seguro.aseguradora}: {RECLAMO[i.seguro.estado].toLowerCase()}{hay(i.seguro.deducible) ? ` · deducible ${Q(i.seguro.deducible)}` : ''}</p>}
            {edita && Number(i.descuentoPiloto) > 0 && !i.descuentoAplicadoEn && <div className="mt-3"><Boton disabled={enviando} onClick={descontar}>Marcar descuento como aplicado</Boton></div>}
          </section>

          <section className="rounded-tarjeta bg-white p-4">
            <h3 className="mb-2 font-semibold">Fotos</h3>
            {i.evidencias.length ? <Galeria evidencias={i.evidencias} /> : <p className="text-gray-500">Sin fotos.</p>}
          </section>

          <section className="rounded-tarjeta bg-white p-4">
            <h3 className="mb-2 font-semibold">Seguimiento</h3>
            <ol className="space-y-2">{i.notas.map((n) => <li key={n.id} className="border-l-2 border-gray-200 pl-3"><p className="text-xs text-gray-500">{fechaHora(n.fecha)} · {n.usuario}{n.cambio ? ` · ${n.cambio.replaceAll('_', ' ').toLowerCase()}` : ''}</p><p>{n.texto}</p></li>)}</ol>
            {puede('incidentes.ver') && i.estado !== 'ANULADO' && <div className="mt-3 space-y-2">
              <textarea rows={2} value={comentario} onChange={(e) => setComentario(e.target.value)} maxLength={2000} placeholder="Avance del trámite, resolución o motivo" aria-label="Comentario" className={ent} />
              <CapturaFotos valor={fotos} onCambio={setFotos} />
              <div className="flex justify-end"><Boton disabled={enviando || (comentario.trim().length < 3 && !fotos.length)} onClick={nota}>Agregar al seguimiento</Boton></div>
            </div>}
          </section>
        </div>
      )}
    </Hoja>
  )
}

function Indicadores() {
  const [dias, setDias] = useState(180)
  const { datos: d } = useConsulta('/incidentes/indicadores', { dias })
  return (
    <div className="space-y-4">
      <label className="block text-sm">Período<select value={dias} onChange={(e) => setDias(Number(e.target.value))} className="mt-1 block rounded-control border px-2 py-1.5"><option value={30}>Últimos 30 días</option><option value={90}>Últimos 90 días</option><option value={180}>Últimos 6 meses</option><option value={365}>Último año</option></select></label>
      {d && <>
        <section className="grid gap-3 sm:grid-cols-3">
          <Cifra titulo="Incidentes" valor={d.total.incidentes} />
          <Cifra titulo="Multas" valor={d.total.multas} detalle={Q(d.total.montoMultas)} />
          <Cifra titulo="Costo neto para la empresa" valor={Q(d.total.costoNeto)} tono={Number(d.total.costoNeto) > 0 ? 'malo' : null} />
        </section>
        <div className="grid gap-4 lg:grid-cols-2">
          <Tabla titulo="Por piloto" filas={d.porPiloto} />
          <Tabla titulo="Por cabezal" filas={d.porCabezal} />
          <Tabla titulo="Por tipo" filas={d.porTipo} />
          <Tabla titulo="Multas por autoridad" filas={d.porAutoridad} multas={false} />
        </div>
      </>}
    </div>
  )
}

function Tabla({ titulo, filas, multas = true }) {
  return (
    <section className="rounded-superficie border bg-white">
      <h3 className="border-b px-4 py-3 font-semibold">{titulo}</h3>
      <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm">
        <thead className="text-left text-xs text-gray-500"><tr><th className="px-4 py-2" /><th className="py-2 text-right">Incidentes</th>{multas && <th className="py-2 text-right">Multas</th>}<th className="py-2 text-right">Accidentes</th><th className="px-4 py-2 text-right">Costo neto</th></tr></thead>
        <tbody className="divide-y">{filas.map((x) => <tr key={x.clave}><td className="px-4 py-2 font-medium">{x.nombre}</td><td className="cifra py-2 text-right">{x.incidentes}</td>{multas && <td className="cifra py-2 text-right">{x.multas}{x.multas ? <span className="block text-xs text-gray-500">{Q(x.montoMultas)}</span> : null}</td>}<td className="cifra py-2 text-right">{x.accidentes}</td><td className="cifra px-4 py-2 text-right">{Q(x.costoNeto)}</td></tr>)}
          {!filas.length && <tr><td colSpan={5} className="px-4 py-6 text-center text-gray-500">Sin datos en el período.</td></tr>}</tbody>
      </table></div>
    </section>
  )
}
