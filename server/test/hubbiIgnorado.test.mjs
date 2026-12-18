/**
 * HUB_ONLY sem o segredo é IGNORADO: a variável sozinha não pode trancar todo
 * mundo do lado de fora. E sem as variáveis do HUBBI o painel funciona como
 * sempre funcionou (login com Google, client_id publicado).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.HUB_ONLY = 'true';
delete process.env.HUB_SSO_SECRET;
process.env.HUB_APP_ID = 'hdWTnCXHTh6NkpSyB634';
delete process.env.AUTH_ENABLED;
process.env.GOOGLE_CLIENT_ID = 'cliente.apps.googleusercontent.com';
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

test('HUB_ONLY sem HUB_SSO_SECRET não vale e o Google continua', () => {
  assert.equal(config.hub.sso, false);
  assert.equal(config.hub.only, false);
  assert.equal(config.auth.clientId, 'cliente.apps.googleusercontent.com');
  assert.equal(config.auth.habilitado, true);
});

test('sem a entrada ligada, uma "sessão do HUBBI" não abre nada', async () => {
  const { token } = emitirSessao({ email: 'fulana@sebratel.com.br', nome: 'F' }, { segredo: 'q'.repeat(48) });
  const r = await chamar(exigirAuth(), `Bearer ${token}`);
  assert.equal(r.status, 401);
});

test('rota de dados sem sessão = 401', async () => {
  const r = await chamar(exigirAuth({ tela: 'comercial' }));
  assert.equal(r.status, 401);
});
