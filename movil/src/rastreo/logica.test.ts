import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { agregar, lote, metros, sirve, tocaEnviar, type PuntoGps } from './logica'

const p = (seg: number, lat: number, extra: Partial<PuntoGps> = {}): PuntoGps => ({ t: seg * 1000, lat, lng: -90.5, vel: 10, rumbo: 90, prec: 10, ...extra })

test('metros: 0.001° de latitud ≈ 111 m', () => {
  assert.ok(Math.abs(metros({ lat: 14, lng: -90 }, { lat: 14.001, lng: -90 }) - 111) < 1)
})

test('sirve: tiempo mínimo, movimiento, latido y precisión', () => {
  assert.equal(sirve(null, p(0, 14)), true)
  assert.equal(sirve(p(0, 14), p(10, 14.01)), false) // muy pronto
  assert.equal(sirve(p(0, 14), p(40, 14.0005)), false) // se movió 55 m: no
  assert.equal(sirve(p(0, 14), p(40, 14.002)), true) // 222 m
  assert.equal(sirve(p(0, 14), p(301, 14)), true) // detenido, pero toca el latido
  assert.equal(sirve(p(0, 14), p(400, 14.01, { prec: 500 })), false) // señal mala
})

test('agregar: ordena, filtra y se queda con los más recientes', () => {
  const b = agregar([], [p(60, 14.01), p(0, 14), p(10, 14.02), p(120, 14.02)])
  assert.deepEqual(b.map((x) => x.t / 1000), [0, 60, 120])
  const lleno = agregar([], Array.from({ length: 10 }, (_, i) => p(i * 40, 14 + i * 0.01)), { minSegundos: 30, minMetros: 150, latidoSegundos: 300, maxPrecisionM: 150, maxPuntos: 4 })
  assert.deepEqual(lleno.map((x) => x.t / 1000), [240, 280, 320, 360])
})

test('lote: m/s a km/h, máximo por envío y fuente APP', () => {
  const l = lote([p(0, 14, { vel: 25 }), p(60, 14.01, { vel: -1, rumbo: 360 })], 7, 1)
  assert.equal(l.fuente, 'APP')
  assert.equal(l.posiciones.length, 1)
  assert.deepEqual(l.posiciones[0], { cabezalId: 7, fecha: new Date(0).toISOString(), latitud: 14, longitud: -90.5, velocidad: 90, rumbo: 90 })
  assert.equal(lote([p(0, 14, { vel: -1, rumbo: 360 })], 7).posiciones[0].velocidad, null)
})

test('tocaEnviar: por cantidad o por tiempo', () => {
  assert.equal(tocaEnviar(0, 0, 1e9), false)
  assert.equal(tocaEnviar(20, Date.now(), Date.now()), true)
  assert.equal(tocaEnviar(3, 0, 60_000), false)
  assert.equal(tocaEnviar(3, 0, 120_000), true)
})
