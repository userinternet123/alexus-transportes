import { adaptar, leer, mapeoZ } from './adaptadores';

describe('gps: leer campos', () => {
  it('lee claves con puntos y rutas anidadas', () => {
    expect(leer({ 'position.latitude': 14.6 }, 'position.latitude')).toBe(14.6);
    expect(leer({ position: { latitude: 14.7 } }, 'position.latitude')).toBe(14.7);
    expect(leer({ a: { 'b.c': 1 } }, 'a.b.c')).toBe(1);
    expect(leer({ a: 1 }, 'x.y')).toBeUndefined();
  });
});

describe('gps: Traccar', () => {
  it('convierte nudos a km/h y metros a km, y toma el IMEI del dispositivo', () => {
    const r = adaptar('TRACCAR', {
      position: { deviceId: 7, fixTime: '2026-12-15T10:00:00.000+00:00', latitude: 14.6349, longitude: -90.5069, speed: 50, course: 180, attributes: { ignition: true, totalDistance: 123456 } },
      device: { id: 7, uniqueId: '356307042441013', name: 'C101BCD' },
    });
    expect(r.descartadas).toBe(0);
    expect(r.posiciones[0]).toEqual({ ident: '356307042441013', placa: 'C101BCD', fecha: new Date('2026-12-15T10:00:00Z'), latitud: 14.6349, longitud: -90.5069, velocidad: 92.6, rumbo: 180, odometro: 123.5, motorEncendido: true });
  });
});

describe('gps: flespi', () => {
  it('lee la lista de mensajes con claves planas y descarta los que no tienen posición', () => {
    const r = adaptar('FLESPI', [
      { ident: '352093081234567', timestamp: 1765792800, 'position.latitude': 14.3, 'position.longitude': -90.78, 'position.speed': 88, 'position.direction': 200, 'vehicle.mileage': 401234.5, 'engine.ignition.status': true },
      { ident: '352093081234567', timestamp: 1765792860 },
      { ident: '352093081234567', timestamp: 1765792920, 'position.latitude': 0, 'position.longitude': 0 },
    ]);
    expect(r.posiciones).toHaveLength(1);
    expect(r.descartadas).toBe(2);
    expect(r.posiciones[0]).toMatchObject({ ident: '352093081234567', velocidad: 88, odometro: 401234.5, motorEncendido: true, fecha: new Date(1765792800 * 1000) });
  });
});

describe('gps: genérico (cualquier proveedor)', () => {
  const mapeo = mapeoZ.parse({ lista: 'data.units', ident: 'imei', latitud: 'gps.lat', longitud: 'gps.lng', fecha: 'ts', fechaFormato: 'UNIX_MS', velocidad: 'gps.speed', velocidadUnidad: 'MPH', odometro: 'odo', odometroUnidad: 'M', motor: 'acc' });
  it('aplica el mapeo y las unidades', () => {
    const r = adaptar('GENERICO', { data: { units: [{ imei: '111', ts: 1765792800000, gps: { lat: '14.5', lng: '-90.5', speed: 50 }, odo: 5000, acc: '1' }] } }, mapeo);
    expect(r.posiciones[0]).toMatchObject({ ident: '111', latitud: 14.5, longitud: -90.5, velocidad: 80.5, odometro: 5, motorEncendido: true });
  });
  it('sin mapeo no lee nada y el mapeo exige la unidad', () => {
    expect(adaptar('GENERICO', [{ a: 1 }]).posiciones).toHaveLength(0);
    expect(mapeoZ.safeParse({ latitud: 'a', longitud: 'b', fecha: 'c' }).success).toBe(false);
  });
});
