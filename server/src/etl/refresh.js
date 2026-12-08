import { config } from '../config.js';
import { queryFile, queryFileLonga } from '../db/pg.js';
import { lerConjunto } from '../datahub.js';
import { construirSla, setFonteErroSla, setFonteSla } from '../model/slaBko.js';
import * as maria from '../db/maria.js';
import {
  COMERCIAL_METAS_SQL, GENERAL_COMMERCIAL_SQL, SENIOR_SQL, TEAMS_SQL,
} from '../sql/maria.js';
import {
  estadoMetasDeCidade, setMetasDeCidade, setMetasDeCidadeErro,
} from '../metas.js';
import { build, mergeSource, setSource, setSourceError } from '../model/store.js';
import {
  construirCondominios, setFonteCondominios, setFonteErroCondominios,
} from '../model/condominios.js';
import { construirLeads, setFonteErroLeads, setFonteLeads } from '../model/leads.js';
import {
  construirRelatorios, setFonteErroRelatorios, setFonteRelatorios,
} from '../model/relatorios.js';
import {
  construirCampanhas, registrarCargaCampanhas, setFonteCampanhas, setFonteErroCampanhas,
} from '../model/campanhas.js';
import {
  ETIQUETAS_SQL, GOOGLE_ADS_SQL, MATRIX_DOS_LEADS_SQL, META_ADS_SQL, RASTREAMENTO_LOTES_SQL,
  RASTREAMENTO_SQL,
} from '../sql/marketing.js';
import { garantirTabelas } from '../rastreamento.js';
import { atualizarClima } from '../clima.js';
import { metaConfigurado, sincronizarMeta } from '../metaAds.js';

/**
 * Sincroniza o Meta Ads pela Marketing API e, em seguida, relê a tabela para o
 * modelo de campanhas. Não é uma "fonte" do modelo: ela ESCREVE no MariaDB, e a
 * fonte `metaAds` continua lendo a tabela — a mesma que a carga manual usava.
 *
 * Falha da API (token revogado, limite de taxa) não derruba a tela: o modelo
 * segue com o que já está na tabela, e o erro aparece no indicador de fontes.
 */
let metaEmCurso = null;
export async function sincronizarMetaEAtualizar(periodo = {}) {
  if (!metaConfigurado()) return { pulado: 'Meta não configurado' };
  // a rodada automática que chega com outra em curso só espera por ela; um
  // período pedido à mão espera e depois roda o SEU período
  if (metaEmCurso) {
    if (!periodo.de && !periodo.ate) return metaEmCurso;
    await metaEmCurso.catch(() => {});
  }
  metaEmCurso = (async () => {
    try {
      const r = await sincronizarMeta(periodo);
      registrarCargaCampanhas('metaApi', { rows: r.linhas, ms: r.ms, de: r.de, ate: r.ate, novas: r.novas });
      console.log(`[meta] ${r.de} a ${r.ate}: ${r.linhas} linhas (${r.novas} novas) em ${r.ms}ms`);
      await refreshSource('metaAds');
      return r;
    } catch (err) {
      setFonteErroCampanhas('metaApi', err);
      console.error(`[meta] sincronização falhou: ${err.message}`);
      throw err;
    } finally {
      metaEmCurso = null;
    }
  })();
  return metaEmCurso;
}

/**
 * Seis cadências:
 *  - hot   : janela dos últimos N dias (consultas leves) -> vendas, ativações e
 *            primeiro pagamento ficam quase em tempo real
 *  - full  : recarga completa desde DATA_SINCE (corrige qualquer alteração
 *            retroativa)
 *  - dims  : equipes, RH e usuários
 *  - cond  : splitters de condomínio e a ocupação das portas (modelo próprio,
 *            em `model/condominios.js`)
 *  - crm   : leads e negociações (modelo próprio, em `model/leads.js`)
 *  - rel   : cesta de produtos, pesquisa de cancelamento, fila de instalação e base
 *            de clientes (modelo próprio, em `model/relatorios.js`)
 *  - clima : chuva por cidade, uma vez por dia, na Open-Meteo (em `clima.js`) —
 *            a única fonte que não é banco nosso
 */
