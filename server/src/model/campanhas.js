/**
 * CAMPANHAS DE MARKETING — investimento em anúncio contra os leads que o anúncio
 * trouxe.
 *
 * Estado PRÓPRIO, como condomínios e leads: o fato aqui é um dia de veiculação de
 * anúncio ou um lead de anúncio, e nenhum dos dois é um contrato vendido.
 *
 * Fontes (todas no MariaDB que o dashboard já abre — ver sql/marketing.js):
 *   google        -> DB_Marketing.marketing_google_ads
 *   meta          -> DB_Marketing.marketing_meta_ads
 *   rastreamento  -> DB_Marketing.marketing_matrix_rastreamento (CSV importado)
 *   lotes         -> as importações desse CSV
 *   etiquetas     -> API_WebDeveloper.db_matrix_atendimento_analitico, só as
 *                    etiquetas de origem (Google, site, Melhor Plano)
 *   matrix        -> API_WebDeveloper.db_matrix, só os protocolos das duas acima
 *
 * O LEAD É UM PROTOCOLO, e vem de duas fontes:
 *   - do Meta, pelo RASTREAMENTO DE POSTS: o Meta registra o anúncio clicado, e o
 *     Matrix mostra isso num relatório que só sai em CSV;
 *   - das outras portas, pela ETIQUETA DE ORIGEM: o robô do Matrix etiqueta a
 *     conversa que começa com a mensagem pronta do botão do site, da landing page
 *     do Google ou do Melhor Plano (ver `origemDaEtiqueta`).
 *
 * Para o Meta a etiqueta não serve. Até out/2026 o lead do Meta era o atendimento
 * com tag de marketing, e a troca pelo rastreamento veio daqui. Em set/2026:
 *   - o rastreamento registrou 2.250 leads de anúncio;
 *   - só 819 tinham tag. A tag depende de a primeira mensagem bater com uma frase
 *     exata ("Vi seu anúncio EM Canoas" não aciona a regra que espera "DE"), e
 *     quem manda "Oi" nunca recebe;
 *   - 805 nem existem no `db_matrix`, porque só falaram com o robô — e os fluxos do
 *     n8n que alimentam a tabela não gravam atendimento sem atendente.
 *
 * O que NÃO dá para saber pelo rastreamento: a campanha. O relatório traz o
 * título do anúncio ("Contrate agora!"), que se repete entre campanhas e cidades,
 * e nenhum ID. Por isso os leads são agrupados por TÍTULO e por CIDADE, e o
 * investimento fica no nível da plataforma — sem ratear gasto por semelhança de
 * nome, que era a heurística da versão por tag. Quando o ID do anúncio vier, ele
 * entra como chave daqui.
 *
 * Outras decisões que continuam valendo:
 *
 * 1. `Leads_Manual = 453` era uma CONSTANTE digitada à mão no Power BI e
 *    alimentava seis medidas de destaque. Aqui o denominador é o lead, que muda
 *    com o filtro.
 *
 * 2. `Custo_Total_META` somava TUDO, inclusive as campanhas de vaga de emprego
 *    (R$ 202.517,74, 43,5% do gasto do Meta). Recrutamento não é captação de
 *    cliente: aqui é a família `vagas`, fora da conta por padrão.
 */
import {
  FAMILIAS_RECRUTAMENTO, FAMILIA_ROTULO, PLATAFORMAS,
  cidadeDe, identidadeDaCampanha, numeroBR, rotuloDaIdentidade,
} from './vocabulario.js';
import { chaveProtocolo } from './rastreamento.js';

export { FAMILIA_ROTULO, PLATAFORMAS };

/**
 * As classificações que contam como venda e como abandono, exatamente como no
 * relatório de origem. O `db_matrix` grava sem prefixo; o CSV do rastreamento
 * grava "STATUS ATENDIMENTO (0800) VENDAS - VENDA CONCLUÍDA" — ver
 * `classificacaoDe`.
 */
export const VENDA = 'VENDA CONCLUÍDA';
export const ABANDONO = 'FALTA DE CONTATO (SEM RETORNO CLIENTE)';

/**
 * O lead que não existe no `db_matrix`. Quase sempre é quem falou só com o robô;
 * pode também ser um atendimento ainda aberto, que o backup diário só grava
 * depois de finalizado.
 */
