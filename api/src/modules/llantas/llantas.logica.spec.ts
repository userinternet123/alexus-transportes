import { validar } from '../../common/pipes/zod';
import { estadoLabrado, kmDe, nombrePosicion, posiciones, rendimientoPorMarca, resultadoReencaucheZ, resumen, retirarZ, vidas } from './llantas.logica';

const n = (x: { toString(): string } | null) => (x == null ? null : Number(x.toString()));

describe('posiciones', () => {
  it('cabezal de 3 ejes: dirección sencilla y dos ejes duales = 10', () => {
    const p = posiciones('CABEZAL', 3);
    expect(p).toHaveLength(10);
    expect(p.slice(0, 3)).toEqual(['E1-I', 'E1-D', 'E2-IE']);
  });
  it('remolque de 2 ejes: todos duales = 8', () => {
    expect(posiciones('REMOLQUE', 2)).toEqual(['E1-IE', 'E1-II', 'E1-DI', 'E1-DE', 'E2-IE', 'E2-II', 'E2-DI', 'E2-DE']);
  });
  it('nombres legibles', () => {
    expect(nombrePosicion('E1-I')).toBe('Eje 1, izquierda');
    expect(nombrePosicion('E3-DE')).toBe('Eje 3, derecha exterior');
  });
});

describe('vidas y costo por km', () => {
  const llanta = { precio: 3600, reencauches: 2, kmAcumulados: 0, estado: 'DESECHADA' };
  const montajes = [
    { vida: 0, kmMontaje: 100_000, kmRetiro: 150_000 }, { vida: 0, kmMontaje: 150_000, kmRetiro: 190_000 }, // rotación: 90,000 km nueva
    { vida: 1, kmMontaje: 200_000, kmRetiro: 260_000 }, // 60,000 km
    { vida: 2, kmMontaje: 300_000, kmRetiro: 345_000 }, // 45,000 km
  ];
  const reencauches = [{ vida: 1, resultado: 'REGRESO', costo: 1200 }, { vida: 2, resultado: 'REGRESO', costo: 1200 }];
  it('cada vida con su costo, km y CPK', () => {
    const v = vidas(llanta, montajes, reencauches, null);
    expect(v.map((x) => [x.nombre, n(x.costo), n(x.km), n(x.cpk), x.terminada])).toEqual([
      ['Nueva', 3600, 90_000, 0.04, true], ['1.º reencauche', 1200, 60_000, 0.02, true], ['2.º reencauche', 1200, 45_000, 0.0267, true],
    ]);
    const r = resumen(v);
    expect([n(r.costo), n(r.km), n(r.cpk)]).toEqual([6000, 195_000, 0.0308]);
  });
  it('montada: cuenta hasta el odómetro actual y la vida sigue abierta', () => {
    const v = vidas({ precio: 3600, reencauches: 0, kmAcumulados: 0, estado: 'MONTADA' }, [{ vida: 0, kmMontaje: 100_000, kmRetiro: null }], [], 112_500);
    expect([n(v[0].km), v[0].terminada]).toEqual([12_500, false]);
    expect(n(kmDe({ vida: 0, kmMontaje: 100_000, kmRetiro: null }, 99_000))).toBe(0);
  });
  it('datos traídos de antes (sin montajes): los km acumulados son de su vida', () => {
    const v = vidas({ precio: 3000, reencauches: 0, kmAcumulados: 60_000, estado: 'DESECHADA' }, [], [], null);
    expect([n(v[0].km), n(v[0].cpk)]).toEqual([60_000, 0.05]);
  });
});

describe('labrado', () => {
  it('ok, aviso, retirar y sin medir', () => {
    expect([estadoLabrado(9, 5, 3), estadoLabrado(5, 5, 3), estadoLabrado(3, 5, 3), estadoLabrado(null, 5, 3)]).toEqual(['OK', 'AVISO', 'RETIRAR', 'SIN_MEDIR']);
  });
});

describe('validaciones', () => {
  it('a reencauche va a reencauche; un regreso lleva costo', () => {
    expect(() => validar(retirarZ, { fecha: '2026-12-04', motivo: 'REENCAUCHE', destino: 'BODEGA' })).toThrow();
    expect(validar(retirarZ, { fecha: '2026-12-04', motivo: 'DESGASTE', destino: 'REENCAUCHE', profundidadMm: '3.5' }).profundidadMm).toBe(3.5);
    expect(() => validar(resultadoReencaucheZ, { resultado: 'REGRESO', fecha: '2026-12-04' })).toThrow();
    expect(validar(resultadoReencaucheZ, { resultado: 'RECHAZADA', fecha: '2026-12-04' }).resultado).toBe('RECHAZADA');
  });
});

describe('rendimiento por marca', () => {
  it('km por vida y CPK definitivo con las desechadas; parcial si aún no hay', () => {
    const v = (precio: number, km: number, estado = 'DESECHADA') => vidas({ precio, reencauches: 0, kmAcumulados: km, estado }, [], [], null);
    const r = rendimientoPorMarca([
      { marca: 'Michelin', medida: '11R22.5', estado: 'DESECHADA', vidas: v(4000, 100_000) },
      { marca: 'Michelin', medida: '11R22.5', estado: 'DESECHADA', vidas: v(4000, 80_000) },
      { marca: 'Genérica', medida: '11R22.5', estado: 'DESECHADA', vidas: v(2500, 45_000) },
      { marca: 'Goodyear', medida: '11R22.5', estado: 'MONTADA', vidas: v(3600, 30_000, 'MONTADA') },
    ]);
    const m = r.find((x) => x.marca === 'Michelin')!;
    expect([n(m.kmNueva), n(m.cpk), m.cpkDefinitivo]).toEqual([90_000, 0.0444, true]);
    expect(r[0].marca).toBe('Michelin'); // menor CPK primero: Michelin 0.044 < Genérica 0.056
    const g = r.find((x) => x.marca === 'Goodyear')!;
    expect([n(g.kmNueva), g.cpkDefinitivo]).toEqual([null, false]);
  });
});
