/**
 * Sessão do usuário: guarda o access_token do Google (localStorage), consulta o
 * /api/me para saber papel e telas liberadas, e renova o token silenciosamente
 * quando ele expira (~1h) — mesmo padrão do churn_mvp.
 *
 * Entrada pelo HUBBI (17/12/2026): o HUBBI abre o painel com `?sso_token=`, que
 * é trocado por uma sessão própria (`cmh1.…`) guardada no sessionStorage. Com
 * HUB_ONLY no servidor, essa é a ÚNICA entrada. Mesmo modelo do painel de
 * Marketing, que nasceu cópia deste.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

const GSI_SRC = 'https://accounts.google.com/gsi/client';
const CHAVE = 'comercial-dashboard-auth';

const Ctx = createContext(null);

function ler() {
  try {
    const raw = localStorage.getItem(CHAVE);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function gravar(dados) {
  try {
    if (dados) localStorage.setItem(CHAVE, JSON.stringify(dados));
    else localStorage.removeItem(CHAVE);
  } catch { /* modo privado */ }
}

/**
 * Sessão vinda do HUBBI. Fica no sessionStorage da ABA (ou do quadro), e não no
 * localStorage: colar a URL numa aba nova começa sem sessão, mesmo logo depois
 * de entrar pelo HUBBI. Quem abriu pelo HUBBI numa aba nova (link http) entra,
 * porque o token veio na URL daquela aba.
 */
const CHAVE_HUB = 'comercial-dashboard-hubbi';
export const ehSessaoHub = (t) => typeof t === 'string' && t.startsWith('cmh1.');

function lerHub() {
  try {
    const d = JSON.parse(sessionStorage.getItem(CHAVE_HUB) || 'null');
    return d?.token && d.expiraEm > Date.now() ? d : null;
  } catch {
    return null;
  }
}

function gravarHub(dados) {
  try {
    if (dados) sessionStorage.setItem(CHAVE_HUB, JSON.stringify(dados));
    else sessionStorage.removeItem(CHAVE_HUB);
  } catch { /* sem armazenamento */ }
}

// ---- token de acesso (compartilhado com o api.js) --------------------------
// A sessão do HUBBI tem precedência sobre o token do Google guardado.
const inicial = lerHub() || ler();
let tokenAtual = inicial?.token || null;
let expiraEm = inicial?.expiraEm || null;
let clientIdAtual = null;
let tokenClient = null;
let scriptPromise = null;
let pendente = null;
let renovando = null;
let timerRenovacao = null;
const ouvintes = new Set();
/** Avisados quando a sessão acaba — o provider usa para voltar ao login. */
const ouvintesFim = new Set();

export const getToken = () => tokenAtual;

function definirSessao(token, expiraEmMs) {
  tokenAtual = token;
  expiraEm = token ? expiraEmMs || null : null;
  if (!token) {
    gravar(null);
    gravarHub(null);
  } else if (ehSessaoHub(token)) {
    gravarHub({ token, expiraEm });
  } else {
    gravar({ token, expiraEm });
  }
  ouvintes.forEach((fn) => fn(token));
  agendarRenovacao();
}

function setToken(token, expiresIn) {
  definirSessao(token, token && expiresIn ? Date.now() + expiresIn * 1000 : null);
}

/**
 * Troca o `?sso_token=` do HUBBI pela sessão do painel ANTES de o React montar
 * (ver main.jsx). Fora do React de propósito: o token é de uso único, e o efeito
 * duplo do StrictMode faria a segunda troca falhar. A promessa é memorizada pelo
 * mesmo motivo. O token sai da URL antes de qualquer outra coisa — e o caminho
 * fica: quem veio do cartão /leads continua em /leads.
 */
let entradaHub = null;
let erroEntradaHub = null;
export const getErroEntradaHub = () => erroEntradaHub;

export function iniciarEntradaHub() {
  if (entradaHub) return entradaHub;
  entradaHub = (async () => {
    let url;
    try { url = new URL(window.location.href); } catch { return; }
    const sso = url.searchParams.get('sso_token');
    if (!sso) return;
    url.searchParams.delete('sso_token');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    try {
      const r = await fetch('/api/auth/hub', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: sso }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !ehSessaoHub(d.token)) {
        erroEntradaHub = d.error || 'Não foi possível entrar pelo HUBBI.';
        return;
      }
      definirSessao(d.token, d.expiraEm);
    } catch {
      erroEntradaHub = 'Não foi possível falar com o servidor para entrar pelo HUBBI.';
    }
  })();
  return entradaHub;
}

