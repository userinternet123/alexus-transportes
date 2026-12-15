import { generateKeyPairSync, sign } from 'node:crypto';
import { decodificarLicencia } from './licencia.service';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const firmar = (o: object) => { const d = Buffer.from(JSON.stringify(o)).toString('base64url'); return `${d}.${sign(null, Buffer.from(d), privateKey).toString('base64url')}`; };
const base = { empresa: 'Prueba', nit: 'CF', plan: 'BASICO', modulos: ['viajes'], reportes: '*', reportesConfigurables: true, maxSucursales: 1, maxUsuarios: 3, emitida: '2026-12-15', vence: '2027-12-31' };

describe('licencia: producto', () => {
  it('acepta la de Transportes emitida por Central', () => {
    expect(decodificarLicencia(firmar({ ...base, v: 2, producto: 'TRANSPORTES' }), pem).producto).toBe('TRANSPORTES');
  });
  it('rechaza la de SPVI y la de Central sin producto (son de SPVI)', () => {
    expect(() => decodificarLicencia(firmar({ ...base, v: 2, producto: 'SPVI' }), pem)).toThrow(/SPVI/);
    expect(() => decodificarLicencia(firmar({ ...base, v: 2 }), pem)).toThrow(/no de ALEXUS Transportes/);
  });
  it('la de formato 1 (hecha a mano para este sistema) sigue valiendo', () => {
    expect(decodificarLicencia(firmar({ ...base, v: 1 }), pem).v).toBe(1);
  });
});