export const SEM_ATENDENTE = '(NÃO CHEGOU A ATENDENTE)';
export const SEM_CLASSIFICACAO = '(SEM CLASSIFICAÇÃO)';

const estado = {
  raw: { google: [], meta: [], rastreamento: [], lotes: [], etiquetas: [], matrix: [] },
  fontes: {},
  anuncios: [],      // um dia de veiculação, das duas plataformas
  campanhas: [],     // uma campanha de anúncio, agregada
  atendimentos: [],  // um lead (protocolo do rastreamento ou de uma etiqueta de origem)
  importacoes: [],   // as últimas importações do CSV
  dims: { plataformas: [], familias: [], cidades: [], anuncios: [], tipos: [], classificacoes: [], atendentes: [] },
  versao: 0,
  geradoEm: null,
  buildMs: null,
};

export const getEstadoCampanhas = () => estado;

/**
 * A tela abre assim que QUALQUER lado carregou, inclusive sem nenhum lead: antes
 * da primeira importação ela precisa abrir para mostrar o botão de importar.
 */
export const campanhasPronto = () => Boolean(estado.geradoEm);

export function setFonteCampanhas(nome, rows, meta = {}) {
  estado.raw[nome] = rows || [];
  estado.fontes[nome] = {
    updatedAt: new Date().toISOString(), rows: (rows || []).length, ms: meta.ms ?? null, error: null,
  };
}

/**
 * Situação de uma carga que não traz linhas para o modelo — hoje, a sincronização
 * do Meta pela API. Vai para `fontes`, que o indicador do topo da tela já lê:
 * falha de token aparece lá em vez de só no log do contêiner.
 */
export function registrarCargaCampanhas(nome, info) {
  estado.fontes[nome] = { ...info, updatedAt: new Date().toISOString(), error: null };
}

export function setFonteErroCampanhas(nome, err) {
  estado.fontes[nome] = {
    ...(estado.fontes[nome] || {}),
    error: String(err && err.message ? err.message : err),
    failedAt: new Date().toISOString(),
  };
}

const texto = (v) => (v == null ? '' : String(v).trim());
/** As datas chegam como 'YYYY-MM-DD HH:MM:SS'; só a data interessa aqui. */
const dia = (v) => texto(v).slice(0, 10) || null;

/**
 * A classificação em uma forma só.
 *
 * Vazio vem em TRÊS sabores no `db_matrix` (NULL, a string 'null' e ''), e o CSV
 * do rastreamento põe o prefixo da árvore antes do nome. Sem normalizar, a mesma
 * classificação aparece em duas fatias do gráfico.
 */
export const classificacaoDe = (v) => {
  const s = texto(v);
  if (!s || s.toLowerCase() === 'null') return null;
  return s.replace(/^STATUS ATENDIMENTO \(0800\) VENDAS\s*-\s*/i, '').trim().toUpperCase() || null;
};

/** `ativo_receptivo` grava 'Receptivo', 'Ativo' e também o número 1 (= receptivo). */
const ativoReceptivoDe = (v) => {
  const s = texto(v).toLowerCase();
  if (s === 'ativo') return 'Ativo';
  if (s === 'receptivo' || s === '1') return 'Receptivo';
  return s ? texto(v) : '(não informado)';
};

/**
 * O título do anúncio como rótulo.
 *
 * O emoji do começo às vezes chega como "?" (o Matrix perde o caractere) e às
 * vezes inteiro, então "? Quero falar no WhatsApp!" e "👉 Quero falar no
 * WhatsApp!" são o mesmo anúncio. Tudo que não é letra ou número no começo sai.
 */
export const tituloDe = (v) => texto(v)
  .replace(/^[^\p{L}\p{N}]+/u, '')
  .replace(/\s+/g, ' ')
  .trim() || '(sem título)';

const TIPO = { ad: 'Anúncio', post: 'Post impulsionado' };

/** Agrupa linhas pelo protocolo, na forma sem zero à esquerda do `db_matrix`. */
function porProtocolo(linhas) {
  const m = new Map();
  for (const r of linhas) {
    const k = chaveProtocolo(r.protocolo);
    if (!k) continue;
    const l = m.get(k);
    if (l) l.push(r); else m.set(k, [r]);
  }
  return m;
}

/**
 * O desfecho de um lead no Matrix, das linhas do `db_matrix` daquele protocolo.
 *
 * O `db_matrix` tem uma linha por TRECHO do atendimento (cada transferência abre
 * outro): venda em qualquer trecho conta como venda, e atendente e classificação
 * vêm do último trecho que as tem. `outraClassificacao` é a que a fonte do lead
 * trouxe, quando o Matrix não tem nenhuma.
 */