/**
 * Renova sozinho antes de expirar, em vez de esperar a primeira requisição
 * falhar. O token do Google dura ~1h; renovando cinco minutos antes, quem está
 * com a tela aberta não percebe a troca.
 *
 * Falha aqui NÃO encerra a sessão. O temporizador dispara cinco minutos antes do
 * vencimento, então o token corrente ainda serve: derrubar a sessão porque a
 * renovação antecipada falhou transformava uma oscilação passageira — cookie de
 * terceiros bloqueado, GSI ainda não carregado, rede instável — em logout de uma
 * sessão perfeitamente válida. Quem decide que acabou é o 401 de verdade, em
 * `apiFetch`: ali o token realmente não serve mais.
 */
function agendarRenovacao() {
  clearTimeout(timerRenovacao);
  // sessão do HUBBI não se renova: quando vence, o 401 encerra e o HUBBI reabre
  if (!tokenAtual || !expiraEm || ehSessaoHub(tokenAtual)) return;
  const faltando = expiraEm - Date.now();
  const emQuanto = Math.max(5000, faltando - 5 * 60 * 1000);
  timerRenovacao = setTimeout(() => {
    renovarToken().catch((err) => {
      // sem alarde: só registra e tenta de novo mais perto do vencimento
      console.warn(`[sessão] renovação antecipada falhou (${err?.message || err}); o token atual continua valendo`);
      const resta = expiraEm - Date.now();
      if (resta > 30000) {
        clearTimeout(timerRenovacao);
        timerRenovacao = setTimeout(() => { renovarToken().catch(() => {}); }, Math.max(15000, resta - 45000));
      }
    });
  }, emQuanto);
}

/**
 * Encerra a sessão e avisa a interface. É o que faltava: sem isso a renovação
 * podia falhar, as requisições passavam a devolver 401 e a tela continuava
 * montada com o usuário antigo — todos os números em branco e nenhum caminho
 * de volta a não ser sair e entrar na mão.
 */
export function encerrarSessao(motivo = 'expirada', detalhe = null) {
  if (!tokenAtual && !ler() && !lerHub()) return; // já encerrada: não avisa duas vezes
  const restava = expiraEm ? Math.round((expiraEm - Date.now()) / 1000) : null;
  // deixa rastro: um logout inesperado sem isso vira adivinhação
  console.warn('[sessão] encerrada', {
    motivo,
    detalhe,
    segundosQueRestavamNoToken: restava,
    tinhaClienteGoogle: !!tokenClient,
  });
  clearTimeout(timerRenovacao);
  setToken(null);
  gravar(null);
  ouvintesFim.forEach((fn) => fn(motivo));
}

function carregarScript() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const existente = document.querySelector(`script[src="${GSI_SRC}"]`);
    if (existente) {
      existente.addEventListener('load', () => resolve());
      existente.addEventListener('error', () => reject(new Error('Falha ao carregar o Google Sign-In.')));
      return;
    }
    const s = document.createElement('script');
    s.src = GSI_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Falha ao carregar o Google Sign-In.'));
    document.head.appendChild(s);
  });
  return scriptPromise;
}

async function garantirClient(clientId) {
  await carregarScript();
  if (tokenClient && clientIdAtual === clientId) return;
  clientIdAtual = clientId;
  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: 'openid email profile',
    callback: (resp) => {
      const p = pendente;
      pendente = null;
      if (!p) return;
      if (resp.access_token) {
        setToken(resp.access_token, Number(resp.expires_in) || 3600);
        p.resolve(resp.access_token);
      } else {
        p.reject(new Error('O Google não devolveu o token de acesso.'));
      }
    },
    error_callback: (err) => {
      const p = pendente;
      pendente = null;
      p?.reject(err instanceof Error ? err : new Error('Login cancelado.'));
    },
  });
}

function pedirToken({ silencioso }) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (pendente) {
        pendente = null;
        reject(new Error('Tempo esgotado ao falar com o Google.'));
      }
    }, 20000);
    pendente = {
      resolve: (t) => { clearTimeout(timer); resolve(t); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    };
    try {
      tokenClient.requestAccessToken(silencioso ? { prompt: 'none' } : {});
    } catch (e) {
      clearTimeout(timer);
      pendente = null;
      reject(e);
    }
  });
}

/** Renovação silenciosa (sem popup) usada quando a API devolve 401. */
export function renovarToken() {
  if (ehSessaoHub(tokenAtual)) return Promise.reject(new Error('Sessão do HUBBI não se renova aqui.'));
  if (!clientIdAtual || !tokenClient) return Promise.reject(new Error('Login não inicializado.'));
  if (renovando) return renovando;
  renovando = pedirToken({ silencioso: true }).finally(() => { renovando = null; });
  return renovando;
}

/** Saída deliberada, pelo menu do perfil: encerra sem alarde. */
export function limparSessao() {
  clearTimeout(timerRenovacao);
  setToken(null);
  gravar(null);
}

