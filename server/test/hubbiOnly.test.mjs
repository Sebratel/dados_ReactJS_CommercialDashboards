/**
 * HUB_ONLY — com o segredo e os cartões do HUBBI configurados, a sessão do HUBBI
 * é a ÚNICA entrada. Sem exceção de admin, sem Google, e AUTH_ENABLED=false não
 * abre o que o HUB_ONLY fechou.
 *
 * Arquivo próprio porque a config é lida uma vez, no import: o `node --test`
 * roda cada arquivo num processo separado.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

const SEGREDO = 'h'.repeat(48);
process.env.HUB_ONLY = 'true';
process.env.HUB_SSO_SECRET = SEGREDO;
process.env.HUB_APP_ID = 'hdWTnCXHTh6NkpSyB634, TST7QQmUUoqlixjWyqTk';
process.env.AUTH_ENABLED = 'false';
process.env.GOOGLE_CLIENT_ID = 'cliente.apps.googleusercontent.com';
process.env.ADMIN_EMAILS = 'chefe@sebratel.com.br';
process.env.DB_VOALLE_HOST = 'inexistente';
process.env.DB_VOALLE_DATABASE = 'inexistente';
process.env.DB_MARIA_HOST = 'inexistente';

const { config } = await import('../src/config.js');
const { exigirAuth } = await import('../src/auth/middleware.js');
const { emitirSessao } = await import('../src/auth/hubSso.js');

function chamar(mw, authorization) {
  return new Promise((resolve) => {
    const req = { headers: authorization ? { authorization } : {}, query: {} };
    const res = {
      statusCode: 200,
      status(c) { this.statusCode = c; return this; },
      json(corpo) { resolve({ req, status: this.statusCode, corpo }); },
    };
    mw(req, res, () => resolve({ req, status: 200, passou: true }));
  });
}

test('config: HUB_ONLY vale, força o login e esconde o client_id do Google', () => {
  assert.equal(config.hub.only, true);
  assert.deepEqual(config.hub.appIds, ['hdWTnCXHTh6NkpSyB634', 'TST7QQmUUoqlixjWyqTk']);
  assert.equal(config.auth.habilitado, true);
  assert.equal(config.auth.clientId, '');
  assert.equal(config.hub.url, 'https://bi.sebratel.net.br');
});

test('sessão do HUBBI é aceita, com papel do cadastro do painel', async () => {
  const { token } = emitirSessao({ email: 'fulana@sebratel.com.br', nome: 'Fulana' }, { segredo: SEGREDO });
  const r = await chamar(exigirAuth(), `Bearer ${token}`);
  assert.equal(r.passou, true);
  assert.equal(r.req.usuario.email, 'fulana@sebratel.com.br');
  assert.equal(r.req.usuario.via, 'hub');
  assert.equal(r.req.usuario.papel, 'viewer');
});

test('admin entra pelo HUBBI com o papel de admin', async () => {
  const { token } = emitirSessao({ email: 'chefe@sebratel.com.br', nome: 'Chefe' }, { segredo: SEGREDO });
  const r = await chamar(exigirAuth({ minPapel: 'admin' }), `Bearer ${token}`);
  assert.equal(r.passou, true);
});

test('token do Google (sessão antiga) é recusado com 403 HUB_ONLY — sem ir ao Google', async () => {
  const r = await chamar(exigirAuth(), 'Bearer ya29.token-antigo-do-google');
  assert.equal(r.status, 403);
  assert.equal(r.corpo.code, 'HUB_ONLY');
});

test('sem exceção de admin: rota de admin com token do Google também cai', async () => {
  const r = await chamar(exigirAuth({ minPapel: 'admin' }), 'Bearer ya29.token-do-chefe');
  assert.equal(r.status, 403);
  assert.equal(r.corpo.code, 'HUB_ONLY');
});

test('sessão assinada com outro segredo ou vencida = 401', async () => {
  const outra = emitirSessao({ email: 'fulana@sebratel.com.br', nome: 'F' }, { segredo: 'z'.repeat(48) }).token;
  assert.equal((await chamar(exigirAuth(), `Bearer ${outra}`)).status, 401);
  const vencida = emitirSessao({ email: 'fulana@sebratel.com.br', nome: 'F' }, {
    segredo: SEGREDO, agora: Math.floor(Date.now() / 1000) - 9 * 3600,
  }).token;
  assert.equal((await chamar(exigirAuth(), `Bearer ${vencida}`)).status, 401);
});

test('rota de dados sem sessão = 401, mesmo com AUTH_ENABLED=false', async () => {
  const r = await chamar(exigirAuth({ tela: 'comercial' }));
  assert.equal(r.status, 401);
});