function desfechoNoMatrix(trechosDoProtocolo, outraClassificacao = null) {
  const doMatrix = (trechosDoProtocolo || []).slice().sort((a, b) => Number(a.codigo) - Number(b.codigo));
  const noMatrix = doMatrix.length > 0;
  const ultimo = (campo, f = texto) => {
    for (let i = doMatrix.length - 1; i >= 0; i -= 1) {
      const v = f(doMatrix[i][campo]);
      if (v) return v;
    }
    return null;
  };
  const vendeu = doMatrix.some((t) => classificacaoDe(t.classificacao) === VENDA);
  const classificacao = vendeu ? VENDA
    : ultimo('classificacao', classificacaoDe) || outraClassificacao || (noMatrix ? SEM_CLASSIFICACAO : SEM_ATENDENTE);
  return {
    noMatrix,
    trechos: doMatrix.length,
    classificacao,
    venda: classificacao === VENDA,
    abandono: classificacao === ABANDONO,
    atendente: ultimo('atendente') || (noMatrix ? '(sem atendente)' : SEM_ATENDENTE),
    servico: ultimo('servico') || null,
    ativoReceptivo: noMatrix ? ativoReceptivoDe(ultimo('ativo_receptivo')) : '(não informado)',
    cpf: ultimo('cpf') || '',
    atendimento: noMatrix ? dia(doMatrix[0].data_atendimento) : null,
    finalizacao: noMatrix ? dia(doMatrix[doMatrix.length - 1].data_finalizacao) : null,
    contatoNoMatrix: ultimo('contato'),
  };
}

/**
 * Os leads do Meta: o rastreamento agrupado por protocolo, com o desfecho do Matrix.
 *
 * O rastreamento tem uma linha por MENSAGEM que o cliente mandou dentro do
 * atendimento rastreado; o lead é o protocolo, e quem o define é a primeira.
 */
export function montarLeads(rastreamento, matrix) {
  const trechos = porProtocolo(matrix);
  const leads = [];
  for (const [k, msgs] of porProtocolo(rastreamento)) {
    msgs.sort((a, b) => texto(a.data_acesso).localeCompare(texto(b.data_acesso)) || Number(a.cod) - Number(b.cod));
    const primeira = msgs[0];
    const doCsv = msgs.map((m) => classificacaoDe(m.classificacao)).filter(Boolean).pop() || null;
    const { contatoNoMatrix, ...desfecho } = desfechoNoMatrix(trechos.get(k), doCsv);

    // a cidade que o anúncio ou o cliente nomeou — título primeiro, depois as mensagens
    const cidade = cidadeDe(primeira.titulo) || msgs.map((m) => cidadeDe(m.mensagem)).find(Boolean) || null;

    leads.push({
      protocolo: texto(primeira.protocolo),
      entrada: dia(primeira.data_acesso),
      entradaHora: texto(primeira.data_acesso),
      titulo: tituloDe(primeira.titulo),
      tipo: TIPO[texto(primeira.tipo).toLowerCase()] || texto(primeira.tipo) || '(não informado)',
      plataforma: 'meta',
      etiqueta: null,
      cidade,
      mensagem: texto(primeira.mensagem).slice(0, 300),
      mensagens: msgs.length,
      contato: texto(primeira.contato) || contatoNoMatrix,
      telefone: texto(primeira.telefone),
      ...desfecho,
    });
  }
  return leads;
}

const sem = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const NOME_DO_PLANO = { TOP: 'Plano Top', PREMIUM: 'Plano Premium', EXCLUSIVE: 'Plano Exclusive' };

/**
 * A porta de entrada que a etiqueta do Matrix diz, ou `null` se nenhuma das
 * etiquetas for de origem.
 *
 * A coluna traz várias etiquetas juntas, com `,` ou ` || ` entre elas e às vezes
 * aspas em volta de tudo. Entre as de origem vale a mais específica: o botão do
 * plano Top grava `..._PLANOS` e `..._PLANOS_TOP`, e o lead é do plano Top.
 *
 * Google vem antes das outras: se uma conversa tiver duas portas, a do anúncio
 * pago é a que explica o lead. O prefixo nunca foi estável (o documento das
 * etiquetas escreve "LANGINGPAGE"), então só `GOOGLE` decide.
 *
 * `MARKETING_CAMPANHA_GOOGLE_ADS` fica de fora: foi criada e usada uma única vez,
 * em 25/05/2026 (teste). Contada, ela esticava a cobertura do Google até maio, e
 * o custo por lead dividia seis meses de gasto por dois leads. A etiqueta de
 * verdade, a da landing page, nasceu em 08/12/2026.
 */
