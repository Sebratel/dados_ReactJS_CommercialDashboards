/**
 * ENTRADA PELO HUBBI — a conferência do `sso_token` e a sessão própria.
 *
 * Contrato comum dos painéis (17/12/2026): JWT HS256 assinado com o segredo do
 * HUBBI, `{ sub, email, name, appId, aud, iss: 'hubbi', jti, iat, exp }`, 300 s
 * de validade. O comercial aceita uma LISTA de cartões (um por tela).
 */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';

import {
  _limparUsados, conferirSessao, conferirTokenHub, ehSessaoHub, emitirSessao, listaDeApps,
} from '../src/auth/hubSso.js';

const SEGREDO = 's'.repeat(48);
const CARTOES = ['hdWTnCXHTh6NkpSyB634', 'TST7QQmUUoqlixjWyqTk'];
const AGORA = 1_800_000_000;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

function jwt(payload = {}, { segredo = SEGREDO, cab = { alg: 'HS256', typ: 'JWT' } } = {}) {
  const corpo = {
    sub: 'u1',
    email: 'Fulana@Sebratel.com.br',
    name: 'Fulana',
    appId: CARTOES[0],
    aud: 'https://comercial-dashboard.sebratel.net.br',
    iss: 'hubbi',
    jti: Math.random().toString(36).slice(2),
    iat: AGORA - 10,
    exp: AGORA + 290,
    ...payload,
  };
  const base = `${b64(cab)}.${b64(corpo)}`;
  const sig = createHmac('sha256', segredo).update(base).digest('base64url');
  return `${base}.${sig}`;
}

const conferir = (t, extra = {}) => conferirTokenHub(t, { segredo: SEGREDO, appIds: CARTOES, agora: AGORA, ...extra });
const motivo = (fn) => {
  try { fn(); } catch (e) { return e.motivo; }
  return null;
};

test.beforeEach(() => _limparUsados());

test('token válido entra e o e-mail sai normalizado', () => {
  assert.deepEqual(conferir(jwt()), { email: 'fulana@sebratel.com.br', nome: 'Fulana' });
});

test('reuso do mesmo token é recusado', () => {
  const t = jwt();
  conferir(t);
  assert.equal(motivo(() => conferir(t)), 'reuso');
});

test('token recusado por outro motivo não queima o uso', () => {
  const t = jwt();
  assert.equal(motivo(() => conferirTokenHub(t, { segredo: SEGREDO, appIds: ['outro'], agora: AGORA })), 'cartão fora da lista');
  assert.equal(conferir(t).email, 'fulana@sebratel.com.br');
});

test('vencido, emitido no futuro e validade longa demais', () => {
  assert.equal(motivo(() => conferir(jwt({ iat: AGORA - 400, exp: AGORA - 1 }))), 'vencido');
  assert.equal(motivo(() => conferir(jwt({ iat: AGORA + 120, exp: AGORA + 400 }))), 'emitido no futuro');
  assert.equal(motivo(() => conferir(jwt({ iat: AGORA - 10, exp: AGORA + 3600 }))), 'validade longa demais');
});

test('assinatura com outro segredo é recusada', () => {
  assert.equal(motivo(() => conferir(jwt({}, { segredo: 'x'.repeat(48) }))), 'assinatura');
});

test('alg none e RS256 são recusados antes da assinatura', () => {
  const none = jwt({}, { cab: { alg: 'none', typ: 'JWT' } });
  const semAssinatura = `${none.split('.').slice(0, 2).join('.')}.`;
  assert.equal(motivo(() => conferir(semAssinatura)), 'algoritmo');
  assert.equal(motivo(() => conferir(jwt({}, { cab: { alg: 'RS256', typ: 'JWT' } }))), 'algoritmo');
});

test('cartão fora da lista é recusado', () => {
  assert.equal(motivo(() => conferir(jwt({ appId: 'cartao-de-outro-painel' }))), 'cartão fora da lista');
  assert.equal(motivo(() => conferir(jwt({ appId: undefined }))), 'cartão fora da lista');
});

test('lista com dois cartões: o token de qualquer um deles entra', () => {
  assert.equal(conferir(jwt({ appId: CARTOES[0] })).email, 'fulana@sebratel.com.br');
  assert.equal(conferir(jwt({ appId: CARTOES[1] })).email, 'fulana@sebratel.com.br');
});

test('HUB_APP_ID: vírgula, espaços, repetição e um id só', () => {
  assert.deepEqual(listaDeApps(' a , b,,a ,c '), ['a', 'b', 'c']);
  assert.deepEqual(listaDeApps('so-um'), ['so-um']);
  assert.deepEqual(listaDeApps(''), []);
  // string crua também vale como lista na conferência
  assert.equal(conferirTokenHub(jwt({ appId: CARTOES[1] }), {
    segredo: SEGREDO, appIds: ` ${CARTOES[0]} , ${CARTOES[1]} `, agora: AGORA,
  }).email, 'fulana@sebratel.com.br');
});

test('e-mail de fora do domínio é recusado', () => {
  assert.equal(motivo(() => conferir(jwt({ email: 'alguem@gmail.com' }))), 'domínio');
  assert.equal(motivo(() => conferir(jwt({ email: 'x@sebratel.com.br.evil.com' }))), 'domínio');
});

test('sem segredo ou sem cartão, a entrada está desligada', () => {
  assert.equal(motivo(() => conferirTokenHub(jwt(), { segredo: '', appIds: CARTOES, agora: AGORA })), 'entrada pelo HUBBI desligada');
  assert.equal(motivo(() => conferirTokenHub(jwt(), { segredo: SEGREDO, appIds: [], agora: AGORA })), 'entrada pelo HUBBI desligada');
});

test('sessão própria: emitida, conferida, vencida e não intercambiável com o token', () => {
  const { token, expiraEm } = emitirSessao({ email: 'fulana@sebratel.com.br', nome: 'Fulana' }, { segredo: SEGREDO, agora: AGORA });
  assert.ok(ehSessaoHub(token));
  assert.equal(expiraEm, (AGORA + 8 * 3600) * 1000);
  assert.deepEqual(conferirSessao(token, { segredo: SEGREDO, agora: AGORA + 60 }),
    { email: 'fulana@sebratel.com.br', nome: 'Fulana', foto: null, via: 'hub' });
  assert.equal(conferirSessao(token, { segredo: SEGREDO, agora: AGORA + 8 * 3600 + 1 }), null);
  assert.equal(conferirSessao(token, { segredo: 'y'.repeat(48), agora: AGORA }), null);
  // a sessão não serve como token do HUBBI, e o token não serve como sessão
  assert.notEqual(motivo(() => conferir(token)), null);
  assert.equal(conferirSessao(jwt(), { segredo: SEGREDO, agora: AGORA }), null);
});