function corte() {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - config.incrementalDays);
  const janela = d.toISOString().slice(0, 10);
  // a carga incremental não pode puxar mais histórico do que o recorte permite:
  // desde que o recorte virou configurável, ele pode ser mais estreito que 60 dias
  return janela < config.since ? config.since : janela;
}

const SOURCES = {
  // --- recarga completa ---
  base: { grupo: 'full', alvo: 'base', run: () => queryFile('base', [config.since]) },
  aloc: { grupo: 'full', alvo: 'aloc', run: () => queryFile('aloc', [config.since]) },
  pagto: { grupo: 'full', alvo: 'pagto', run: () => queryFile('pagto', [config.since]) },

  // --- janela incremental (rápida) ---
  baseInc: { grupo: 'hot', alvo: 'base', incremental: true, run: () => queryFile('base', [corte()]) },
  alocInc: { grupo: 'hot', alvo: 'aloc', incremental: true, run: () => queryFile('aloc', [corte()]) },
  pagtoInc: { grupo: 'hot', alvo: 'pagto', incremental: true, run: () => queryFile('pagto', [corte()]) },
  phone: { grupo: 'hot', alvo: 'phone', run: () => queryFile('phone', [config.phoneSince]) },

  // --- cadastros ---
  sellers: { grupo: 'dims', alvo: 'sellers', run: () => queryFile('sellers', []) },
  teams: { grupo: 'dims', alvo: 'teams', run: () => maria.query(TEAMS_SQL) },
  senior: { grupo: 'dims', alvo: 'senior', run: () => maria.query(SENIOR_SQL) },

  // --- condomínios (modelo próprio) ---
  // Sem recorte por data: a rede de splitters é um retrato do agora, e um
  // splitter instalado em 2019 continua valendo hoje. Recarga completa mesmo.
  splitters: { grupo: 'cond', destino: 'condominios', alvo: 'portas', run: () => queryFile('splitters', []) },
  ocupacao: { grupo: 'cond', destino: 'condominios', alvo: 'ocupacao', run: () => queryFile('splitter_ocupacao', []) },

  // --- CRM: leads e negociações (modelo próprio) ---
  leads: { grupo: 'crm', destino: 'leads', alvo: 'leads', run: () => queryFile('leads', [config.crmSince]) },
  negociacoes: { grupo: 'crm', destino: 'leads', alvo: 'negociacoes', run: () => queryFile('negotiations', [config.crmSince]) },

  // --- Relatórios Comercial (modelo próprio) ---
  cesta: { grupo: 'rel', destino: 'relatorios', alvo: 'cesta', run: () => queryFile('cesta', [config.relSince]) },
  cancelamento: { grupo: 'rel', destino: 'relatorios', alvo: 'cancelamento', run: () => queryFile('cancelamento', [config.relSince]) },
  contratosBase: { grupo: 'rel', destino: 'relatorios', alvo: 'base', run: () => queryFile('contratos_base', [config.relSince]) },
  // Sem recorte: fila em aberto é retrato do agora (ver o cabeçalho de backlog.sql).
  fila: { grupo: 'rel', destino: 'relatorios', alvo: 'backlog', run: () => queryFile('backlog', []) },
  // A ponte histórica do MariaDB, que só este modelo usa.
  ponte: { grupo: 'rel', destino: 'relatorios', alvo: 'ponte', run: () => maria.query(GENERAL_COMMERCIAL_SQL, [config.relSince]) },
  /**
   * A meta de ativacao por cidade e mes. Vive no grupo `rel` porque so o
   * Relatorio Diario a usa, e muda uma vez por mes -- nao ha pressa nenhuma.
   */
  metasCidade: { grupo: 'rel', destino: 'metas', alvo: 'metas', run: () => maria.query(COMERCIAL_METAS_SQL) },

  // --- SLA do BKO (modelo próprio) ---
  // Os dois conjuntos do Data Hub não tocam o Voalle, então não entram na fila de
  // vagas (`semVaga`): esperar por uma conexão que eles não usam só atrasaria a tela.
  slaTarefas: { grupo: 'bko', destino: 'slaBko', alvo: 'tarefas', semVaga: true, run: () => lerConjunto('umuvme-sls-bko') },
  slaCiclos: { grupo: 'bko', destino: 'slaBko', alvo: 'ciclos', semVaga: true, run: () => lerConjunto('umovme-ciclos-bko') },
  // A base do Elleven casa relatos por texto e leva ~3 min: timeout próprio de 10 min.
  slaVendas: { grupo: 'bko', destino: 'slaBko', alvo: 'vendas', run: () => queryFileLonga('sla_bko', [config.slaSince], 600000) },
  // Vendas Assistidas dos últimos ~45 dias: a cancelada tira o pedido aprovado do card
  // "Pendentes de cadastro agora" (ver o cabeçalho do .sql). Consulta leve, por tipo.
  slaVendasAssistidas: {
    grupo: 'bko', destino: 'slaBko', alvo: 'vendasAssistidas',
    run: () => queryFile('sla_bko_venda_assistida', [new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10)]),
  },

  /**
   * --- Campanhas de Marketing (modelo próprio) ---
   *
   * As três no MariaDB. Google e Meta vêm inteiras: são 762 e 2.177 linhas, e
   * recortá-las por data economizaria nada e esconderia o histórico de campanha
   * que rodou antes da janela.
   *
   * Os leads do Meta vêm do RASTREAMENTO DE POSTS importado do Matrix (tabela
   * nossa, ver src/rastreamento.js); os do Google, do site e do Melhor Plano vêm
   * das ETIQUETAS DE ORIGEM que o robô do Matrix aplica (ver ETIQUETAS_SQL). O
   * desfecho de todos vem do `db_matrix`, só dos protocolos dessas duas fontes.
   *
   * As três do rastreamento criam a tabela antes de ler: numa instalação nova a
   * tela abre vazia, pedindo a primeira importação, em vez de falhar.
   */
  googleAds: { grupo: 'mkt', destino: 'campanhas', alvo: 'google', run: () => maria.query(GOOGLE_ADS_SQL) },
  metaAds: { grupo: 'mkt', destino: 'campanhas', alvo: 'meta', run: () => maria.query(META_ADS_SQL) },
  rastreamento: {
    grupo: 'mkt', destino: 'campanhas', alvo: 'rastreamento',
    run: async () => { await garantirTabelas(); return maria.query(RASTREAMENTO_SQL); },
  },
  rastreamentoLotes: {
    grupo: 'mkt', destino: 'campanhas', alvo: 'lotes',
    run: async () => { await garantirTabelas(); return maria.query(RASTREAMENTO_LOTES_SQL); },
  },
  etiquetasCampanhas: {
    grupo: 'mkt', destino: 'campanhas', alvo: 'etiquetas',
    run: () => maria.query(ETIQUETAS_SQL, [config.since]),
  },
  matrixCampanhas: {
    grupo: 'mkt', destino: 'campanhas', alvo: 'matrix',
    run: async () => {
      await garantirTabelas();
      return maria.query(MATRIX_DOS_LEADS_SQL, [config.since, config.since]);
    },
  },
};

