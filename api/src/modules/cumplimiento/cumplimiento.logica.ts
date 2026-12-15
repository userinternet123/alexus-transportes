/**
 * CUMPLIMIENTO (lógica pura): documentos de las unidades y licencias de los pilotos al día, y horas de servicio del
 * piloto (tiempo en viaje) con su descanso entre viajes.
 *
 * Horas de servicio = tiempo entre la salida real del viaje (iniciadoEn) y su llegada (o ahora, si sigue en ruta).
 * Incluye esperas y paradas: es «tiempo en servicio», la medida que usan las normas de fatiga, no solo el volante.
 */
const HORA = 3_600_000;
const DIA = 86_400_000;

export type EstadoDoc = 'VIGENTE' | 'POR_VENCER' | 'VENCIDO' | 'FALTA';

/** Situación de un documento a la fecha `hoy` (días enteros hasta que vence; negativo = ya venció). */
export function estadoDocumento(vence: Date | null, hoy: Date, avisarDias: number): { estado: EstadoDoc; dias: number | null } {
  if (!vence) return { estado: 'FALTA', dias: null };
  const a = Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate());
  const dias = Math.round((Date.UTC(vence.getUTCFullYear(), vence.getUTCMonth(), vence.getUTCDate()) - a) / DIA);
  return { estado: dias < 0 ? 'VENCIDO' : dias <= avisarDias ? 'POR_VENCER' : 'VIGENTE', dias };
}

/** Por cada tipo requerido, el documento vigente de vencimiento más lejano; los demás tipos que tenga, también. */
export function documentosUnidad(docs: { id: number; tipo: string; numero: string | null; vence: Date }[], requeridos: string[], hoy: Date, avisarDias: number) {
  const tipos = [...new Set([...requeridos, ...docs.map((d) => d.tipo)])];
  const filas = tipos.map((tipo) => {
    const doc = docs.filter((d) => d.tipo === tipo).sort((a, b) => b.vence.getTime() - a.vence.getTime())[0] ?? null;
    return { tipo, requerido: requeridos.includes(tipo), documentoId: doc?.id ?? null, numero: doc?.numero ?? null, vence: doc?.vence ?? null, ...estadoDocumento(doc?.vence ?? null, hoy, avisarDias) };
  });
  const req = filas.filter((f) => f.requerido);
  const alDia = req.filter((f) => f.estado === 'VIGENTE' || f.estado === 'POR_VENCER').length;
  const peor = (['FALTA', 'VENCIDO', 'POR_VENCER'] as EstadoDoc[]).find((e) => filas.some((f) => (f.requerido || e !== 'FALTA') && f.estado === e)) ?? 'VIGENTE';
  return { documentos: filas, cumplimiento: req.length ? Math.round((alDia / req.length) * 100) : 100, estado: peor };
}

export interface TramoServicio { inicio: Date; fin: Date | null }

/**
 * Horas de servicio del piloto: en las últimas 24 h y 7 días, horas del viaje en curso, jornada y descanso.
 * Jornada = viajes seguidos sin un descanso de al menos `descansoMinHoras` entre ellos; se mide de la salida del
 * primero a la llegada del último (o ahora). Si ya descansó lo mínimo desde la última llegada, la jornada vuelve a 0.
 */
export function horasServicio(tramos: TramoServicio[], ahora: Date, descansoMinHoras: number) {
  const horasEn = (desde: Date) => tramos.reduce((acc, t) => {
    const ini = Math.max(t.inicio.getTime(), desde.getTime());
    const fin = Math.min((t.fin ?? ahora).getTime(), ahora.getTime());
    return acc + Math.max(0, fin - ini);
  }, 0) / HORA;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const enCurso = tramos.find((t) => !t.fin && t.inicio <= ahora) ?? null;
  let jIni: number | null = null;
  let jFin: number | null = null;
  for (const t of [...tramos].filter((x) => x.inicio <= ahora).sort((a, b) => a.inicio.getTime() - b.inicio.getTime())) {
    const fin = Math.min((t.fin ?? ahora).getTime(), ahora.getTime());
    if (jFin == null || t.inicio.getTime() - jFin >= descansoMinHoras * HORA) jIni = t.inicio.getTime();
    jFin = Math.max(jFin ?? 0, fin);
  }
  const descanso = !enCurso && jFin != null ? (ahora.getTime() - jFin) / HORA : null;
  const jornadaAbierta = jIni != null && (enCurso || (descanso != null && descanso < descansoMinHoras));
  return {
    horas24: r1(horasEn(new Date(ahora.getTime() - DIA))),
    horas7d: r1(horasEn(new Date(ahora.getTime() - 7 * DIA))),
    enRutaHoras: enCurso ? r1((ahora.getTime() - enCurso.inicio.getTime()) / HORA) : null,
    jornadaHoras: jornadaAbierta ? r1((jFin! - jIni!) / HORA) : 0,
    descansoHoras: descanso != null ? r1(descanso) : null,
  };
}

export interface LimitesServicio { maxHorasDia: number; maxHorasSemana: number; descansoMinHoras: number }
export type EstadoServicio = 'DISPONIBLE' | 'EN_RUTA' | 'EXCEDIDO' | 'DESCANSANDO';

/**
 * Si el piloto puede salir ya; si no, por qué: jornada completa sin el descanso mínimo, o semana pasada de horas.
 * Puede hacer varios viajes cortos en la misma jornada mientras no pase `maxHorasDia` (horasRestantes).
 */
export function estadoServicio(h: ReturnType<typeof horasServicio>, l: LimitesServicio): { estado: EstadoServicio; motivo: string | null; disponibleEnHoras: number | null; horasRestantes: number | null } {
  const r1 = (n: number) => Math.round(n * 10) / 10;
  if (h.enRutaHoras != null) {
    if (h.jornadaHoras > l.maxHorasDia) return { estado: 'EXCEDIDO', motivo: `lleva ${h.jornadaHoras} h de jornada sin descanso (máximo ${l.maxHorasDia} h)`, disponibleEnHoras: null, horasRestantes: 0 };
    return { estado: 'EN_RUTA', motivo: null, disponibleEnHoras: null, horasRestantes: r1(l.maxHorasDia - h.jornadaHoras) };
  }
  if (h.horas7d > l.maxHorasSemana) return { estado: 'EXCEDIDO', motivo: `${h.horas7d} h de servicio en 7 días (máximo ${l.maxHorasSemana} h)`, disponibleEnHoras: null, horasRestantes: 0 };
  if (h.jornadaHoras >= l.maxHorasDia && h.descansoHoras != null) {
    return { estado: 'DESCANSANDO', motivo: `terminó una jornada de ${h.jornadaHoras} h hace ${h.descansoHoras} h (debe descansar ${l.descansoMinHoras} h)`, disponibleEnHoras: r1(l.descansoMinHoras - h.descansoHoras), horasRestantes: 0 };
  }
  return { estado: 'DISPONIBLE', motivo: null, disponibleEnHoras: null, horasRestantes: r1(l.maxHorasDia - h.jornadaHoras) };
}
