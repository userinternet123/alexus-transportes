import { distanciaKm, lotePosicionesZ, recorrido, recorridoZ } from './gps.logica';

const t = (min: number) => new Date(Date.UTC(2026, 11, 15, 12, 0) + min * 60_000);

describe('gps: distancia', () => {
  it('haversine entre Ciudad de Guatemala y Escuintla (~43 km en línea recta)', () => {
    const d = distanciaKm({ lat: 14.6349, lng: -90.5069 }, { lat: 14.3009, lng: -90.7858 });
    expect(d).toBeGreaterThan(45);
    expect(d).toBeLessThan(50);
    expect(distanciaKm({ lat: 14, lng: -90 }, { lat: 14, lng: -90 })).toBe(0);
  });
});

describe('gps: recorrido', () => {
  // ~1 km por cada 0.009° de latitud
  const p = (min: number, lat: number, velocidad: number | null) => ({ fecha: t(min), lat, lng: -90.5, velocidad });

  it('suma km, toma la velocidad máxima y junta los excesos seguidos en uno', () => {
    const r = recorrido([p(0, 14.0, 60), p(10, 14.1, 95), p(20, 14.2, 100), p(30, 14.3, 70), p(40, 14.4, 90)], 80, 20);
    expect(r.km).toBeCloseTo(44.5, 0);
    expect(r.velocidadMaxima).toBe(100);
    expect(r.excesos).toHaveLength(2);
    expect(r.excesos[0]).toMatchObject({ desde: t(10), hasta: t(20), velocidad: 100 });
  });

  it('detecta paradas largas (mismo lugar) e ignora las cortas', () => {
    const r = recorrido([p(0, 14.0, 50), p(5, 14.05, 0), p(15, 14.0501, 0), p(40, 14.0502, 0), p(45, 14.1, 60), p(50, 14.1001, 0), p(55, 14.2, 60)], 80, 20);
    expect(r.paradas).toHaveLength(1);
    expect(r.paradas[0]).toMatchObject({ desde: t(5), hasta: t(40), minutos: 35 });
  });

  it('calcula la velocidad si el punto no la trae, y ordena por hora', () => {
    const r = recorrido([p(60, 14.09, null), p(0, 14.0, null)], 80, 20);
    expect(r.puntos).toBe(2);
    expect(r.velocidadMaxima).toBe(10); // 10 km en 1 h
  });

  it('una parada al final del período también cuenta', () => {
    const r = recorrido([p(0, 14.0, 60), p(10, 14.1, 0), p(50, 14.1, 0)], 80, 20);
    expect(r.paradas).toEqual([expect.objectContaining({ minutos: 40 })]);
  });
});

describe('gps: validación', () => {
  it('exige cabezal o placa y coordenadas válidas', () => {
    expect(lotePosicionesZ.safeParse({ posiciones: [{ fecha: '2026-12-15T10:00:00Z', latitud: 14.6, longitud: -90.5 }] }).success).toBe(false);
    expect(lotePosicionesZ.safeParse({ posiciones: [{ placa: 'C123ABC', fecha: '2026-12-15T10:00:00Z', latitud: 95, longitud: -90.5 }] }).success).toBe(false);
    const ok = lotePosicionesZ.parse({ posiciones: [{ placa: 'C123ABC', fecha: '2026-12-15T10:00:00Z', latitud: '14.6', longitud: '-90.5', velocidad: '72' }] });
    expect(ok.fuente).toBe('GPS');
    expect(ok.posiciones[0].velocidad).toBe(72);
  });

  it('el recorrido es de hasta 7 días y en orden', () => {
    expect(recorridoZ.safeParse({ cabezalId: 1, desde: '2026-12-01', hasta: '2026-12-15' }).success).toBe(false);
    expect(recorridoZ.safeParse({ cabezalId: 1, desde: '2026-12-15', hasta: '2026-12-14' }).success).toBe(false);
    expect(recorridoZ.safeParse({ cabezalId: '1', desde: '2026-12-14', hasta: '2026-12-15' }).success).toBe(true);
  });
});