const rodando = new Map();
const rebuildTimers = {};

/**
 * Quantas fontes podem estar em execução ao mesmo tempo.
 *
 * POR QUE ISSO EXISTE. O pool do Voalle tem 5 conexões. Com quatro relatórios
 * replicados, a carga inicial passou a ter 13 consultas, e disparar as 13 de uma vez
 * quebrou de duas maneiras ao mesmo tempo: as que ficaram na fila estouraram o tempo
 * de espera por conexão (`timeout exceeded when trying to connect`), e as que
 * conseguiram conexão passaram a competir por I/O no banco e estouraram o
 * `statement_timeout` — a consulta de ativações, que sozinha leva 31 s, passou de
 * 130 s. Resultado: seis fontes falhando por carga.
 *
 * Aumentar os timeouts de novo só empurraria o problema; o gargalo é o banco de
 * produção, que é compartilhado. Limitar a três consultas simultâneas usa bem o pool,
 * deixa folga para o teste de consulta da tela de configurações, e ainda protege os
 * ciclos agendados — `full` (30 min) e `rel` (15 min) coincidem de hora em hora.
 */
const LIMITE_SIMULTANEO = Math.max(1, config.voalle.max - 2);
let emExecucao = 0;
const fila = [];

function liberar() {
  emExecucao -= 1;
  const proximo = fila.shift();
  if (proximo) proximo();
}