const GOOGLE_DE_TESTE = 'MARKETING_CAMPANHA_GOOGLE_ADS';

export function origemDaEtiqueta(tags) {
  const lista = sem(tags).replace(/"/g, '').split(/\s*\|\|\s*|\s*,\s*/).map((t) => t.trim()).filter(Boolean);
  const plano = (t) => NOME_DO_PLANO[t.match(/_(TOP|PREMIUM|EXCLUSIVE)$/)?.[1]] || null;

  // como no site, o robô grava a genérica e a do plano (`..._GOOGLEADS` e `..._GOOGLEADS_TOP`)
  const googles = lista.filter((t) => t.includes('GOOGLE') && t !== GOOGLE_DE_TESTE);
  const google = googles.find(plano) || googles[0];
  if (google) {
    const lp = /LAND|LANG/.test(google);
    const base = lp ? 'Landing page Google' : 'Google Ads';
    return {
      plataforma: 'google',
      titulo: plano(google) ? `${base} · ${plano(google)}` : base,
      tipo: lp ? 'Landing page' : 'Etiqueta do Matrix',
      etiqueta: google,
    };
  }
  const melhor = lista.find((t) => /MELHOR_?PLANO/.test(t));
  if (melhor) return { plataforma: 'melhor_plano', titulo: 'Melhor Plano', tipo: 'Comparador de planos', etiqueta: melhor };

  const site = lista.filter((t) => t.includes('SITE_ORGANICO'));
  if (site.length) {
    const especifica = site.find(plano) || site.find((t) => t.endsWith('_CONTRATAR')) || site[0];
    const titulo = plano(especifica) ? `Site · ${plano(especifica)}`
      : especifica.endsWith('_CONTRATAR') ? 'Site · Falar com consultor'
        : especifica.endsWith('_PLANOS') ? 'Site · Planos' : 'Site';
    return { plataforma: 'site', titulo, tipo: 'Botão do site', etiqueta: especifica };
  }
  return null;
}

/**
 * Os leads das etiquetas de origem: um por protocolo, com o desfecho do Matrix.
 *
 * O analítico tem uma linha por trecho e a etiqueta costuma estar só no primeiro;
 * a consulta já traz só as linhas etiquetadas. A entrada é a do primeiro trecho
 * etiquetado. Não há mensagem nem cidade: o analítico não guarda o texto, e a
 * etiqueta não diz a cidade.
 */
export function montarLeadsDeEtiqueta(etiquetas, matrix) {
  const trechos = porProtocolo(matrix);
  const leads = [];
  for (const [k, linhas] of porProtocolo(etiquetas)) {
    linhas.sort((a, b) => texto(a.entrada).localeCompare(texto(b.entrada)));
    const origem = origemDaEtiqueta(linhas.map((l) => l.tags).join(','));
    if (!origem) continue;
    const primeira = linhas[0];
    const { contatoNoMatrix, ...desfecho } = desfechoNoMatrix(trechos.get(k));
    leads.push({
      protocolo: texto(primeira.protocolo),
      entrada: dia(primeira.entrada),
      entradaHora: texto(primeira.entrada),
      titulo: origem.titulo,
      tipo: origem.tipo,
      plataforma: origem.plataforma,
      etiqueta: origem.etiqueta,
      cidade: null,
      mensagem: '',
      mensagens: null,
      contato: texto(primeira.contato) || contatoNoMatrix || '',
      telefone: texto(primeira.telefone),
      ...desfecho,
    });
  }
  return leads;
}

/**
 * Um protocolo é UM lead, mesmo que duas fontes o reclamem.
 *
 * Acontece: em out/2026, 2% dos leads do rastreamento começaram com a mensagem
 * pronta do botão do site — a pessoa tocou no anúncio do Meta e entrou depois por
 * outra porta, e o WhatsApp manteve o anúncio preso à conversa. A regra é o canal
 * pago antes do orgânico, e entre os pagos a porta que a mensagem declara:
 * Google > Meta > Melhor Plano > site. Quem perde fica em `outrasOrigens`, e
 * empresta o que só ela tem: a etiqueta não traz mensagem nem cidade, o
 * rastreamento traz.
 */
const PRIORIDADE = ['google', 'meta', 'melhor_plano', 'site'];

export function unirOrigens(...listas) {
  const m = new Map();
  for (const lead of listas.flat()) {
    const k = chaveProtocolo(lead.protocolo);
    const atual = m.get(k);
    if (!atual) { m.set(k, { ...lead, outrasOrigens: [] }); continue; }
    const [ganha, perde] = PRIORIDADE.indexOf(lead.plataforma) < PRIORIDADE.indexOf(atual.plataforma)
      ? [lead, atual] : [atual, lead];
    m.set(k, {
      ...ganha,
      mensagem: ganha.mensagem || perde.mensagem,
      mensagens: ganha.mensagens ?? perde.mensagens,
      cidade: ganha.cidade || perde.cidade,
      outrasOrigens: [...new Set([...atual.outrasOrigens, perde.plataforma])],
    });
  }
  return [...m.values()];
}

// ---------------------------------------------------------------------------
// CONSTRUÇÃO
// ---------------------------------------------------------------------------
export function construirCampanhas() {
  const t0 = Date.now();

  /**
   * Um dia de veiculação, das duas plataformas na mesma forma.
   *
   * Google e Meta medem coisas diferentes e isso NÃO é uniformizado à força:
   * o Google entrega clique, o Meta entrega resultado (conversa iniciada) e
   * alcance.
   */
  const anuncios = [];

  for (const r of estado.raw.google) {
    const nome = texto(r.campanha);
    if (!nome) continue;
    anuncios.push({
      plataforma: 'google',
      campanha: nome,
      campanhaId: texto(r.campanha_id),
      dia: dia(r.dia),
      identidade: identidadeDaCampanha(nome, 'google', texto(r.campanha_id)),
      // as colunas de dinheiro do Google são varchar em português — ver numeroBR
      investimento: numeroBR(r.custo_txt),
      impressoes: Number(r.impressoes) || 0,
      cliques: Number(r.cliques) || 0,
      resultados: 0,
      alcance: 0,
      conversoes: numeroBR(r.conversoes_txt),
      estado: texto(r.estado),
    });
  }

  for (const r of estado.raw.meta) {
    const nome = texto(r.campanha);
    if (!nome) continue;
    anuncios.push({
      plataforma: 'meta',
      campanha: nome,
      campanhaId: texto(r.campanha_id),
      dia: dia(r.dia),
      identidade: identidadeDaCampanha(nome, 'meta', texto(r.campanha_id)),
      investimento: Number(r.gasto) || 0,
      impressoes: Number(r.impressoes) || 0,
      cliques: 0,
      resultados: Number(r.resultados) || 0,
      alcance: Number(r.alcance) || 0,
      conversoes: 0,
      estado: texto(r.estado),
    });
  }

  const atendimentos = unirOrigens(
    montarLeads(estado.raw.rastreamento, estado.raw.matrix),
    montarLeadsDeEtiqueta(estado.raw.etiquetas, estado.raw.matrix),
  );

  // ---- campanhas de anúncio, agregadas
  const porCampanha = new Map();
  for (const a of anuncios) {
    const k = `${a.plataforma}|${a.campanhaId || a.campanha}`;
    let c = porCampanha.get(k);
    if (!c) {
      c = {
        plataforma: a.plataforma,
        campanha: a.campanha,
        campanhaId: a.campanhaId,
        identidade: a.identidade,
        rotulo: rotuloDaIdentidade(a.identidade),
        recrutamento: FAMILIAS_RECRUTAMENTO.has(a.identidade.familia),
        de: a.dia, ate: a.dia, dias: 0,
        investimento: 0, impressoes: 0, cliques: 0, resultados: 0, alcance: 0, conversoes: 0,
      };
      porCampanha.set(k, c);
    }
    c.dias += 1;
    if (a.dia && (!c.de || a.dia < c.de)) c.de = a.dia;
    if (a.dia && (!c.ate || a.dia > c.ate)) c.ate = a.dia;
    for (const m of ['investimento', 'impressoes', 'cliques', 'resultados', 'alcance', 'conversoes']) c[m] += a[m];
  }
  const campanhas = [...porCampanha.values()];

  const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));

  estado.anuncios = anuncios;
  estado.campanhas = campanhas;
  estado.atendimentos = atendimentos;
  estado.importacoes = estado.raw.lotes || [];
  estado.dims = {
    plataformas: uniq([...anuncios.map((a) => a.plataforma), ...atendimentos.map((a) => a.plataforma)]),
    familias: uniq(campanhas.map((c) => c.identidade.familia)),
    cidades: uniq([...campanhas.map((c) => c.identidade.cidade), ...atendimentos.map((a) => a.cidade)]),
    anuncios: uniq(atendimentos.map((a) => a.titulo)),
    tipos: uniq(atendimentos.map((a) => a.tipo)),
    classificacoes: uniq(atendimentos.map((a) => a.classificacao)),
    atendentes: uniq(atendimentos.map((a) => a.atendente)),
  };
  estado.versao += 1;
  estado.geradoEm = new Date().toISOString();
  estado.buildMs = Date.now() - t0;
  return estado;
}

