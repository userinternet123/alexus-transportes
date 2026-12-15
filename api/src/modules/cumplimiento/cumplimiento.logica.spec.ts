import { documentosUnidad, estadoDocumento, estadoServicio, horasServicio } from './cumplimiento.logica';

const f = (s: string) => new Date(`${s}T00:00:00.000Z`);
const h = (s: string) => new Date(s);
const L = { maxHorasDia: 12, maxHorasSemana: 60, descansoMinHoras: 8 };

describe('cumplimiento: documentos', () => {
  it('clasifica vigente, por vencer, vencido y falta', () => {
    const hoy = f('2026-12-15');
    expect(estadoDocumento(f('2027-03-01'), hoy, 30)).toEqual({ estado: 'VIGENTE', dias: 76 });
    expect(estadoDocumento(f('2026-12-30'), hoy, 30)).toEqual({ estado: 'POR_VENCER', dias: 15 });
    expect(estadoDocumento(f('2026-12-15'), hoy, 30)).toEqual({ estado: 'POR_VENCER', dias: 0 });
    expect(estadoDocumento(f('2026-12-14'), hoy, 30)).toEqual({ estado: 'VENCIDO', dias: -1 });
    expect(estadoDocumento(null, hoy, 30)).toEqual({ estado: 'FALTA', dias: null });
  });

  it('usa el documento de vencimiento más lejano por tipo y calcula el % de los requeridos', () => {
    const docs = [
      { id: 1, tipo: 'SEGURO', numero: 'A', vence: f('2026-11-01') },
      { id: 2, tipo: 'SEGURO', numero: 'B', vence: f('2027-11-01') },
      { id: 3, tipo: 'CALCOMANIA', numero: null, vence: f('2026-12-01') },
    ];
    const r = documentosUnidad(docs, ['SEGURO', 'TARJETA_CIRCULACION'], f('2026-12-15'), 30);
    expect(r.documentos.find((d) => d.tipo === 'SEGURO')).toMatchObject({ documentoId: 2, estado: 'VIGENTE', requerido: true });
    expect(r.documentos.find((d) => d.tipo === 'TARJETA_CIRCULACION')).toMatchObject({ estado: 'FALTA', requerido: true });
    expect(r.documentos.find((d) => d.tipo === 'CALCOMANIA')).toMatchObject({ estado: 'VENCIDO', requerido: false });
    expect(r.cumplimiento).toBe(50);
    expect(r.estado).toBe('FALTA');
  });

  it('un documento no requerido vencido también marca la unidad', () => {
    const r = documentosUnidad([{ id: 1, tipo: 'SEGURO', numero: null, vence: f('2027-12-01') }, { id: 2, tipo: 'CALCOMANIA', numero: null, vence: f('2026-01-01') }], ['SEGURO'], f('2026-12-15'), 30);
    expect(r.cumplimiento).toBe(100);
    expect(r.estado).toBe('VENCIDO');
  });
});

describe('cumplimiento: horas de servicio y jornada', () => {
  const ahora = h('2026-12-15T12:00:00Z');
  const hs = (t: { inicio: Date; fin: Date | null }[]) => horasServicio(t, ahora, 8);

  it('suma las horas en 24 h y 7 días recortando los tramos y mide el descanso', () => {
    const r = hs([
      { inicio: h('2026-12-14T02:00:00Z'), fin: h('2026-12-14T14:00:00Z') }, // 12 h, solo 2 dentro de las últimas 24 h
      { inicio: h('2026-12-15T00:00:00Z'), fin: h('2026-12-15T06:00:00Z') }, // 6 h, tras 10 h de descanso: jornada nueva
      { inicio: h('2026-12-01T00:00:00Z'), fin: h('2026-12-01T10:00:00Z') }, // fuera de los 7 días
    ]);
    expect(r).toEqual({ horas24: 8, horas7d: 18, enRutaHoras: null, jornadaHoras: 6, descansoHoras: 6 });
  });

  it('varios viajes cortos sin descanso entre ellos forman una sola jornada', () => {
    const r = hs([
      { inicio: h('2026-12-15T02:00:00Z'), fin: h('2026-12-15T05:00:00Z') },
      { inicio: h('2026-12-15T06:00:00Z'), fin: h('2026-12-15T09:00:00Z') },
    ]);
    expect(r.jornadaHoras).toBe(7);
    expect(estadoServicio(r, L)).toMatchObject({ estado: 'DISPONIBLE', horasRestantes: 5 });
  });

  it('tras el descanso mínimo la jornada vuelve a cero', () => {
    const r = hs([{ inicio: h('2026-12-14T14:00:00Z'), fin: h('2026-12-15T02:00:00Z') }]); // 12 h, terminó hace 10 h
    expect(r.jornadaHoras).toBe(0);
    expect(estadoServicio(r, L)).toMatchObject({ estado: 'DISPONIBLE', horasRestantes: 12 });
  });

  it('en ruta: cuenta hasta ahora y no hay descanso', () => {
    const r = hs([{ inicio: h('2026-12-15T09:30:00Z'), fin: null }]);
    expect(r).toMatchObject({ enRutaHoras: 2.5, jornadaHoras: 2.5, descansoHoras: null, horas24: 2.5 });
    expect(estadoServicio(r, L).estado).toBe('EN_RUTA');
  });

  it('jornada completa: bloquea hasta descansar y dice en cuántas horas puede salir', () => {
    const r = hs([{ inicio: h('2026-12-14T20:00:00Z'), fin: h('2026-12-15T09:00:00Z') }]); // 13 h, terminó hace 3 h
    expect(estadoServicio(r, L)).toEqual({ estado: 'DESCANSANDO', motivo: expect.stringContaining('jornada de 13 h hace 3 h'), disponibleEnHoras: 5, horasRestantes: 0 });
  });

  it('marca excedido por semana pasada o por viaje en curso más largo que la jornada', () => {
    const semana = hs(Array.from({ length: 6 }, (_, i) => ({ inicio: h(`2026-12-${String(9 + i).padStart(2, '0')}T00:00:00Z`), fin: h(`2026-12-${String(9 + i).padStart(2, '0')}T11:00:00Z`) })));
    expect(semana.horas7d).toBe(66);
    expect(estadoServicio(semana, L).estado).toBe('EXCEDIDO');
    const largo = hs([{ inicio: h('2026-12-14T22:00:00Z'), fin: null }]);
    expect(estadoServicio(largo, L)).toMatchObject({ estado: 'EXCEDIDO', motivo: expect.stringContaining('14 h de jornada') });
  });

  it('sin viajes recientes está disponible', () => {
    expect(estadoServicio(hs([]), L)).toMatchObject({ estado: 'DISPONIBLE', horasRestantes: 12 });
  });
});