/** Espera uma vaga. Devolve a função que libera — sempre chamada em `finally`. */
function vaga() {
  if (emExecucao < LIMITE_SIMULTANEO) {
    emExecucao += 1;
    return Promise.resolve(liberar);
  }
  return new Promise((resolve) => {
    fila.push(() => {
      emExecucao += 1;
      resolve(liberar);
    });
  });
}

/**
 * Para onde vai o resultado de cada fonte. São QUATRO modelos em memória —
 * comercial, condomínios, leads e relatórios — e o `destino` diz qual deles recebe as
 * linhas e qual precisa ser reconstruído. Os três primeiros são independentes; o de
 * relatórios lê os contratos do comercial, e por isso está em `REBUILD_JUNTO`.
 */
const DESTINOS = {
  comercial: {
    set: setSource,
    merge: mergeSource,
    erro: setSourceError,
    construir: build,
    resumo: (s) => `${s.facts.length} contratos · ${s.sellersByName.size} vendedores no RH · ${s.teamsByName.size} em equipes`,
  },
  condominios: {
    set: setFonteCondominios,
    erro: setFonteErroCondominios,
    construir: construirCondominios,
    resumo: (s) => `${s.fatos.length} portas em ${s.splitters.length} splitters · ${s.dims.condominios.length} condomínios`,
  },
  leads: {
    set: setFonteLeads,
    erro: setFonteErroLeads,
    construir: construirLeads,
    resumo: (s) => `${s.leads.length} leads · ${s.negociacoes.length} negociações · ${s.vendedores.length} vendedores`,
  },
  slaBko: {
    set: setFonteSla,
    erro: setFonteErroSla,
    construir: construirSla,
    resumo: (s) => `${s.vendas.length} vendas · ${s.tarefas.length} tarefas uMov · ${s.ciclos.length} ciclos`,
  },
  /**
   * As metas nao formam um modelo: sao uma tabela de apoio que o Relatorio
   * Diario consulta. Por isso `construir` nao faz nada -- `set` ja indexa.
   */
  metas: {
    set: (_alvo, rows) => setMetasDeCidade(rows),
    erro: (_alvo, err) => setMetasDeCidadeErro(err),
    construir: () => estadoMetasDeCidade(),
    resumo: (s) => `metas de ativação: ${s.cidades} cidades em ${s.meses} mês(es)`,
  },
  campanhas: {
    set: setFonteCampanhas,
    erro: setFonteErroCampanhas,
    construir: construirCampanhas,
    resumo: (s) => `${s.campanhas.length} campanhas · ${s.anuncios.length} dias de veiculação · ${s.atendimentos.length} leads de anúncio`,
  },
  relatorios: {
    set: setFonteRelatorios,
    erro: setFonteErroRelatorios,
    construir: construirRelatorios,
    resumo: (s) => `${s.fatos.length} contratos · ${s.cesta.length} itens de cesta · ${s.pesquisa.length} respostas · ${s.fila.length} na fila · ${s.base.length} na base`,
  },
};