// ---------------------------------------------------------------------------
// FILTROS
// ---------------------------------------------------------------------------
const asArray = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const arr = Array.isArray(v) ? v : String(v).split(',');
  const out = arr.map((s) => String(s).trim()).filter(Boolean);
  return out.length ? out : null;
};

/**
 * `incluirRecrutamento` começa DESLIGADO, e é a única opção desta tela que muda
 * um total por omissão — por isso ela aparece na barra, escrita.
 */
export function parseFiltrosCampanhas(q = {}) {
  return {
    de: q.cde || null,
    ate: q.cate || null,
    plataforma: asArray(q.cplat),
    familia: asArray(q.cfam),
    cidade: asArray(q.ccid),
    anuncio: asArray(q.canun),
    tipo: asArray(q.ctipo),
    classificacao: asArray(q.cclass),
    atendente: asArray(q.catend),
    busca: q.cbusca ? String(q.cbusca).trim().toUpperCase() : null,
    incluirRecrutamento: String(q.crec || '') === '1',
  };
}

const noPeriodo = (d, flt) => !d || ((!flt.de || d >= flt.de) && (!flt.ate || d <= flt.ate));

/** Campanhas de anúncio depois dos filtros — o período recorta o DIA veiculado. */
export function anunciosFiltrados(flt) {
  return estado.anuncios.filter((a) => {
    if (!noPeriodo(a.dia, flt)) return false;
    const id = a.identidade;
    if (flt.plataforma && !flt.plataforma.includes(id.plataforma)) return false;
    if (flt.familia && !flt.familia.includes(id.familia)) return false;
    if (flt.cidade && !flt.cidade.includes(id.cidade || '(todas)')) return false;
    if (!flt.incluirRecrutamento && FAMILIAS_RECRUTAMENTO.has(id.familia)) return false;
    return true;
  });
}

