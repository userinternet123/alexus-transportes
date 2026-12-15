import { validar } from '../../common/pipes/zod';
import { bloqueoCierre, costos, crearIncidenteZ, errorIncidente, estadoMulta, indicadores, repartirDescuentos, TRANSICIONES } from './incidentes.logica';

const f = (s: string) => new Date(`${s}T00:00:00.000Z`);
const n = (x: { toString(): string } | null) => (x == null ? null : Number(x.toString()));
const base = { montoMulta: null, pagadaPor: null, costoDanos: 0, montoRecuperado: 0, descuentoPiloto: 0, costoViajeId: null };

describe('costo de un incidente', () => {
  it('multa que paga la empresa: entra completa al costo por km', () => {
    const c = costos({ ...base, montoMulta: 1500 });
    expect([n(c.costoTotal), n(c.costoNeto), n(c.ajusteCostoKm)]).toEqual([1500, 1500, 1500]);
  });
  it('multa que absorbe el piloto: no le cuesta a la empresa', () => {
    expect(n(costos({ ...base, montoMulta: 1500, pagadaPor: 'PILOTO' }).costoNeto)).toBe(0);
  });
  it('multa que ya es gasto del viaje: cuenta en el incidente pero no otra vez en el costo por km', () => {
    const c = costos({ ...base, montoMulta: 800, costoViajeId: 55 });
    expect([n(c.costoNeto), n(c.ajusteCostoKm)]).toEqual([800, 0]);
  });
  it('accidente: taller + daños − seguro − descuento; el taller ya se contó, lo recuperado lo rebaja', () => {
    // Taller Q20,000 (ya en «Taller y repuestos»), grúa y carga Q5,000, seguro paga Q18,000, piloto Q1,000
    const c = costos({ ...base, costoDanos: 5000, montoRecuperado: 18000, descuentoPiloto: 1000, costoTaller: 20000 });
    expect([n(c.costoTotal), n(c.recuperado), n(c.costoNeto)]).toEqual([25000, 19000, 6000]);
    // Para el costo por km: 5,000 − 19,000 = −14,000 (rebaja el taller ya contado), con piso en −20,000
    expect(n(c.ajusteCostoKm)).toBe(-14000);
    // Si el seguro paga más que todo, nunca rebaja más que el taller
    expect(n(costos({ ...base, montoRecuperado: 50000, costoTaller: 20000 }).ajusteCostoKm)).toBe(-20000);
    expect(n(costos({ ...base, montoRecuperado: 50000, costoTaller: 20000 }).costoNeto)).toBe(0);
  });
});

describe('multas', () => {
  const hoy = f('2026-12-03');
  it('pagada, pendiente, por vencer y vencida', () => {
    expect(estadoMulta({ montoMulta: 500, pagadaEn: f('2026-12-01'), fechaLimitePago: f('2026-12-10') }, hoy, 5).estado).toBe('PAGADA');
    expect(estadoMulta({ montoMulta: 500, pagadaEn: null, fechaLimitePago: f('2026-12-20') }, hoy, 5)).toEqual({ estado: 'PENDIENTE', dias: 17 });
    expect(estadoMulta({ montoMulta: 500, pagadaEn: null, fechaLimitePago: f('2026-12-06') }, hoy, 5)).toEqual({ estado: 'POR_VENCER', dias: 3 });
    expect(estadoMulta({ montoMulta: 500, pagadaEn: null, fechaLimitePago: f('2026-12-01') }, hoy, 5)).toEqual({ estado: 'VENCIDA', dias: -2 });
    expect(estadoMulta({ montoMulta: null, pagadaEn: null, fechaLimitePago: null }, hoy, 5).estado).toBe('NO_APLICA');
    expect(estadoMulta({ montoMulta: 500, pagadaEn: null, fechaLimitePago: f('2026-12-01'), estado: 'ANULADO' }, hoy, 5).estado).toBe('NO_APLICA');
  });
  it('no se cierra con la multa sin pagar ni con el reclamo abierto', () => {
    expect(bloqueoCierre({ montoMulta: 500, pagadaEn: null, estadoReclamo: 'NO_APLICA' })).toMatch(/multa/);
    expect(bloqueoCierre({ montoMulta: null, pagadaEn: null, estadoReclamo: 'EN_TRAMITE' })).toMatch(/seguro/);
    expect(bloqueoCierre({ montoMulta: 500, pagadaEn: f('2026-12-01'), estadoReclamo: 'PAGADO' })).toBeNull();
    expect(TRANSICIONES.ANULADO).toEqual([]);
    expect(TRANSICIONES.CERRADO).toEqual(['ABIERTO']);
  });
});

