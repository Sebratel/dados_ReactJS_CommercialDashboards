import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Entrada pelo HUBBI (17/12/2026).
 *
 * O HUBBI (bi.sebratel.net.br) abre este painel com `?sso_token=<jwt>` na URL
 * do cartão — num iframe, ou numa aba nova quando o link é http. O JWT é HS256,
 * assinado com o segredo do HUBBI (lá `HUBBI_SSO_SECRET`, aqui `HUB_SSO_SECRET`),
 * e traz `{ sub, email, name, appId, aud, iss: 'hubbi', jti, iat, exp }` com
 * validade de 5 minutos.
 *
 * `appId` é o id do CARTÃO no HUBBI. O comercial tem cinco cartões, um por tela
 * (/, /condominios, /leads, /relatorios, /vendas-canceladas), então o painel
 * aceita uma LISTA de ids (`HUB_APP_ID` separado por vírgula).
 *
 * Aqui o token é conferido e trocado por uma SESSÃO PRÓPRIA do painel (8 h),
 * assinada com uma chave DERIVADA do segredo. Chave derivada e formato
 * diferente impedem a troca nos dois sentidos: o token do HUBBI não serve como
 * sessão e a sessão não serve como token do HUBBI.
 *
 * Papel, telas e escopo de equipe NÃO vêm de token nenhum: o middleware os busca
 * no cadastro do painel pelo e-mail, exatamente como no login com Google.
 *
 * Mesmo modelo do painel de Marketing (que nasceu cópia deste) e dos 13 sistemas
 * do Hub Apps com HUB_ONLY.
 */

export const DOMINIO_HUB = 'sebratel.com.br';
const SESSAO_PREFIXO = 'cmh1';
const SESSAO_TTL_S = 8 * 60 * 60;

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const deB64url = (s) => Buffer.from(String(s), 'base64url');

function iguais(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  // timingSafeEqual exige o mesmo tamanho; comparar o tamanho antes não vaza o conteúdo
  return x.length === y.length && timingSafeEqual(x, y);
}

function lerJson(parte) {
  try {
    const v = JSON.parse(deB64url(parte).toString('utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** `HUB_APP_ID` → lista de ids. Aceita vírgula, espaços e um id só. */
export function listaDeApps(valor) {
  return [...new Set(String(valor ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
}

export class ErroHub extends Error {
  constructor(motivo) {
    super(`token do HUBBI recusado: ${motivo}`);
    this.motivo = motivo;
  }
}

// ---- uso único -------------------------------------------------------------
// Hash do token até o `exp`. Em memória basta: a stack tem um contêiner só.
// Com réplicas, isto precisa ir para um armazenamento compartilhado (Redis).
const usados = new Map(); // sha256 -> exp (s)

function marcarUso(token, exp, agora) {
  for (const [h, e] of usados) if (e <= agora) usados.delete(h);
  const h = createHash('sha256').update(token).digest('hex');
  if (usados.has(h)) return false;
  usados.set(h, exp);
  return true;
}

/** Só para os testes. */
export function _limparUsados() { usados.clear(); }

/**
 * Confere o token do HUBBI. Devolve `{ email, nome }` ou lança `ErroHub`.
 *
 * `appIds` é a lista de cartões aceitos (uma string única também vale).
 *
 * O algoritmo é FIXO: o `alg` do cabeçalho precisa ser exatamente HS256 e nunca
 * escolhe nada — `none`, RS256 ou qualquer outro valor é recusado antes de olhar
 * a assinatura.
 */
export function conferirTokenHub(token, { segredo, appIds, agora = Math.floor(Date.now() / 1000) } = {}) {
  const aceitos = Array.isArray(appIds) ? appIds.map(String) : listaDeApps(appIds);
  if (!segredo || !aceitos.length) throw new ErroHub('entrada pelo HUBBI desligada');
  if (typeof token !== 'string' || token.length > 4096) throw new ErroHub('formato');
  const partes = token.split('.');
  if (partes.length !== 3) throw new ErroHub('formato');
  const [h, p, s] = partes;

  const cab = lerJson(h);
  if (!cab || cab.alg !== 'HS256') throw new ErroHub('algoritmo');
  if (cab.typ !== undefined && cab.typ !== 'JWT') throw new ErroHub('tipo');

  const esperada = b64url(createHmac('sha256', segredo).update(`${h}.${p}`).digest());
  if (!iguais(s, esperada)) throw new ErroHub('assinatura');

  const c = lerJson(p);
  if (!c) throw new ErroHub('payload');
  const { exp, iat } = c;
  if (!Number.isFinite(exp) || !Number.isFinite(iat)) throw new ErroHub('datas');
  if (exp <= agora) throw new ErroHub('vencido');
  if (iat > agora + 60) throw new ErroHub('emitido no futuro');
  if (exp - iat > 600) throw new ErroHub('validade longa demais');
  if (!aceitos.includes(String(c.appId ?? ''))) throw new ErroHub('cartão fora da lista');

  const email = String(c.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || !email.endsWith(`@${DOMINIO_HUB}`)) {
    throw new ErroHub('domínio');
  }

  // por último: um token recusado por outro motivo não queima o uso
  if (!marcarUso(token, exp, agora)) throw new ErroHub('reuso');

  return { email, nome: String(c.name || email) };
}

// ---- sessão própria --------------------------------------------------------
function chaveSessao(segredo) {
  return createHmac('sha256', segredo).update('comercial-dashboard:sessao-hubbi:v1').digest();
}

export const ehSessaoHub = (token) => typeof token === 'string' && token.startsWith(`${SESSAO_PREFIXO}.`);

export function emitirSessao({ email, nome }, { segredo, agora = Math.floor(Date.now() / 1000) }) {
  const corpo = b64url(JSON.stringify({
    email, nome, via: 'hub', iat: agora, exp: agora + SESSAO_TTL_S,
  }));
  const base = `${SESSAO_PREFIXO}.${corpo}`;
  const sig = b64url(createHmac('sha256', chaveSessao(segredo)).update(base).digest());
  return { token: `${base}.${sig}`, expiraEm: (agora + SESSAO_TTL_S) * 1000 };
}

/** Devolve `{ email, nome, foto, via }` ou null. */
export function conferirSessao(token, { segredo, agora = Math.floor(Date.now() / 1000) }) {
  if (!segredo || !ehSessaoHub(token)) return null;
  const partes = token.split('.');
  if (partes.length !== 3) return null;
  const base = `${partes[0]}.${partes[1]}`;
  const esperada = b64url(createHmac('sha256', chaveSessao(segredo)).update(base).digest());
  if (!iguais(partes[2], esperada)) return null;
  const c = lerJson(partes[1]);
  if (!c || c.via !== 'hub' || !Number.isFinite(c.exp) || c.exp <= agora) return null;
  const email = String(c.email || '').toLowerCase();
  if (!email.endsWith(`@${DOMINIO_HUB}`)) return null;
  return { email, nome: c.nome || email, foto: null, via: 'hub' };
}
