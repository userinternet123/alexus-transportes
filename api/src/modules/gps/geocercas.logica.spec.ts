import { caja, dentro, minutos, visitas, type PuntoCerca } from './geocercas.logica';

const puerto = { id: 1, latitud: 13.92, longitud: -90.787, radioM: 500 };
const t = (min: number) => new Date(Date.UTC(2026, 11, 15, 8, 0) + min * 60_000);
const adentro = (min: number, cabezalId = 1, viajeId: number | null = 7): PuntoCerca => ({ cabezalId, fecha: t(min), lat: 13.9205, lng: -90.7872, viajeId });
const afuera = (min: number, cabezalId = 1): PuntoCerca => ({ cabezalId, fecha: t(min), lat: 13.95, lng: -90.787, viajeId: 7 });

describe('geocercas', () => {
  it('dentro y caja', () => {
    expect(dentro(puerto, { lat: 13.9205, lng: -90.7872 })).toBe(true);
    expect(dentro(puerto, { lat: 13.95, lng: -90.787 })).toBe(false);
    const c = caja(puerto);
    expect(c.latMin).toBeLessThan(13.92);
    expect(c.lngMax).toBeGreaterThan(-90.787);
  });

  it('una visita: entra, se queda y sale', () => {
    const v = visitas([puerto], [afuera(0), adentro(10), adentro(40), adentro(70), afuera(80)]);
    expect(v).toHaveLength(1);
    expect(v[0].entrada).toEqual(t(10));
    expect(v[0].salida).toEqual(t(80));
    expect(minutos(v[0])).toBe(70);
    expect(v[0].viajeId).toBe(7);
  });

  it('sigue adentro al final: salida null', () => {
    const v = visitas([puerto], [afuera(0), adentro(5), adentro(20)]);
    expect(v[0].salida).toBeNull();
    expect(minutos(v[0], t(65))).toBe(60);
  });

  it('un hueco largo sin datos parte la visita en dos', () => {
    const v = visitas([puerto], [adentro(0), adentro(10), adentro(200), afuera(210)], 30);
    expect(v).toHaveLength(2);
    expect(v[0].salida).toEqual(t(10));
    expect(v[1].entrada).toEqual(t(200));
  });

  it('salir después de un hueco: se cierra en la última posición adentro', () => {
    const v = visitas([puerto], [adentro(0), adentro(10), afuera(300)], 30);
    expect(v[0].salida).toEqual(t(10));
  });

  it('descarta pasar de largo y separa por cabezal aunque lleguen desordenadas', () => {
    const v = visitas([puerto], [afuera(3), adentro(2), afuera(0), adentro(0, 2), adentro(30, 2), afuera(31, 2)], 30, 5);
    expect(v).toHaveLength(1);
    expect(v[0].cabezalId).toBe(2);
  });
});
