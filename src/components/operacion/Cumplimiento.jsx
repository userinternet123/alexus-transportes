// ─────────────────────────────────────────────────────────────────────────────
// CUMPLIMIENTO: documentos de cada cabezal y remolque (seguro, tarjeta de circulación…) y, por piloto, licencia,
// horas de servicio en 24 h y 7 días, descanso desde su último viaje y si puede salir ya.
// ─────────────────────────────────────────────────────────────────────────────
import { useSearchParams } from 'react-router-dom'
import { usePermisos } from '../../hooks/usePermisos'
import { Cifra, Etiqueta, Pestanas } from './comun'
import { fecha, hay, num, useConsulta } from './util'

const DOC = { VIGENTE: ['Vigente', 'verde'], POR_VENCER: ['Por vencer', 'ambar'], VENCIDO: ['Vencido', 'rojo'], FALTA: ['Falta', 'rojo'] }
const SERVICIO = { DISPONIBLE: ['Puede salir', 'verde'], EN_RUTA: ['En ruta', 'azul'], DESCANSANDO: ['Descansando', 'ambar'], EXCEDIDO: ['Pasado de horas', 'rojo'] }
const NOMBRE_DOC = { SEGURO: 'seguro', TARJETA_CIRCULACION: 'tarjeta de circulación', CALCOMANIA: 'calcomanía', PERMISO_PESO: 'permiso de peso', REVISION: 'revisión técnica' }
const nombres = (l) => l.map((t) => NOMBRE_DOC[t] ?? t.toLowerCase()).join(', ') || '—'
const TODAS = [['documentos', 'Documentos de las unidades', 'flota.ver'], ['pilotos', 'Pilotos: licencia y horas', 'pilotos.ver']]

export default function Cumplimiento() {
  const { puede } = usePermisos()
  const vistas = TODAS.filter(([, , p]) => puede(p)).map(([k, t]) => [k, t])
  const [params, setParams] = useSearchParams()
  const tab = vistas.some(([k]) => k === params.get('tab')) ? params.get('tab') : vistas[0]?.[0]
  if (!tab) {return <p className="p-6 text-sm text-gray-500">No tiene acceso a cumplimiento.</p>}
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <Pestanas opciones={vistas} valor={tab} onCambio={(v) => setParams((p) => { p.set('tab', v); return p }, { replace: true })} />
      {tab === 'documentos' ? <Documentos /> : <Pilotos />}
    </div>
  )
}