describe('validaciones', () => {
  const ok = { tipo: 'MULTA', fecha: '2026-12-02T10:00:00Z', descripcion: 'Exceso de velocidad en CA-9', cabezalId: 1, montoMulta: 1000 };
  it('una multa necesita monto; el descuento solo si el piloto es responsable', () => {
    expect(validar(crearIncidenteZ, ok).montoMulta).toBe(1000);
    expect(() => validar(crearIncidenteZ, { ...ok, montoMulta: null })).toThrow();
    expect(errorIncidente({ ...ok, descuentoPiloto: 300, responsable: 'EMPRESA', pilotoId: 2 })).toMatch(/piloto/);
    expect(errorIncidente({ ...ok, descuentoPiloto: 300, responsable: 'PILOTO', pilotoId: 2 })).toBeNull();
  });
  it('pago con quién pagó; reclamo con aseguradora; algo a qué ligarlo', () => {
    expect(errorIncidente({ ...ok, pagadaEn: '2026-12-02' })).toMatch(/quién/);
    expect(errorIncidente({ ...ok, estadoReclamo: 'EN_TRAMITE' })).toMatch(/aseguradora/);
    expect(errorIncidente({ ...ok, cabezalId: null })).toMatch(/unidad/);
    let detalle = '';
    try { validar(crearIncidenteZ, { ...ok, enViaje: 'CARGAR' }); } catch (e) { detalle = JSON.stringify((e as { getResponse(): unknown }).getResponse()); }
    expect(detalle).toMatch(/ligar la multa al viaje/);
  });
});

describe('indicadores', () => {
  it('por piloto, cabezal, tipo y autoridad, ordenado por costo', () => {
    const fila = (o: object) => ({ tipo: 'MULTA', pilotoId: 1, piloto: 'Juan', cabezalId: 1, cabezal: 'C-01', autoridad: 'PMT', responsable: 'PILOTO', montoMulta: 500, costoNeto: 500, ...o });
    const r = indicadores([
      fila({}), fila({ autoridad: 'PNC', montoMulta: 300, costoNeto: 300 }),
      fila({ tipo: 'ACCIDENTE', pilotoId: 2, piloto: 'Luis', cabezalId: 2, cabezal: 'C-02', autoridad: null, responsable: 'TERCERO', montoMulta: null, costoNeto: 4000 }),
    ]);
    expect(r.total).toMatchObject({ incidentes: 3, multas: 2 });
    expect(n(r.total.costoNeto)).toBe(4800);
    expect(r.porPiloto.map((p) => [p.nombre, p.incidentes, p.multas, p.accidentes, n(p.costoNeto)])).toEqual([['Luis', 1, 0, 1, 4000], ['Juan', 2, 2, 0, 800]]);
    expect(r.porAutoridad.map((a) => a.nombre)).toEqual(['PMT', 'PNC']);
  });
});

describe('incidentes: descuento al piloto por planilla', () => {
  it('reparte en cuotas y respeta el tope', () => {
    const r = repartirDescuentos([
      { incidenteId: 2, descuento: 600, cuotas: 3, descontado: 0, reservado: 0 },
      { incidenteId: 1, descuento: 300, cuotas: 1, descontado: 0, reservado: 0 },
    ], 450);
    expect(r.map((x) => [x.incidenteId, x.monto.toString()])).toEqual([[1, '300'], [2, '150']]);
  });
  it('no descuenta más de lo pendiente (lo ya descontado y lo reservado en otra planilla)', () => {
    const r = repartirDescuentos([{ incidenteId: 1, descuento: 1000, cuotas: 2, descontado: 500, reservado: 300 }], 5000);
    expect(r[0].monto.toString()).toBe('200');
    expect(repartirDescuentos([{ incidenteId: 1, descuento: 1000, cuotas: 2, descontado: 1000, reservado: 0 }], 5000)).toEqual([]);
  });
});