/**
 * Modelos que precisam ser reconstruídos junto de outro. O de relatórios lê os
 * contratos do modelo comercial, então uma carga de vendas que não o reconstruísse
 * deixaria as telas de Relatórios com a base da carga anterior.
 */
const REBUILD_JUNTO = { comercial: ['relatorios'] };

const destinoDe = (src) => DESTINOS[src.destino || 'comercial'];

/**
 * Assinatura do recorte em vigor. Uma consulta de carga completa leva dezenas de
 * segundos; se o recorte mudar nesse meio-tempo, o resultado que chega é de outro
 * recorte e não pode entrar no cache — antes disso, a consulta velha terminava
 * depois da nova e sobrescrevia tudo, com a tela informando sucesso.
 */
const assinaturaJanela = () => `${config.since}|${config.phoneSince}|${config.crmSince}|${config.relSince}`;

/**
 * Quais modelos recebem recorte de data por parâmetro. Só para estes vale
 * descartar um resultado que chegou depois de o admin mexer na janela — o de
 * condomínios não tem recorte nenhum, e descartar a carga dele por causa disso
 * seria refazer 60 s de consulta por nada.
 */
const SENSIVEL_A_JANELA = new Set(['comercial', 'leads', 'relatorios']);

function agendarRebuild(chave) {
  if (rebuildTimers[chave]) return;
  rebuildTimers[chave] = setTimeout(() => {
    rebuildTimers[chave] = null;
    const destino = DESTINOS[chave];
    try {
      const s = destino.construir();
      console.log(`[etl] modelo ${chave} reconstruído: ${destino.resumo(s)} (${s.buildMs}ms, v${s.version ?? s.versao})`);
      for (const dependente of REBUILD_JUNTO[chave] || []) agendarRebuild(dependente);
    } catch (err) {
      console.error(`[etl] falha ao reconstruir o modelo ${chave}:`, err);
    }
  }, 250);
}

/** Uma passada na fonte. Devolve true se o resultado foi descartado e precisa refazer. */
async function executar(nome, src) {
  const chave = src.destino || 'comercial';
  const destino = destinoDe(src);
  const janela = assinaturaJanela();
  const soltar = src.semVaga ? () => {} : await vaga();
  try {
    const { rows, ms } = await src.run();
    if (SENSIVEL_A_JANELA.has(chave) && assinaturaJanela() !== janela) {
      console.log(`[etl] ${nome}: resultado descartado — o recorte mudou durante a consulta`);
      return true;
    }
    if (src.incremental) {
      destino.merge(src.alvo, rows, { ms, cutoff: corte() });
      console.log(`[etl] ${nome}: +${rows.length} linhas (janela ${config.incrementalDays}d) em ${ms}ms`);
    } else {
      destino.set(src.alvo, rows, { ms });
      console.log(`[etl] ${nome}: ${rows.length} linhas em ${ms}ms`);
    }
    agendarRebuild(chave);
    return false;
  } catch (err) {
    destino.erro(src.alvo, err);
    console.error(`[etl] ${nome} falhou:`, err.message);
    return false;
  } finally {
    soltar();
  }
}

/**
 * Quem pede uma fonte que já está em execução passa a ESPERAR a que está rodando,
 * em vez de receber um retorno imediato como se tivesse recarregado. Sem isso, uma
 * troca de recorte durante uma carga longa respondia "concluído" na hora e o cache
 * acabava com os dados do recorte anterior.
 */
export async function refreshSource(nome) {
  const src = SOURCES[nome];
  if (!src) return;
  const emCurso = rodando.get(nome);
  if (emCurso) return emCurso;

  const promessa = (async () => {
    // no máximo 3 voltas: protege contra alterações em sequência virarem laço
    for (let volta = 0; volta < 3; volta += 1) {
      if (!await executar(nome, src)) return;
    }
    console.warn(`[etl] ${nome}: recorte mudou 3 vezes seguidas, desistindo desta rodada`);
  })();

  rodando.set(nome, promessa);
  try {
    await promessa;
  } finally {
    rodando.delete(nome);
  }
}

