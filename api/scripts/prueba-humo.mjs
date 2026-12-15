#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// PRUEBA DE HUMO de ALEXUS Transportes: recorre el flujo de un viaje contra el API en marcha.
//   salud → login → cotizar → programar → iniciar sin inspección (debe fallar) → inspección con falla
//   crítica (rechazada + caso + orden) → nueva inspección aprobada → iniciar → anticipo → peaje
//   → reporte en vivo con fotos e incidente sin señal (caso, sin duplicar) → en ruta ahora → carga de combustible
//   → finalizar → liquidar (con cargas laborales) → cotización guardada → ranking de rentabilidad
//
// Uso (con el API corriendo: npm run dev, y datos de prueba: npm run db:demo):
//   node scripts/prueba-humo.mjs --password "CambiarAhora2026" --nueva "MiClaveNueva2026"   (primera vez)
//   node scripts/prueba-humo.mjs --password "MiClaveNueva2026"
// Opciones: --usuario admin  --api http://localhost:4000/api/v1
// ⚠ Crea un viaje, inspecciones, casos, una orden de taller y una carga REALES en la base de desarrollo.
// ─────────────────────────────────────────────────────────────────────────────
import { parseArgs } from 'node:util';

const { values: o } = parseArgs({
  options: {
    api: { type: 'string', default: 'http://localhost:4000/api/v1' },
    usuario: { type: 'string', default: 'admin' },
    password: { type: 'string' },
    nueva: { type: 'string' },
  },
});
if (!o.password) {
  console.error('Falta --password.  Ej: node scripts/prueba-humo.mjs --password "CambiarAhora2026" --nueva "MiClaveNueva2026"');
  process.exit(1);
}

const verde = (s) => `\x1b[32m${s}\x1b[0m`;
const rojo = (s) => `\x1b[31m${s}\x1b[0m`;
const gris = (s) => `\x1b[90m${s}\x1b[0m`;
const Q = (n) => `Q${Number(n ?? 0).toFixed(2)}`;
let token = null;
let sucursalId = null;
let fallos = 0;