// ---- contexto React ------------------------------------------------------
export function SessionProvider({ children }) {
  const [config, setConfig] = useState(null);      // { clientId, dominio, habilitado }
  const [usuario, setUsuario] = useState(null);    // { email, nome, foto, papel, powerUser, telas, escopo }
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState(null);
  const [token, setTokenState] = useState(tokenAtual);
  const [motivoSaida, setMotivoSaida] = useState(null);
  const montado = useRef(true);
  const qc = useQueryClient();

  useEffect(() => {
    ouvintes.add(setTokenState);
    return () => { ouvintes.delete(setTokenState); montado.current = false; };
  }, []);

  // sessão encerrada por expiração: volta ao login e joga fora o que estava em
  // cache, para ninguém reencontrar os números de outra conta ao entrar depois
  useEffect(() => {
    const aoEncerrar = (motivo) => {
      setUsuario(null);
      setMotivoSaida(motivo);
      qc.clear();
    };
    ouvintesFim.add(aoEncerrar);
    return () => ouvintesFim.delete(aoEncerrar);
  }, [qc]);

  // configuração pública + sessão existente
  useEffect(() => {
    (async () => {
      try {
        await iniciarEntradaHub();
        const cfg = await fetch('/api/auth/config').then((r) => r.json());
        setConfig(cfg);
        if (cfg.clientId && !cfg.hubOnly) await garantirClient(cfg.clientId).catch(() => {});
        if (!cfg.habilitado) {
          setUsuario({ email: 'dev@local', nome: 'Modo sem autenticação', papel: 'admin', powerUser: true, telas: null });
          return;
        }
        /**
         * HUB_ONLY: só vale a sessão do HUBBI. Token do Google guardado de antes
         * cai direto na tela "Acesse pelo HUBBI" — o servidor recusaria de
         * qualquer forma (403 HUB_ONLY).
         */
        if (cfg.hubOnly && !ehSessaoHub(tokenAtual)) {
          limparSessao();
          return;
        }
        if (tokenAtual) {
          const me = await buscarMe();
          if (me) setUsuario(me);
        }
      } catch {
        setErro('Não foi possível falar com o servidor.');
      } finally {
        setCarregando(false);
      }
    })();
  }, []);

  const entrar = useCallback(async () => {
    if (config?.hubOnly) throw new Error('Acesse pelo HUBBI.');
    if (!config?.clientId) throw new Error('GOOGLE_CLIENT_ID não configurado no servidor.');
    await garantirClient(config.clientId);
    await pedirToken({ silencioso: false });
    const me = await buscarMe();
    if (!me) throw new Error('Sua conta não tem acesso a este dashboard.');
    setMotivoSaida(null);
    setUsuario(me);
    return me;
  }, [config]);

  const sair = useCallback(() => {
    limparSessao();
    setMotivoSaida(null);
    setUsuario(null);
    qc.clear();
  }, [qc]);

  const recarregarMe = useCallback(async () => {
    const me = await buscarMe();
    if (me) setUsuario(me);
    return me;
  }, []);

  const valor = useMemo(() => ({
    config, usuario, carregando, erro, token, entrar, sair, recarregarMe, motivoSaida,
    erroHub: getErroEntradaHub(),
    ehAdmin: usuario?.papel === 'admin',
    // Power user corre por fora da hierarquia: o catálogo de queries é atribuição
    // do DEV, não do admin — mas quem acumula os dois papéis continua enxergando.
    ehDev: !!usuario?.powerUser,
    escopo: usuario?.escopo || null,
    podeVer: (tela) => !usuario?.telas || usuario.telas.includes(tela) || usuario.papel === 'admin',
  }), [config, usuario, carregando, erro, token, entrar, sair, recarregarMe, motivoSaida]);

  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

/** 403 `{ code: 'HUB_ONLY' }`: o servidor só aceita quem vem do HUBBI. */
export async function ehRecusaHubOnly(res) {
  if (res.status !== 403) return false;
  const c = await res.clone().json().catch(() => null);
  return c?.code === 'HUB_ONLY';
}

async function buscarMe() {
  if (!tokenAtual) return null;
  const res = await fetch('/api/me', { headers: { Authorization: `Bearer ${tokenAtual}` } });
  if (await ehRecusaHubOnly(res)) {
    encerrarSessao('hub_only', '/api/me recusou: só pelo HUBBI');
    return null;
  }
  if (res.status === 401) {
    try {
      await renovarToken();
      const r2 = await fetch('/api/me', { headers: { Authorization: `Bearer ${tokenAtual}` } });
      if (r2.ok) return r2.json();
      encerrarSessao('expirada', `/api/me devolveu ${r2.status} mesmo após renovar`);
      return null;
    } catch (err) {
      encerrarSessao('expirada', `renovação falhou na carga inicial: ${err?.message || err}`);
      return null;
    }
  }
  if (!res.ok) return null;
  return res.json();
}

export function useSession() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useSession fora do SessionProvider');
  return ctx;
}