function Documentos() {
  const { datos: d, cargando } = useConsulta('/cumplimiento/documentos')
  if (!d) {return <p className="text-sm text-gray-500">{cargando ? 'Cargando…' : 'Sin datos'}</p>}
  const r = d.resumen
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Cifra titulo="Documentos al día" valor={`${r.cumplimiento} %`} detalle={`${r.alDia} de ${r.unidades} unidades sin pendientes`} tono={r.cumplimiento === 100 ? 'bueno' : r.cumplimiento < 80 ? 'malo' : null} />
        <Cifra titulo="Vencidos" valor={r.vencidos} detalle="La unidad no puede salir" tono={r.vencidos ? 'malo' : 'bueno'} />
        <Cifra titulo="Por vencer" valor={r.porVencer} detalle={`En los próximos ${d.avisarDias} días`} />
        <Cifra titulo="Sin registrar" valor={r.faltan} detalle="Obligatorios que faltan" tono={r.faltan ? 'malo' : 'bueno'} />
      </div>
      <p className="text-xs text-gray-500">Obligatorios: cabezales {nombres(d.requeridos.cabezal)}; remolques {nombres(d.requeridos.remolque)}. Se cambian en Parámetros del sistema. Los documentos se registran en Flota › Documentos y seguros.</p>
      <section className="rounded-superficie border bg-white p-4">
        <ul className="divide-y">
          {d.unidades.map((u) => (
            <li key={`${u.clase}-${u.id}`} className="py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{u.codigo}</span><span className="text-xs text-gray-500">{u.clase === 'CABEZAL' ? 'Cabezal' : 'Remolque'} · {u.placa}</span>
                <span className="ml-auto"><Etiqueta color={DOC[u.estado][1]}>{u.estado === 'VIGENTE' ? 'Todo al día' : DOC[u.estado][0]}</Etiqueta></span>
                <span className="cifra w-12 text-right text-sm text-gray-600">{u.cumplimiento} %</span>
              </div>
              <ul className="mt-2 flex flex-wrap gap-2">
                {u.documentos.filter((x) => x.requerido || x.estado !== 'FALTA').map((x) => (
                  <li key={x.tipo} className={`rounded-control border px-2.5 py-1.5 text-sm ${x.estado === 'VENCIDO' || x.estado === 'FALTA' ? 'border-red-200 bg-red-50' : x.estado === 'POR_VENCER' ? 'border-amber-200 bg-amber-50' : ''}`}>
                    <span className="font-medium">{x.nombre}</span>{!x.requerido && <span className="text-xs text-gray-400"> (opcional)</span>}
                    <span className="block text-xs text-gray-600">{x.estado === 'FALTA' ? 'No registrado' : `${x.estado === 'VENCIDO' ? 'Venció' : 'Vence'} ${fecha(x.vence)}${x.estado === 'VENCIDO' ? ` (hace ${-x.dias} días)` : x.estado === 'POR_VENCER' ? ` (en ${x.dias} días)` : ''}`}{x.numero ? ` · ${x.numero}` : ''}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

function Pilotos() {
  const { datos: d, cargando } = useConsulta('/cumplimiento/pilotos')
  if (!d) {return <p className="text-sm text-gray-500">{cargando ? 'Cargando…' : 'Sin datos'}</p>}
  const r = d.resumen
  const l = d.limites
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Cifra titulo="Pueden salir ya" valor={`${r.disponibles} de ${r.pilotos}`} detalle={`${r.enRuta} en ruta`} />
        <Cifra titulo="Descansando" valor={r.descansando} detalle={`Mínimo ${l.descansoMinHoras} h entre viajes`} />
        <Cifra titulo="Pasados de horas" valor={r.excedidos} detalle={`Máximo ${l.maxHorasDia} h seguidas · ${l.maxHorasSemana} h en 7 días`} tono={r.excedidos ? 'malo' : 'bueno'} />
        <Cifra titulo="Licencias" valor={r.licenciasVencidas ? `${r.licenciasVencidas} vencida(s)` : r.licenciasPorVencer ? `${r.licenciasPorVencer} por vencer` : 'Al día'} tono={r.licenciasVencidas ? 'malo' : r.licenciasPorVencer ? null : 'bueno'} />
      </div>
      <p className="text-xs text-gray-500">Horas de servicio = desde la salida real de cada viaje hasta su llegada (incluye esperas y paradas). {l.exigir ? 'Un viaje no inicia si el piloto no descansó lo mínimo o pasó sus horas de la semana; un supervisor puede autorizarlo y queda en la bitácora.' : 'El bloqueo al salir está apagado: solo se avisa.'}</p>
      <ul className="grid gap-3 md:grid-cols-2">
        {d.pilotos.map((p) => {
          const [t, c] = SERVICIO[p.servicio]
          const lic = DOC[p.licencia.estado]
          return (
            <li key={p.id} className="rounded-superficie border bg-white p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{p.nombre}</span>
                <span className="ml-auto flex gap-1"><Etiqueta color={c}>{t}</Etiqueta>{p.licencia.estado !== 'VIGENTE' && <Etiqueta color={lic[1]}>Licencia {lic[0].toLowerCase()}</Etiqueta>}</span>
              </div>
              {p.motivo && <p className="mt-1 text-sm text-amber-900">{p.motivo}{hay(p.disponibleEnHoras) ? `: podrá salir en ${num(p.disponibleEnHoras, 1)} h` : ''}</p>}
              {p.viajeEnCurso && <p className="mt-1 text-sm text-blue-800">En el viaje {p.viajeEnCurso} desde hace {num(p.enRutaHoras, 1)} h</p>}
              <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
                <Barra n="Últimas 24 h" v={p.horas24} max={l.maxHorasDia} />
                <Barra n="Últimos 7 días" v={p.horas7d} max={l.maxHorasSemana} />
                <div><dt className="text-xs text-gray-500">Descanso</dt><dd className="cifra font-medium">{hay(p.descansoHoras) ? `${num(p.descansoHoras, 1)} h` : p.viajeEnCurso ? '—' : 'Sin viajes recientes'}</dd></div>
              </dl>
              <p className="mt-2 text-xs text-gray-500">Licencia {p.licencia.tipo} · {p.licencia.numero} · vence {fecha(p.licencia.vence)}{p.licencia.estado === 'POR_VENCER' ? ` (en ${p.licencia.dias} días)` : ''} · {p.viajes7d} viaje(s) en 7 días</p>
            </li>
          )
        })}
      </ul>
    </>
  )
}

function Barra({ n, v, max }) {
  const pct = Math.min(100, (Number(v) / max) * 100)
  return (
    <div>
      <dt className="text-xs text-gray-500">{n}</dt>
      <dd className="cifra font-medium">{num(v, 1)} h <span className="text-xs font-normal text-gray-500">de {max}</span></dd>
      <div className="mt-1 h-1.5 rounded-full bg-gray-100" aria-hidden><div className={`h-1.5 rounded-full ${pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-green-500'}`} style={{ width: `${pct}%` }} /></div>
    </div>
  )
}