async function http(metodo, ruta, cuerpo) {
  const r = await fetch(`${o.api}${ruta}`, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(sucursalId ? { 'x-sucursal-id': String(sucursalId) } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const json = await r.json().catch(() => ({}));
  return { status: r.status, json };
}

async function paso(nombre, fn) {
  try {
    const detalle = await fn();
    console.log(`${verde('✔')} ${nombre}${detalle ? gris(` — ${detalle}`) : ''}`);
  } catch (e) {
    fallos += 1;
    console.log(`${rojo('✘')} ${nombre}: ${e.message}`);
  }
}

const ok = (r, msg) => {
  if (r.status >= 300) throw new Error(`${r.status} ${r.json.codigo ?? ''} ${r.json.message ?? r.json.mensaje ?? JSON.stringify(r.json)}`);
  return r.json;
};
const espera = (r, codigo) => {
  if (r.status < 300) throw new Error(`se esperaba el error ${codigo} y respondió ${r.status}`);
  if (r.json.codigo !== codigo) throw new Error(`se esperaba ${codigo} y llegó ${r.json.codigo}: ${r.json.message}`);
  return r.json.message;
};

const contexto = {};

await paso('API en línea', async () => { ok(await http('GET', '/health')); });

await paso('Iniciar sesión', async () => {
  let r = ok(await http('POST', '/auth/login', { username: o.usuario, password: o.password }));
  token = r.accessToken;
  if (r.usuario.cp) {
    if (!o.nueva) throw new Error('El usuario debe cambiar su contraseña: agregue --nueva');
    ok(await http('POST', '/auth/cambiar-password', { actual: o.password, nueva: o.nueva }));
    r = ok(await http('POST', '/auth/login', { username: o.usuario, password: o.nueva }));
    token = r.accessToken;
  }
  sucursalId = r.usuario.sucursales[0];
  return `sede ${sucursalId}`;
});

await paso('Datos de prueba disponibles', async () => {
  const lista = async (ruta) => ok(await http('GET', `${ruta}?limit=0`)).data;
  const [cabezales, pilotos, clientes, rutas, remolques] = await Promise.all([lista('/flota/cabezales'), lista('/pilotos'), lista('/terceros/clientes'), lista('/catalogos/rutas'), lista('/flota/remolques')]);
  const enRuta = ok(await http('GET', '/viajes?estado=EN_RUTA')).data.viajes;
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guatemala' }).format(new Date());
  const ayer = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const inspeccionados = new Set(ok(await http('GET', `/inspecciones?desde=${ayer}`)).data.inspecciones.map((i) => i.cabezal));
  const libre = (c) => c.estado === 'ACTIVO' && !enRuta.some((v) => v.cabezal === c.codigo);
  // De preferencia uno sin inspección en las últimas 24 h, para probar que no puede salir sin ella
  // Primero los libres sin inspección de hoy; si a uno se le vencieron los documentos, se prueba el siguiente
  contexto.candidatos = [...cabezales.filter((c) => libre(c) && !inspeccionados.has(c.codigo)), ...cabezales.filter((c) => libre(c) && inspeccionados.has(c.codigo))];
  contexto.inspeccionados = inspeccionados;
  contexto.cabezal = contexto.candidatos[0];
  contexto.sinInspeccion = !inspeccionados.has(contexto.cabezal?.codigo);
  void hoy;
  // De preferencia un piloto que ya descansó; si ninguno, uno que no (se prueba el bloqueo y la autorización)
  const servicio = new Map(ok(await http('GET', '/cumplimiento/pilotos')).data.pilotos.map((p) => [p.id, p]));
  const posibles = pilotos.filter((p) => !enRuta.some((v) => v.pilotoId === p.id) && new Date(p.licenciaVence) > new Date());
  contexto.piloto = posibles.find((p) => servicio.get(p.id)?.puedeSalir) ?? posibles[0];
  contexto.descansando = !!contexto.piloto && !servicio.get(contexto.piloto.id)?.puedeSalir;
  contexto.cliente = clientes[0];
  contexto.ruta = rutas[0];
  contexto.remolque = remolques.find((r) => r.estado === 'ACTIVO' && !enRuta.some((v) => v.remolque === r.codigo));
  if (!contexto.cabezal || !contexto.piloto || !contexto.cliente || !contexto.ruta) throw new Error('Faltan cabezal libre, piloto, cliente o ruta: corra npm run db:demo');
  return `${contexto.cabezal.codigo}, piloto #${contexto.piloto.id}, ${contexto.ruta.nombre}`;
});

await paso('Cotizar el viaje (ida y regreso vacío)', async () => {
  const r = ok(await http('POST', '/viajes/cotizar', { rutaId: contexto.ruta.id, clienteId: contexto.cliente.id, cabezalId: contexto.cabezal.id, regreso: 'VACIO' })).data;
  contexto.precio = r.precioRedondeado;
  return `${r.kmTotal} km, costo ${Q(r.costoTotal)}, sugerido ${Q(r.precioRedondeado)}${r.avisos?.length ? ` · ${r.avisos.length} aviso(s)` : ''}`;
});

await paso('Programar el viaje', async () => {
  const salida = new Date(Date.now() + 3_600_000).toISOString();
  const saltados = [];
  for (const c of contexto.candidatos) {
    const intento = await http('POST', '/viajes', { clienteId: contexto.cliente.id, rutaId: contexto.ruta.id, cabezalId: c.id, remolqueId: contexto.remolque?.id ?? null, pilotoId: contexto.piloto.id, fechaSalida: salida, carga: 'Prueba de humo', montoCobrado: contexto.precio });
    if (intento.status === 422 && intento.json.codigo === 'DOCUMENTO_VENCIDO') { saltados.push(`${c.codigo}: ${intento.json.message}`); continue; }
    const r = ok(intento);
    contexto.cabezal = c;
    contexto.sinInspeccion = !contexto.inspeccionados.has(c.codigo);
    contexto.viaje = r.data;
    return `${r.data.numero} con ${c.codigo}${saltados.length ? ` (se saltó ${saltados.join('; ')})` : ''}${r.data.avisos.length ? ` · ${r.data.avisos.join('; ')}` : ''}`;
  }
  throw new Error(`Ningún cabezal libre tiene los documentos vigentes: ${saltados.join('; ')}`);
});

const puntos = async (remolque) => ok(await http('GET', `/inspecciones/puntos?remolque=${remolque ? 'true' : 'false'}`)).data;

await paso('No inicia sin inspección', async () => (contexto.sinInspeccion ? espera(await http('POST', `/viajes/${contexto.viaje.id}/iniciar`, { sinDescanso: contexto.descansando }), 'INSPECCION_REQUERIDA') : 'omitido: todos los cabezales libres tienen inspección de hoy'));

await paso('Inspección con frenos en falla: rechazada, abre caso urgente y orden', async () => {
  const lista = await puntos(!!contexto.remolque);
  const r = ok(await http('POST', '/inspecciones', {
    cabezalId: contexto.cabezal.id, remolqueId: contexto.remolque?.id ?? null, pilotoId: contexto.piloto.id, odometro: Number(contexto.cabezal.odometro) + 5,
    puntos: lista.map((p) => (p.codigo === 'FRENOS' ? { codigo: p.codigo, estado: 'FALLA', nota: 'Pedal esponjoso, pierde aire' } : { codigo: p.codigo, estado: 'OK' })),
  }));
  if (r.data.resultado !== 'RECHAZADA') throw new Error(`resultado ${r.data.resultado}`);
  if (!r.data.casos?.length) throw new Error('no abrió casos');
  return `${r.data.ordenTrabajo} · casos ${r.data.casos.map((c) => `${c.numero} (${c.prioridad})`).join(', ')}`;
});

await paso('No inicia con la inspección rechazada', async () => espera(await http('POST', `/viajes/${contexto.viaje.id}/iniciar`, { sinDescanso: contexto.descansando }), 'INSPECCION_RECHAZADA'));

await paso('Caso: pasar a en proceso y resolver', async () => {
  const casos = ok(await http('GET', `/casos?cabezalId=${contexto.cabezal.id}&estado=ABIERTOS`)).data.casos;
  const c = casos[0];
  ok(await http('PUT', `/casos/${c.id}/estado`, { estado: 'EN_PROCESO', comentario: 'Taller revisa compresor' }));
  ok(await http('PUT', `/casos/${c.id}/estado`, { estado: 'RESUELTO', comentario: 'Se cambió la válvula de purga' }));
  return `${c.numero} resuelto`;
});

await paso('Nueva inspección aprobada', async () => {
  const lista = await puntos(!!contexto.remolque);
  const r = ok(await http('POST', '/inspecciones', { cabezalId: contexto.cabezal.id, remolqueId: contexto.remolque?.id ?? null, pilotoId: contexto.piloto.id, viajeId: contexto.viaje.id, puntos: lista.map((p) => ({ codigo: p.codigo, estado: 'OK' })) }));
  if (r.data.resultado !== 'APROBADA') throw new Error(r.data.resultado);
});

await paso('Iniciar el viaje (con el descanso del piloto)', async () => {
  if (contexto.descansando) {
    const e = await http('POST', `/viajes/${contexto.viaje.id}/iniciar`, {});
    if (!['DESCANSO_INSUFICIENTE', 'HORAS_EXCEDIDAS'].includes(e.json.codigo)) throw new Error(`debía bloquear por descanso: ${e.json.codigo} ${e.json.message}`);
    const r = ok(await http('POST', `/viajes/${contexto.viaje.id}/iniciar`, { sinDescanso: true }));
    return `bloqueado por descanso y luego autorizado: ${r.message} · ${r.data.avisos.join(' · ')}`;
  }
  const r = ok(await http('POST', `/viajes/${contexto.viaje.id}/iniciar`, {}));
  return r.message;
});

// JPEG mínimo válido (1×1) para probar las evidencias
const FOTO = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='
const subirFoto = async (nombre) => ok(await http('POST', '/archivos', { nombre, mime: 'image/jpeg', base64: FOTO })).data.id

await paso('Reporte en vivo: salida con ubicación y foto', async () => {
  const foto = await subirFoto('salida.jpg')
  const r = ok(await http('POST', `/viajes/${contexto.viaje.id}/eventos`, { tipo: 'SALIDA', texto: 'Sale del predio', latitud: 14.6349, longitud: -90.5069, precisionM: 12, evidencias: [{ archivoId: foto, descripcion: 'Carga asegurada' }] }))
  return r.message
})

await paso('Incidente sin señal: abre caso con foto y no se duplica al reenviar', async () => {
  const foto = await subirFoto('llanta.jpg')
  const uuid = crypto.randomUUID()
  const cuerpo = { tipo: 'INCIDENTE', texto: 'Llanta trasera baja', latitud: 14.30, longitud: -90.78, ocurridoEn: new Date(Date.now() - 40 * 60_000).toISOString(), uuidCliente: uuid, evidencias: [{ archivoId: foto }], caso: { tipo: 'LLANTAS', prioridad: 'ALTA', titulo: 'Llanta trasera derecha baja' } }
  const a = ok(await http('POST', `/viajes/${contexto.viaje.id}/eventos`, cuerpo))
  const b = ok(await http('POST', `/viajes/${contexto.viaje.id}/eventos`, cuerpo))
  if (a.data.id !== b.data.id) throw new Error('el reenvío duplicó el reporte')
  if (!a.data.caso) throw new Error('no abrió caso')
  if (a.data.sinSenalMin < 39) throw new Error('no respetó la hora del celular')
  contexto.casoIncidente = a.data.caso
  return `${a.message} · reenvío: ${b.message} · ${a.data.sinSenalMin} min sin señal`
})

await paso('No se puede adjuntar la foto de otro usuario ni una inexistente', async () => espera(await http('POST', `/viajes/${contexto.viaje.id}/eventos`, { tipo: 'NOTA', texto: 'x', evidencias: [{ archivoId: crypto.randomUUID() }] }), 'EVIDENCIA_NO_EXISTE'))

await paso('En ruta ahora', async () => {
  const r = ok(await http('GET', '/viajes/en-vivo')).data
  const v = r.find((x) => x.id === contexto.viaje.id)
  if (!v?.ultimo) throw new Error('el viaje no aparece con su último reporte')
  return `${r.length} viaje(s) en ruta · ${v.numero}: ${v.ultimo.etiqueta}, ${v.casosAbiertos.length} caso(s) abierto(s)`
})

await paso('Caso del incidente con su foto; agregar otra y resolverlo', async () => {
  const c = ok(await http('GET', `/casos/${contexto.casoIncidente.id}`)).data
  if (c.evidencias.length !== 1 || c.latitud == null) throw new Error('el caso no trae foto o ubicación')
  ok(await http('POST', `/casos/${c.id}/evidencias`, { evidencias: [{ archivoId: await subirFoto('reparada.jpg'), descripcion: 'Llanta cambiada' }] }))
  ok(await http('PUT', `/casos/${c.id}/estado`, { estado: 'RESUELTO', comentario: 'Se cambió por la de repuesto en ruta' }))
  return `${c.numero}: 2 fotos, resuelto`
})

await paso('Entregar anticipo de Q1,000', async () => ok(await http('POST', `/viajes/${contexto.viaje.id}/anticipos`, { monto: 1000, nota: 'Prueba' })).message);
await paso('Registrar peaje de Q120 (del anticipo)', async () => ok(await http('POST', `/viajes/${contexto.viaje.id}/costos`, { tipo: 'PEAJE', monto: 120, descripcion: 'Autopista Palín-Escuintla' })).message);
await paso('El combustible no entra como costo suelto', async () => espera(await http('POST', `/viajes/${contexto.viaje.id}/costos`, { tipo: 'COMBUSTIBLE', monto: 500 }), 'COMBUSTIBLE_COMO_CARGA'));

await paso('Carga de combustible en el viaje', async () => {
  const det = ok(await http('GET', `/viajes/${contexto.viaje.id}`)).data;
  contexto.kmSalida = Number(det.kmSalida);
  const r = ok(await http('POST', '/combustible', { cabezalId: contexto.cabezal.id, viajeId: contexto.viaje.id, odometro: contexto.kmSalida + 90, galones: 18.5, precioGalon: 31.25, tanqueLleno: true, estacion: 'Prueba', confirmarSalto: true }));
  return r.message;
});

await paso('Finalizar el viaje', async () => ok(await http('POST', `/viajes/${contexto.viaje.id}/finalizar`, { kmLlegada: contexto.kmSalida + Number(contexto.ruta.kmEstimados) * 2, kmVacios: Number(contexto.ruta.kmEstimados) })).message);

await paso('Liquidar el viaje (con cargas laborales sobre el pago al piloto)', async () => {
  const r = ok(await http('POST', `/viajes/${contexto.viaje.id}/liquidar`));
  return `${r.message} · ganancia ${Q(r.data.ganancia)} (${r.data.margen ?? '—'} %) · cargas ${Q(r.data.cargasPagoPiloto)}`;
});

await paso('Cotizador desglosa sueldos y cargas laborales incluidas', async () => {
  const r = ok(await http('POST', '/viajes/cotizar', { rutaId: contexto.ruta.id })).data
  const cargas = r.supuestos.cargas.filter((c) => c.incluida).map((c) => `${c.nombre.split(' ')[0]} ${c.tasa} %`)
  return `sueldos: ${r.supuestos.fuenteSueldos.toLowerCase()} · ${cargas.join(', ')}`
});

await paso('Guardar una cotización y convertirla en viaje', async () => {
  const c = ok(await http('POST', '/cotizaciones', { clienteId: contexto.cliente.id, rutaId: contexto.ruta.id, regreso: 'VACIO', terreno: 'MONTANA', trafico: 'LENTO', horasEspera: 3, extras: [{ concepto: 'Maniobra de descarga', monto: 250 }] })).data;
  const v = ok(await http('POST', `/cotizaciones/${c.id}/convertir`, { cabezalId: contexto.cabezal.id, pilotoId: contexto.piloto.id, fechaSalida: new Date(Date.now() + 86_400_000).toISOString() })).data;
  ok(await http('POST', `/viajes/${v.id}/cancelar`, { motivo: 'Viaje de la prueba de humo' }));
  return `${c.numero} → ${v.numero} (cancelado)`;
});

await paso('No sale un piloto que terminó su jornada sin descansar', async () => {
  const p = ok(await http('GET', '/cumplimiento/pilotos')).data.pilotos.find((x) => x.servicio === 'DESCANSANDO');
  if (!p) return 'omitido: ningún piloto está descansando ahora';
  const v = ok(await http('POST', '/viajes', { clienteId: contexto.cliente.id, rutaId: contexto.ruta.id, cabezalId: contexto.cabezal.id, pilotoId: p.id, fechaSalida: new Date().toISOString(), carga: 'Prueba de humo: descanso', montoCobrado: 1000 })).data;
  const msg = espera(await http('POST', `/viajes/${v.id}/iniciar`, { sinInspeccion: true }), 'DESCANSO_INSUFICIENTE');
  ok(await http('POST', `/viajes/${v.id}/cancelar`, { motivo: 'Prueba de humo: descanso' }));
  return `${p.nombre}: ${msg}`;
});

await paso('Ranking de rentabilidad', async () => {
  const r = ok(await http('GET', '/viajes/rentabilidad')).data;
  return `${r.porCliente.length} clientes, ${r.porRuta.length} rutas, ${r.viajes.length} viajes`;
});

await paso('Depreciación de la flota (reglas por marca, tipo y año) y su partida en el costo por km', async () => {
  const d = ok(await http('GET', '/finanzas/depreciacion')).data;
  const con = d.unidades.filter((u) => u.estado !== 'SIN_DATOS');
  if (!con.length) throw new Error('Ninguna unidad tiene costo y fecha de compra');
  const malas = con.filter((u) => Math.abs(Number(u.costo) - Number(u.acumulada) - Number(u.valorLibros)) > 0.01);
  if (malas.length) throw new Error(`Valor en libros no cuadra: ${malas.map((u) => u.codigo).join(', ')}`);
  const ck = ok(await http('GET', '/viajes/costo-km')).data;
  const partida = ck.partidas.find((x) => x.concepto.startsWith('Depreciación'));
  if (ck.depreciacion.incluida && !partida) throw new Error('La depreciación está incluida pero no aparece en el costo por km');
  return `${con.length} unidades · libros Q${Number(d.totales.valorLibros).toFixed(2)} · período Q${Number(d.totales.periodo).toFixed(2)} · ${ck.depreciacion.incluida ? 'incluida' : 'no incluida'} en el costo por km`;
});

await paso('Cuentas por cobrar: facturar un viaje, abonar, antigüedad y recordatorio', async () => {
  const sin = ok(await http('GET', '/cobros/sin-facturar')).data;
  if (!sin.length) return 'sin viajes por facturar (se omite)';
  const g = sin[0];
  const v = g.viajes[0];
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guatemala' }).format(new Date()); // día de Guatemala (el API rechaza fechas futuras)
  const c = ok(await http('POST', '/cobros', { clienteId: g.clienteId, viajeIds: [v.id], fechaEmision: hoy, diasCredito: 30 })).data;
  const repetido = await http('POST', '/cobros', { clienteId: g.clienteId, viajeIds: [v.id], fechaEmision: hoy });
  if (repetido.status !== 409) throw new Error('Se pudo facturar dos veces el mismo viaje');
  const mitad = Math.round(Number(v.montoCobrado) * 50) / 100;
  ok(await http('POST', `/cobros/${c.id}/abonos`, { fecha: hoy, monto: mitad, medio: 'TRANSFERENCIA', referencia: 'HUMO' }));
  const d = ok(await http('GET', `/cobros/${c.id}`)).data;
  if (d.estado !== 'PARCIAL' || Math.abs(Number(d.saldo) - (Number(v.montoCobrado) - mitad)) > 0.01) throw new Error(`Saldo inesperado: ${d.saldo}`);
  if (!d.recordatorio?.texto.includes('Total:')) throw new Error('Sin recordatorio');
  const r = ok(await http('GET', '/cobros/resumen')).data;
  // Se deja como estaba: se anula el abono y la cuenta (el viaje vuelve a «sin facturar»)
  ok(await http('PUT', `/cobros/${c.id}/abonos/${d.abonos[0].id}/anular`, { motivo: 'Prueba de humo' }));
  ok(await http('PUT', `/cobros/${c.id}/anular`, { motivo: 'Prueba de humo' }));
  return `${c.numero} · ${g.cliente} · saldo tras abono Q${Number(d.saldo).toFixed(2)} · por cobrar Q${Number(r.total.saldo).toFixed(2)} · ${r.tramos.length} tramos`;
});

await paso('Taller: orden con repuesto, cerrar libera la unidad, alertas de mantenimiento', async () => {
  const cab = ok(await http('GET', '/flota/cabezales?limit=0')).data.find((c) => c.estado === 'ACTIVO');
  const rep = ok(await http('GET', '/mantenimiento/repuestos?limit=0')).data[0];
  if (!cab || !rep) return 'sin cabezal activo o repuestos (se omite)';
  const o = ok(await http('POST', '/taller/ordenes', { cabezalId: cab.id, tipo: 'CORRECTIVO', descripcion: 'Prueba de humo: revisión', ponerEnTaller: true })).data;
  const enTaller = ok(await http('GET', `/flota/cabezales/${cab.id}`)).data.estado;
  ok(await http('POST', `/taller/ordenes/${o.id}/repuestos`, { repuestoId: rep.id, cantidad: 1, costoUnitario: 100 }));
  ok(await http('PUT', `/taller/ordenes/${o.id}`, { manoObra: 50 }));
  const cierre = ok(await http('PUT', `/taller/ordenes/${o.id}/estado`, { estado: 'CERRADA', comentario: 'Prueba de humo terminada' }));
  const despues = ok(await http('GET', `/flota/cabezales/${cab.id}`)).data.estado;
  if (enTaller !== 'EN_TALLER') throw new Error(`No quedó en taller (${enTaller})`);
  if (despues !== 'ACTIVO' && !/sigue con la orden/.test(cierre.message)) throw new Error(`No se liberó la unidad (${despues})`);
  const m = ok(await http('GET', '/taller/mantenimiento')).data;
  return `${o.numero} · ${cierre.message} · alertas: ${m.resumen.VENCIDO} vencidas, ${m.resumen.PROXIMO} próximas`;
});

await paso('Incidentes: multa cargada al viaje sin contarla dos veces, cierre bloqueado hasta pagar', async () => {
  const lista = ok(await http('GET', '/viajes?limit=100')).data.viajes;
  const v = lista.find((x) => ['EN_RUTA', 'FINALIZADO', 'PROGRAMADO'].includes(x.estado));
  if (!v) return 'sin viaje abierto (se omite)';
  const antes = ok(await http('GET', `/viajes/${v.id}`)).data.totalCostos;
  const r = ok(await http('POST', '/incidentes', { tipo: 'MULTA', fecha: new Date().toISOString(), descripcion: 'Prueba de humo: multa', viajeId: v.id, autoridad: 'PMT', boleta: 'HUMO', montoMulta: 123.45, enViaje: 'CARGAR' }));
  const despues = ok(await http('GET', `/viajes/${v.id}`)).data.totalCostos;
  if (Math.abs(Number(despues) - Number(antes) - 123.45) > 0.01) throw new Error(`El viaje no sumó la multa (${antes} → ${despues})`);
  espera(await http('PUT', `/incidentes/${r.data.id}/estado`, { estado: 'CERRADO', comentario: 'Prueba de humo' }), 'NO_SE_PUEDE_CERRAR');
  const d = ok(await http('GET', `/incidentes/${r.data.id}`)).data;
  if (Number(d.costos.ajusteCostoKm) !== 0) throw new Error('La multa del viaje se contaría dos veces en el costo por km');
  // Se deja como estaba: se anula y se quita el gasto del viaje
  ok(await http('PUT', `/incidentes/${r.data.id}/estado`, { estado: 'ANULADO', comentario: 'Prueba de humo' }));
  ok(await http('DELETE', `/viajes/${v.id}/costos/${d.costoViaje.id}`));
  return `${r.data.numero} en ${v.numero} · costo del viaje ${antes} → ${despues} → de vuelta`;
});

await paso('Llantas: mapa de la unidad, reglas de montaje y rendimiento por marca', async () => {
  const cabs = ok(await http('GET', '/flota/cabezales?limit=0')).data;
  const c = cabs.find((x) => x.codigo === 'C-01') ?? cabs[0];
  if (!c) return 'sin cabezales (se omite)';
  const m = ok(await http('GET', `/gestion-llantas/mapa?cabezalId=${c.id}`)).data;
  const esperadas = 2 + 4 * (m.unidad.ejes - 1);
  if (m.posiciones.length !== esperadas) throw new Error(`${c.codigo}: ${m.posiciones.length} posiciones, se esperaban ${esperadas}`);
  const montada = m.posiciones.find((p) => p.llanta);
  if (montada) {
    // Una llanta montada no se puede volver a montar, y una posición fuera del mapa se rechaza
    espera(await http('POST', `/gestion-llantas/${montada.llanta.id}/montar`, { cabezalId: c.id, posicion: montada.posicion, fecha: new Date().toISOString().slice(0, 10) }), 'LLANTA_NO_DISPONIBLE');
    espera(await http('POST', `/gestion-llantas/${montada.llanta.id}/rotar`, { cabezalId: c.id, posicion: 'E9-IE', fecha: new Date().toISOString().slice(0, 10) }), 'POSICION_INVALIDA');
    const d = ok(await http('GET', `/gestion-llantas/${montada.llanta.id}`)).data;
    if (!d.vidas?.length) throw new Error('La llanta no trae sus vidas');
  }
  const r = ok(await http('GET', '/gestion-llantas/rendimiento')).data;
  return `${c.codigo}: ${m.posiciones.filter((p) => p.llanta).length}/${esperadas} posiciones con llanta · ${r.length} marca(s)/medida(s) en rendimiento`;
});

await paso('Planilla con horas extra, pago por viajes y descuentos por incidentes', async () => {
  const hoy = new Date();
  const p = ok(await http('POST', '/rrhh/planillas/generar', { anio: hoy.getUTCFullYear(), mes: hoy.getUTCMonth() + 1, tipo: 'MENSUAL' })).data;
  const d = ok(await http('GET', `/rrhh/planillas/${p.id}`)).data;
  const extra = d.detalles.reduce((a, x) => a + Number(x.horasExtraMonto), 0);
  const desc = d.descuentos.reduce((a, x) => a + Number(x.monto), 0);
  if (!d.detalles.length) throw new Error('La planilla salió vacía');
  return `${d.periodo}: ${d.detalles.length} empleados · horas extra Q${extra.toFixed(2)} · descuentos por incidentes Q${desc.toFixed(2)} · líquido Q${Number(d.totalLiquido).toFixed(2)}`;
});

await paso('Gerencia: costo total por cabezal y rentabilidad', async () => {
  const d = ok(await http('GET', '/gerencia/unidades')).data;
  if (!d.unidades.length) throw new Error('sin cabezales');
  const f = d.flota;
  const suma = d.unidades.reduce((a, u) => a + Number(u.costoTotal), 0);
  if (Math.abs(suma - Number(f.costoTotal)) > 0.05) throw new Error(`la flota (${f.costoTotal}) no cuadra con la suma de cabezales (${suma.toFixed(2)})`);
  const partes = Object.values(d.unidades[0].partidas).reduce((a, x) => a + Number(x), 0);
  if (Math.abs(partes - Number(d.unidades[0].costoTotal)) > 0.05) throw new Error('las partidas no suman el costo total');
  espera(await http('GET', '/gerencia/unidades?desde=2026-02-10&hasta=2026-02-01'), 'PERIODO_INVALIDO');
  return `${d.desde} a ${d.hasta} · ${d.unidades.length} cabezales · costo Q${Number(f.costoTotal).toFixed(2)} · ingresos Q${Number(f.ingresos).toFixed(2)} · Q${f.costoKm ?? '—'}/km · margen ${f.margen ?? '—'} %`;
});

await paso('Gerencia: scorecard de pilotos y tablero', async () => {
  const s = ok(await http('GET', '/gerencia/pilotos')).data;
  const con = s.pilotos.filter((p) => p.puntaje != null);
  if (con.some((p) => p.puntaje < 0 || p.puntaje > 100)) throw new Error('puntaje fuera de 0 a 100');
  const t = ok(await http('GET', '/gerencia/tablero')).data;
  if (!t.tendencia.length) throw new Error('sin tendencia');
  return `${con.length} pilotos con puntaje (mejor ${con[0]?.piloto.nombre ?? '—'}: ${con[0]?.puntaje ?? '—'}) · utilización ${t.kpis.utilizacion ?? '—'} % · a tiempo ${t.kpis.aTiempoPct ?? '—'} % · ${t.tendencia.length} meses de tendencia`;
});

await paso('Presupuesto de mantenimiento: definir, comparar con lo gastado y avisar', async () => {
  const p0 = ok(await http('GET', '/gerencia/presupuesto')).data;
  const cab = p0.cabezales[p0.cabezales.length - 1].cabezal;
  espera(await http('PUT', '/gerencia/presupuesto', { anio: p0.anio, mes: p0.mes, monto: -5 }), 'VALIDACION');
  const antes = p0.cabezales.find((x) => x.cabezal.id === cab.id);
  // Un presupuesto mínimo para que quede pasado (si ya hay gasto) y luego se restaura
  const p1 = ok(await http('PUT', '/gerencia/presupuesto', { anio: p0.anio, mes: p0.mes, cabezalId: cab.id, monto: 1 })).data;
  const f1 = p1.cabezales.find((x) => x.cabezal.id === cab.id);
  if (Number(f1.presupuesto) !== 1) throw new Error('no guardó el presupuesto');
  ok(await http('PUT', '/gerencia/presupuesto', { anio: p0.anio, mes: p0.mes, cabezalId: cab.id, monto: antes.presupuesto ?? 0 }));
  return `${p0.periodo} · flota: ${p0.flota.estado}${p0.flota.usado != null ? ` (${p0.flota.usado} %)` : ''} · gastado Q${Number(p0.flota.gastado.total).toFixed(2)} · sugerido Q${p0.flota.sugerido ?? '—'} · ${cab.codigo} con Q1: ${f1.estado}`;
});

await paso('Cumplimiento: documentos de las unidades y horas de los pilotos', async () => {
  const d = ok(await http('GET', '/cumplimiento/documentos')).data;
  if (!d.unidades.length) throw new Error('sin unidades');
  if (d.resumen.cumplimiento < 0 || d.resumen.cumplimiento > 100) throw new Error('cumplimiento fuera de 0 a 100');
  const p = ok(await http('GET', '/cumplimiento/pilotos')).data;
  const r = p.resumen;
  return `documentos ${d.resumen.cumplimiento} % al día (${d.resumen.vencidos} vencidos, ${d.resumen.porVencer} por vencer, ${d.resumen.faltan} faltan) · pilotos: ${r.disponibles} disponibles, ${r.enRuta} en ruta, ${r.descansando} descansando, ${r.excedidos} pasados de horas`;
});

await paso('Rastreo GPS: lote de posiciones, última ubicación y recorrido con exceso', async () => {
  const placa = contexto.cabezal.placa;
  const t0 = Date.now() - 30 * 60_000;
  const posiciones = [0, 5, 10, 15, 20, 25].map((m, i) => ({ placa, fecha: new Date(t0 + m * 60_000).toISOString(), latitud: 14.6 - i * 0.03, longitud: -90.55, velocidad: i === 3 ? 105 : 60 }));
  espera(await http('POST', '/gps/posiciones', { posiciones: [{ placa: 'NO-EXISTE', fecha: new Date().toISOString(), latitud: 14.6, longitud: -90.5 }] }), 'CABEZAL_DESCONOCIDO');
  const a = ok(await http('POST', '/gps/posiciones', { posiciones })).data;
  const b = ok(await http('POST', '/gps/posiciones', { posiciones })).data;
  if (a.nuevas !== 6 || b.repetidas !== 6) throw new Error(`esperaba 6 nuevas y luego 6 repetidas: ${JSON.stringify([a, b])}`);
  const u = ok(await http('GET', '/gps/ultimas')).data;
  const mia = u.unidades.find((x) => x.cabezalId === contexto.cabezal.id);
  if (!mia?.posicion) throw new Error('sin última posición');
  const q = new URLSearchParams({ cabezalId: contexto.cabezal.id, desde: new Date(t0 - 60_000).toISOString(), hasta: new Date().toISOString() });
  const r = ok(await http('GET', `/gps/recorrido?${q}`)).data;
  if (r.resumen.km <= 0 || r.resumen.excesos < 1) throw new Error(`recorrido sin km o sin el exceso: ${JSON.stringify(r.resumen)}`);
  return `${u.resumen.unidades} unidades, ${u.resumen.conGps} con GPS, ${u.resumen.enRuta} en ruta · recorrido ${r.resumen.km} km, máx ${r.resumen.velocidadMaxima} km/h, ${r.resumen.excesos} exceso(s)`;
});

await paso('Integración GPS: proveedor Traccar con token, IMEI del cabezal y posición entrante', async () => {
  const imei = `35630704${String(Date.now()).slice(-7)}`;
  const nueva = ok(await http('POST', '/gps/integraciones', { nombre: 'Prueba Traccar', formato: 'TRACCAR' })).data;
  ok(await http('PUT', '/gps/identificadores', { cabezales: [{ cabezalId: contexto.cabezal.id, gpsId: imei }] }));
  const fecha = new Date(Date.now() - 60_000).toISOString();
  const cuerpo = { position: { latitude: 14.55, longitude: -90.6, speed: 40, course: 180, fixTime: fecha, attributes: { ignition: true } }, device: { name: 'X', uniqueId: imei } };
  const pr = ok(await http('POST', '/gps/integraciones/probar', { formato: 'TRACCAR', cuerpo })).data;
  if (pr.leidas !== 1 || pr.sinUnidad.length !== 0) throw new Error(`la prueba no ligó el IMEI: ${JSON.stringify(pr)}`);
  const sinToken = await fetch(`${o.api}${nueva.ruta}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });
  if (sinToken.status !== 401) throw new Error(`sin token debía ser 401 y fue ${sinToken.status}`);
  const r = await fetch(`${o.api}${nueva.ruta}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-token': nueva.token }, body: JSON.stringify(cuerpo) });
  const j = await r.json().catch(() => ({}));
  if (r.status >= 300) throw new Error(`entrada ${r.status} ${JSON.stringify(j)}`);
  const u = ok(await http('GET', '/gps/ultimas')).data.unidades.find((x) => x.cabezalId === contexto.cabezal.id);
  if (u?.posicion?.fecha !== fecha && new Date(u?.posicion?.fecha).getTime() < new Date(fecha).getTime()) throw new Error('la última posición no es la del proveedor');
  const l = ok(await http('GET', '/gps/integraciones')).data.integraciones.find((x) => x.id === nueva.id);
  ok(await http('PUT', `/gps/integraciones/${nueva.id}`, { activo: false }));
  const pausada = await fetch(`${o.api}${nueva.ruta}?token=${nueva.token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });
  return `integración #${nueva.id} · entrada ${r.status} (${JSON.stringify(j.data ?? j)}) · recibidas ${l.recibidas} · pausada responde ${pausada.status}`;
});

await paso('Geocercas: visita con entrada y salida y estadía por encima del tiempo libre', async () => {
  const cab = contexto.cabezal;
  // Un lugar distinto en cada corrida (la prueba se puede repetir sobre la misma base)
  const centro = { lat: Number((14.1 + Math.random() * 0.6).toFixed(6)), lng: Number((-91.4 + Math.random() * 0.6).toFixed(6)) };
  const g = ok(await http('POST', '/gps/geocercas', { nombre: 'Bodega de prueba', tipo: 'CLIENTE', latitud: centro.lat, longitud: centro.lng, radioM: 300 })).data;
  espera(await http('POST', '/gps/geocercas', { nombre: 'Mal', tipo: 'CLIENTE', latitud: 14.2, longitud: -90.9, radioM: 10 }), 'VALIDACION');
  // Llega, espera 4 h 10 min y sale (posiciones de hace 6 h)
  const t0 = Date.now() - 6 * 3_600_000;
  try {
  const pts = [[-10, 0.02], ...Array.from({ length: 26 }, (_, i) => [i * 10, 0]), [260, 0.02]].map(([m, d]) => ({ cabezalId: cab.id, fecha: new Date(t0 + m * 60_000).toISOString(), latitud: centro.lat + d, longitud: centro.lng }));
  ok(await http('POST', '/gps/posiciones', { posiciones: pts }));
  const q = new URLSearchParams({ desde: new Date(t0 - 3_600_000).toISOString(), hasta: new Date().toISOString(), geocercaId: g.id });
  const v = ok(await http('GET', `/gps/geocercas/visitas?${q}`)).data;
  const vis = v.visitas[0];
  if (v.visitas.length !== 1 || vis.minutos !== 260 || vis.adentro) throw new Error(`esperaba 1 visita de 260 min: ${JSON.stringify(v.visitas)}`);
  if (vis.estadiaMin !== 260 - v.libreHoras * 60) throw new Error(`estadía mal calculada: ${vis.estadiaMin}`);
  const l = ok(await http('GET', '/gps/geocercas')).data;
  return `${l.length} geocercas · visita ${vis.cabezal} ${vis.minutos} min · estadía ${vis.estadiaMin} min (libres ${v.libreHoras} h)`;
  } finally {
    await http('PUT', `/gps/geocercas/${g.id}`, { activo: false });
  }
});

await paso('Avisos en la campana (mantenimiento, llantas, multas, presupuesto, documentos, GPS)', async () => {
  const n = ok(await http('GET', '/notificaciones')).data;
  const tipos = [...new Set(n.map((x) => x.tipo))];
  return `${n.length} avisos · ${tipos.join(', ')}`;
});

console.log(fallos ? rojo(`\n${fallos} paso(s) fallaron`) : verde('\nTodo en orden'));
process.exit(fallos ? 1 : 0);