/**
 * Leads depois dos filtros — o período recorta a ENTRADA (o primeiro contato).
 *
 * O filtro de TIPO DE CAMPANHA (`familia`) não recorta lead: nem o rastreamento
 * nem a etiqueta dizem de qual campanha o lead veio. Fingir que recorta mostraria
 * o mesmo total com outro rótulo. A barra avisa isso.
 */
export function atendimentosFiltrados(flt) {
  return estado.atendimentos.filter((a) => {
    if (!noPeriodo(a.entrada, flt)) return false;
    if (flt.plataforma && !flt.plataforma.includes(a.plataforma)) return false;
    if (flt.cidade && !flt.cidade.includes(a.cidade || '(todas)')) return false;
    if (flt.anuncio && !flt.anuncio.includes(a.titulo)) return false;
    if (flt.tipo && !flt.tipo.includes(a.tipo)) return false;
    if (flt.classificacao && !flt.classificacao.includes(a.classificacao)) return false;
    if (flt.atendente && !flt.atendente.includes(a.atendente)) return false;
    if (flt.busca) {
      const alvo = `${a.contato} ${a.telefone} ${a.protocolo} ${a.cpf}`.toUpperCase();
      if (!alvo.includes(flt.busca)) return false;
    }
    return true;
  });
}

export function filtrosCampanhas() {
  return {
    ...estado.dims,
    familiasRotulo: FAMILIA_ROTULO,
    plataformasRotulo: PLATAFORMAS,
    recrutamento: [...FAMILIAS_RECRUTAMENTO],
  };
}