export async function refreshGroup(grupo) {
  const nomes = Object.keys(SOURCES).filter((n) => SOURCES[n].grupo === grupo);
  await Promise.all(nomes.map(refreshSource));
}

/**
 * Carga inicial: completa + cadastros + condomínios + CRM.
 *
 * `dims` primeiro e sozinho: o modelo de leads lê a equipe do vendedor de
 * `teamsByName`, que é construído por ele. Rodando em paralelo, a primeira
 * montagem dos leads sairia sem equipe nenhuma e só se corrigiria no ciclo
 * seguinte — quinze minutos de tela com o filtro de equipe vazio.
 */
export async function refreshAll() {
  if (config.etlGrupos.length) {
    console.log(`[etl] ETL_GRUPOS=${config.etlGrupos.join(',')} — os demais grupos não carregam neste processo`);
  }
  if (grupoAtivo('dims')) await refreshGroup('dims');
  // sem await: a tela abre com a tabela como está, e o Meta da API entra quando chegar
  if (grupoAtivo('mkt')) sincronizarMetaEAtualizar().catch(() => {});
  await Promise.all([
    grupoAtivo('full') ? refreshGroup('full') : null,
    grupoAtivo('hot') ? refreshSource('phone') : null,
    grupoAtivo('cond') ? refreshGroup('cond') : null,
    grupoAtivo('crm') ? refreshGroup('crm') : null,
    grupoAtivo('rel') ? refreshGroup('rel') : null,
    grupoAtivo('mkt') ? refreshGroup('mkt') : null,
    grupoAtivo('clima') ? atualizarClima() : null,
    grupoAtivo('bko') ? refreshGroup('bko') : null,
  ]);
}

/** Grupo liberado por ETL_GRUPOS? Sem a variável, todos estão (produção). */
export function grupoAtivo(grupo) {
  return !config.etlGrupos.length || config.etlGrupos.includes(grupo);
}

export function startScheduler() {
  const grupos = {
    hot: config.refresh.hot,
    full: config.refresh.full,
    dims: config.refresh.dims,
    cond: config.refresh.cond,
    crm: config.refresh.crm,
    rel: config.refresh.rel,
    bko: config.refresh.bko,
    mkt: config.refresh.mkt,
  };
  // O clima não é banco nosso: uma busca por dia, e só. Ver src/clima.js.
  if (config.refresh.clima > 0 && grupoAtivo('clima')) {
    const tc = setInterval(() => {
      atualizarClima().catch((err) => console.error(`[clima] ${err.message}`));
    }, config.refresh.clima);
    tc.unref?.();
    console.log(`[etl] clima verifica a cada ${Math.round(config.refresh.clima / 1000)}s`);
  }

  // Meta Ads: chamada externa com limite de taxa — cadência própria, longe dos 15 min do grupo
  if (config.refresh.meta > 0 && grupoAtivo('mkt') && metaConfigurado()) {
    const tm = setInterval(() => { sincronizarMetaEAtualizar().catch(() => {}); }, config.refresh.meta);
    tm.unref?.();
    console.log(`[etl] Meta Ads sincroniza a cada ${Math.round(config.refresh.meta / 1000)}s (últimos ${config.meta.dias} dias)`);
  }

  for (const [grupo, intervalo] of Object.entries(grupos)) {
    if (!intervalo || intervalo <= 0 || !grupoAtivo(grupo)) continue;
    const t = setInterval(() => {
      refreshGroup(grupo).catch((err) => console.error(`[etl] grupo ${grupo}:`, err.message));
    }, intervalo);
    t.unref?.();
    console.log(`[etl] grupo "${grupo}" atualiza a cada ${Math.round(intervalo / 1000)}s`);
  }
}
