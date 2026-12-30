/**
 * Equivalentes em JS das medidas DAX do modelo "COM - Gestão Comercial".
 * Cada projeção (vendas / ativos / pagantes) usa a SUA data, exatamente como
 * os relacionamentos do Power BI com a tabela calendar.
 */
import { dayWeight } from './holidays.js';
import { getState } from './store.js';
import {
  addDays, diffDays, endOfMonth, intervaloDePeriodo, monthKey, startOfNextMonth,
  tempoContrato, today,
} from './dates.js';

export const DATE_FIELD = {
  vendas: 'dtVenda',
  ativos: 'dtAtiv',
  pagantes: 'dtPagto',
};

const asArray = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const arr = Array.isArray(v) ? v : String(v).split(',');
  const out = arr.map((s) => String(s).trim()).filter(Boolean);
  return out.length ? out : null;
};

/**
 * Valor que nenhum registro possui, usado quando o escopo da pessoa não permite
 * nada do que ela pediu. Existe porque `asArray('')` devolve null, e null aqui
 * significa "sem filtro": um escopo vazio escrito como string vazia abriria a
 * base inteira em vez de fechá-la. Falhar fechado tem que ser explícito.
 */
export const EQUIPE_INEXISTENTE = '__sem-acesso__';

/**
 * Cruza as equipes PEDIDAS com as que o escopo da pessoa PERMITE.
 *
 * É a regra de `aplicarEscopo` (auth/middleware.js) para as telas que não leem o
 * `equipe` da query comercial — os Relatórios Comercial têm um campo de equipe por
 * aba (`requipe`, `vequipe`…) e o SLA BKO não tem nenhum. Lá o escopo chega pelo
 * `req.usuario` e cada leitor de filtros chama esta função.
 *
 *   sem escopo .............. o que foi pedido (vazio = todas)
 *   escopo, nada pedido ..... todas as permitidas
 *   escopo, pedido dentro ... o pedido
 *   escopo, pedido fora ..... [EQUIPE_INEXISTENTE] — vazio, não "tudo que pode"
 */
export function equipesNoEscopo(pedido = [], permitido = null) {
  const lista = pedido || [];
  if (!permitido?.length) return lista;
  if (!lista.length) return [...permitido];
  const dentro = lista.filter((e) => permitido.includes(e));
  return dentro.length ? dentro : [EQUIPE_INEXISTENTE];
}

export function parseFilters(q = {}) {
  return {
    de: q.de || null,
    ate: q.ate || null,
    vendedor: asArray(q.vendedor),
    equipe: asArray(q.equipe),
    tecnologia: asArray(q.tecnologia),
    situacao: asArray(q.situacao),
    cidade: asArray(q.cidade),
    canal: asArray(q.canal),
    cliente: q.cliente ? String(q.cliente).trim().toUpperCase() : null,
    vendedorAtivo: q.vendedorAtivo || null, // 'TRUE' | 'FALSE'

    /**
     * Filtros de PÁGINA, e não do modelo: `matchDims` não os aplica, quem aplica é o
     * painel dono do visual — `motivo` e `tipo` em `painelCanceladas`, `plano` em
     * `painelPrimeiroPagamento`.
     *
     * Ficam de fora do `matchDims` por três razões diferentes:
     *
     * - `motivo` não é campo: é o rótulo que o classificador de motivo deriva por
     *   votação sobre a lista inteira, então não existe comparação linha a linha.
     * - `plano` só existe no fato que teve primeiro pagamento. Aplicado no modelo, ele
     *   viraria um filtro escondido de "contratos que já pagaram" nas telas de venda.
     * - `tipo` existe em todo fato, mas o visual dele vive numa página só, e o Power BI
     *   também recorta a PÁGINA no clique, não o relatório.
     *
     * O nome vem sem prefixo porque nenhuma outra tela tem campo com esse nome — se um
     * dia tiver, o prefixo entra aqui, como em `rcidade`/`lcidade`.
     */
    motivo: asArray(q.motivo),
    tipo: asArray(q.tipo),
    plano: asArray(q.plano),

    /**
     * Período sobre a DATA DO CANCELAMENTO — o segundo período de Vendas Canceladas.
     *
     * Aquela tela tinha um período só, o da data da venda, e ele responde "das vendas
     * feitas em agosto, quantas se perderam". A pergunta que faltava é a outra metade:
     * "quantos contratos foram cancelados em agosto" — que inclui a venda de março
     * cancelada agora, e é a que se usa para acompanhar o cancelamento mês a mês.
     *
     * Campo de PÁGINA, e não `de`/`ate` trocados: as duas datas são independentes e se
     * cruzam. Também não entra no `matchDims` — `dtCancelado` só existe no contrato
     * cancelado, então aplicá-lo no modelo viraria um filtro escondido de "cancelados"
     * em Vendas, Ativações e no resto.
     *
     * ATENÇÃO à janela de dados: a carga recorta por data de CRIAÇÃO do contrato
     * (`base.sql`), então o contrato criado antes da janela e cancelado dentro dela não
     * está em memória para ser encontrado. `painelCanceladas` devolve `janela` para a
     * tela poder dizer isso.
     */
    cancDe: q.cancDe ? String(q.cancDe).trim() : null,
    cancAte: q.cancAte ? String(q.cancAte).trim() : null,

    /**
     * Recorte de período vindo do CLIQUE numa coluna do gráfico — a chave do período,
     * já virada intervalo.
     *
     * Campo próprio, e não `de`/`ate` reescritos: o slicer da barra continua dizendo
     * "Este ano" enquanto o clique recorta agosto, e apagar o chip devolve o ano
     * inteiro. Sobrescrever `de`/`ate` perderia o período que a pessoa escolheu e não
     * haveria como voltar a ele.
     *
     * Os dois se CRUZAM em `rows`: o clique estreita o período, nunca o alarga.
     */
    zoom: intervaloDePeriodo(q.zoom),
  };
}

function matchDims(f, flt) {
  if (flt.vendedor && !flt.vendedor.includes(f.vendedor)) return false;
  if (flt.equipe && !flt.equipe.includes(f.equipe)) return false;
  if (flt.tecnologia && !flt.tecnologia.includes(f.tecnologia)) return false;
  if (flt.situacao && !flt.situacao.includes(f.situacao)) return false;
  if (flt.cidade && !flt.cidade.includes(f.cidade)) return false;
  if (flt.canal && !flt.canal.includes(f.canal)) return false;
  if (flt.vendedorAtivo && String(f.vendedorAtivo).toUpperCase() !== flt.vendedorAtivo.toUpperCase()) return false;
  if (flt.cliente && !f.cliente.toUpperCase().includes(flt.cliente)) return false;
  return true;
}

/**
 * O mesmo filtro, aplicado à PESSOA em vez de ao fato.
 *
 * `vendedor`, `equipe`, `situacao` (o seletor que a tela chama de "Canal") e o
 * marcador de ativo vêm da Comercial_Teams: descrevem o vendedor, não a venda. As
 * telas que montam a lista a partir da dimensão de vendedores — Rampagem,
 * Premiações, a previsão de novatos — precisam aplicá-los à LISTA, e não só aos
 * fatos.
 *
 * Sem isso o filtro mente por omissão: "Canal: Interno" zera as vendas do externo
 * mas mantém a linha dele na tabela, e a tela mostra, em dez linhas zeradas, gente
 * que o filtro dizia ter tirado. Com escopo de equipe (Configurações → Acesso) era
 * pior: a lista trazia o nome de vendedores de equipes que a pessoa não pode ver.
 *
 * `tecnologia`, `cidade` e `canal` (Canal Voalle) ficam de fora de propósito — são
 * atributos da VENDA. Pessoa não tem tecnologia; deduzir uma a partir das vendas
 * faria o novato que ainda não vendeu sumir justamente da tela que existe para
 * mostrá-lo.
 */
export function matchVendedor(nome, flt, team) {
  const t = team || getState().teamsByName.get(nome);
  if (flt.vendedor && !flt.vendedor.includes(nome)) return false;
  if (flt.equipe && !flt.equipe.includes(t?.equipe || '')) return false;
  if (flt.situacao && !flt.situacao.includes(t?.situacao || '')) return false;
  if (flt.vendedorAtivo
    && String(t?.ativo ?? null).toUpperCase() !== flt.vendedorAtivo.toUpperCase()) return false;
  return true;
}

/**
 * Cópia do filtro sem UM campo.
 *
 * É a base do cross-highlight: o visual que MOSTRA um campo não pode ser calculado
 * com o filtro daquele campo aplicado, senão ele colapsa na categoria clicada. O
 * gráfico de cidades continua mostrando todas as cidades — recortadas por vendedor,
 * por tecnologia e pelo período, só não por cidade.
 */
export const semCampo = (flt, campo) => (flt[campo] ? { ...flt, [campo]: null } : flt);

/** `semCampo` para mais de um campo — o gráfico de tecnologia por mês ignora os dois. */
export const semCampos = (flt, ...campos) => campos.reduce((f, c) => semCampo(f, c), flt);

/**
 * Linhas de um dataset ignorando um campo do filtro.
 *
 * `jaFiltrada` é a lista com o filtro CHEIO, que o painel já calculou. Quando o campo
 * não está filtrado as duas listas são idênticas, então devolvemos a que já existe: a
 * varredura extra só acontece quando há clique naquela dimensão. É isso que segura o
 * custo do cross-highlight em uma varredura por dimensão CLICADA, e não uma por visual
 * da tela — sem filtro nenhum, a tela custa exatamente o que custava antes.
 */
export function rowsExceto(dataset, flt, campos, jaFiltrada) {
  const lista = Array.isArray(campos) ? campos : [campos];
  if (!lista.some((c) => flt[c])) return jaFiltrada;
  return rows(dataset, semCampos(flt, ...lista));
}

/**
 * Linhas de um dataset (vendas/ativos/pagantes) já filtradas.
 *
 * `ativos` é o único que soma os corporativos (B2B); nas telas deste modelo eles não são
 * venda. Quem mede ativação contra META precisa tirá-los, como `premiacoes` faz — a meta
 * é só do B2C.
 */
export function rows(dataset, flt) {
  const field = DATE_FIELD[dataset];
  const { de, ate, zoom } = flt;
  // o clique na coluna cruza com o período do slicer, nunca o substitui
  const zDe = zoom ? zoom.de : null;
  const zAte = zoom ? zoom.ate : null;
  const out = [];
  const { facts, corporativos } = getState();
  const linhas = dataset === 'ativos' && corporativos.length ? facts.concat(corporativos) : facts;
  for (const f of linhas) {
    const d = f[field];
    if (!d) continue;
    if (de && d < de) continue;
    if (ate && d > ate) continue;
    if (zDe && d < zDe) continue;
    if (zAte && d > zAte) continue;
    if (!matchDims(f, flt)) continue;
    out.push(f);
  }
  return out;
}

/**
 * MEDIA VENDAS / MEDIA ATIVOS: registros por dia útil.
 *
 * DIVISOR — soma dos pesos dos dias (`dayWeight`): domingo e feriado valem 0,
 * sábado 0,5, segunda a sexta 1. Entram apenas os dias que aparecem nos dados,
 * como o `VALUES()` do DAX: quem não trabalhou num dia não é dividido por ele —
 * é o que mantém a média por vendedor comparável entre quem entrou no meio do mês
 * e quem estava lá desde o dia 1.
 *
 * DIVIDENDO — a contagem CHEIA, sem peso nenhum.
 *
 * POR QUE O DIVIDENDO NÃO É PONDERADO — e por que aqui divergimos do Power BI.
 * O DAX de origem multiplicava os DOIS lados:
 *
 *     DIVIDE( SUMX(Dias, Qtd × Peso), SUMX(Dias, Peso) )
 *
 * O efeito era descontar a produção, não só o expediente: as vendas de sábado
 * entravam pela metade, e uma venda feita em domingo ou feriado era multiplicada
 * por zero — sumia da média enquanto continuava contada no total exibido ao lado.
 * Em abril/2026 foram 107 vendas assim, 2,8% do mês. Total e média nunca fechavam
 * entre si, e a média saía de 3% a 6% abaixo todo mês.
 *
 * A regra do comercial é sobre o DIVISOR: sábado é meio expediente. O que se
 * vendeu nele é venda inteira, e venda em feriado também é venda. Agora
 * `media × Σpeso` reproduz o total, que é a única leitura que fecha.
 *
 * Divergência deliberada, a pedido do comercial em 02/09/2026 — o README, em
 * "A média por dia útil", registra os números dos dois lados.
 *
 * Recorte sem nenhum dia de peso (alguém filtrou só um domingo) devolve 0, como
 * já devolvia antes: não existe média por dia útil onde não há dia útil.
 */
export function mediaPorDiaUtil(list, field) {
  const porDia = new Map();
  for (const f of list) {
    const d = f[field];
    if (!d) continue;
    porDia.set(d, (porDia.get(d) || 0) + 1);
  }
  let total = 0;
  let diasUteis = 0;
  for (const [d, qtd] of porDia) {
    total += qtd;
    diasUteis += dayWeight(d);
  }
  return diasUteis > 0 ? total / diasUteis : 0;
}

export function soma(list, field = 'valor') {
  let t = 0;
  for (const f of list) t += Number(f[field]) || 0;
  return t;
}

/** Agrupamento genérico por chave, devolvendo [{ key, valor, ... }] ordenado. */
export function groupCount(list, keyFn, {
  limit = null, sortBy = 'valor', desc = true, garantir = null,
} = {}) {
  const map = new Map();
  for (const f of list) {
    const k = keyFn(f);
    if (k === null || k === undefined || k === '') continue;
    map.set(k, (map.get(k) || 0) + 1);
  }
  let out = [...map].map(([key, valor]) => ({ key, valor }));
  out.sort((a, b) => (desc ? b[sortBy] - a[sortBy] : a[sortBy] - b[sortBy]) || String(a.key).localeCompare(String(b.key), 'pt-BR'));
  if (limit) {
    const cabeca = out.slice(0, limit);
    /**
     * `garantir` fixa na lista os valores que estão CLICADOS, mesmo fora do topo N.
     * Sem isso, clicar numa cidade que ocupa a 18ª posição a tirava de um gráfico de
     * 15 barras: a tela ficava filtrada por algo que não aparecia em lugar nenhum, e
     * a única pista era o chip. Valor clicado que existe na lista sempre aparece.
     */
    if (garantir && garantir.length) {
      const dentro = new Set(cabeca.map((o) => String(o.key)));
      for (const g of garantir) {
        if (dentro.has(String(g))) continue;
        const achado = out.find((o) => String(o.key) === String(g));
        if (achado) cabeca.push(achado);
      }
    }
    out = cabeca;
  }
  return out;
}

/** Série mensal de um dataset. */
export function serieMensal(list, field) {
  const map = new Map();
  for (const f of list) {
    const k = monthKey(f[field]);
    if (!k) continue;
    const cur = map.get(k) || { mes: k, qtd: 0, valor: 0 };
    cur.qtd += 1;
    cur.valor += Number(f.valor) || 0;
    map.set(k, cur);
  }
  return [...map.values()].sort((a, b) => a.mes.localeCompare(b.mes));
}

/**
 * Série por mês ou por dia — o eixo dos gráficos de coluna.
 * Devolve sempre { periodo, qtd, valor } para o front tratar igual.
 */
export function serie(list, field, granularidade = 'mes') {
  const porDia = granularidade === 'dia';
  const map = new Map();
  for (const f of list) {
    const d = f[field];
    if (!d) continue;
    const k = porDia ? d : monthKey(d);
    const cur = map.get(k) || { periodo: k, qtd: 0, valor: 0 };
    cur.qtd += 1;
    cur.valor += Number(f.valor) || 0;
    map.set(k, cur);
  }
  return [...map.values()].sort((a, b) => a.periodo.localeCompare(b.periodo));
}

/** Lê ?g=dia|mes (padrão: mês). */
export function parseGranularidade(q = {}) {
  return q.g === 'dia' ? 'dia' : 'mes';
}

/** Série diária de um dataset. */
export function serieDiaria(list, field) {
  const map = new Map();
  for (const f of list) {
    const d = f[field];
    if (!d) continue;
    const cur = map.get(d) || { dia: d, qtd: 0, valor: 0 };
    cur.qtd += 1;
    cur.valor += Number(f.valor) || 0;
    map.set(d, cur);
  }
  return [...map.values()].sort((a, b) => a.dia.localeCompare(b.dia));
}

/** Série diária empilhada por tecnologia (gráfico "TOTAL DE VENDAS / DIA"). */
export function serieDiariaPorTecnologia(list, field, destacar = null) {
  const map = new Map();
  for (const f of list) {
    const d = f[field];
    if (!d) continue;
    const cur = map.get(d) || { dia: d, FIBRA: 0, 'RÁDIO': 0, TELEFONIA: 0, total: 0 };
    const tec = f.tecnologia in cur ? f.tecnologia : 'FIBRA';
    cur[tec] += 1;
    // mesma regra do `seriePorTecnologia`: o rótulo do topo acompanha a seleção
    if (!destacar || !destacar.length || destacar.includes(tec)) cur.total += 1;
    map.set(d, cur);
  }
  return [...map.values()].sort((a, b) => a.dia.localeCompare(b.dia));
}

/**
 * Série por período com as colunas separadas por tecnologia.
 *
 * Existe por causa da divergência com o Power BI nas ativações: a fórmula do
 * relatório manda contar a ativação de telefonia, mas a tela dele não as mostra.
 * Separando as faixas, o total continua completo e a parte de fibra/rádio fica
 * diretamente comparável ao relatório antigo, sem esconder nem inflar nada.
 */
export function seriePorTecnologia(list, field, granularidade = 'mes', destacar = null) {
  const map = new Map();
  for (const f of list) {
    const d = f[field];
    if (!d) continue;
    const periodo = granularidade === 'dia' ? d : monthKey(d);
    const cur = map.get(periodo) || {
      periodo, FIBRA: 0, 'RÁDIO': 0, TELEFONIA: 0, total: 0, valor: 0,
    };
    const tec = f.tecnologia in cur ? f.tecnologia : 'FIBRA';
    cur[tec] += 1;
    // `total` é o rótulo em cima da coluna, e ele acompanha a SELEÇÃO: com FIBRA
    // clicada as três faixas continuam desenhadas (as outras esmaecidas), mas o número
    // no topo é o da fibra. Sem isso o rótulo brigava com o cartão de KPI, que é
    // filtrado — dois números da mesma coisa discordando na mesma tela.
    if (!destacar || !destacar.length || destacar.includes(tec)) cur.total += 1;
    cur.valor += Number(f.valor) || 0;
    map.set(periodo, cur);
  }
  return [...map.values()].sort((a, b) => a.periodo.localeCompare(b.periodo));
}

/** Tabela por vendedor com total, média/dia, equipe e sparkline mensal. */
export function porVendedor(list, field, { sparkBy = 'mes' } = {}) {
  const map = new Map();
  for (const f of list) {
    const v = f.vendedor || '(sem vendedor)';
    let cur = map.get(v);
    if (!cur) {
      cur = { vendedor: v, equipe: f.equipe, situacao: f.situacao, total: 0, valor: 0, linhas: [], spark: new Map() };
      map.set(v, cur);
    }
    cur.total += 1;
    cur.valor += Number(f.valor) || 0;
    cur.linhas.push(f);
    const k = sparkBy === 'dia' ? f[field] : monthKey(f[field]);
    cur.spark.set(k, (cur.spark.get(k) || 0) + 1);
  }
  return [...map.values()]
    .map((r) => ({
      vendedor: r.vendedor,
      equipe: r.equipe,
      situacao: r.situacao,
      total: r.total,
      valor: r.valor,
      media: mediaPorDiaUtil(r.linhas, field),
      spark: [...r.spark].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => ({ k, v })),
    }))
    .sort((a, b) => b.total - a.total || a.vendedor.localeCompare(b.vendedor, 'pt-BR'));
}

/**
 * Matriz vendedor x dia (páginas "HISTÓRICO").
 * `granularidade`: 'dia' | 'mes' — em períodos longos o agrupamento por mês
 * evita centenas de colunas (e um payload enorme).
 */
export function matriz(list, field, granularidade = 'dia') {
  const colunas = new Set();
  const map = new Map();
  const chave = granularidade === 'mes' ? (d) => d.slice(0, 7) : (d) => d;
  for (const f of list) {
    const d = f[field] && chave(f[field]);
    if (!d) continue;
    colunas.add(d);
    const v = f.vendedor || '(sem vendedor)';
    let linha = map.get(v);
    if (!linha) {
      linha = { vendedor: v, equipe: f.equipe, total: 0, dias: {} };
      map.set(v, linha);
    }
    linha.dias[d] = (linha.dias[d] || 0) + 1;
    linha.total += 1;
  }
  const cols = [...colunas].sort();
  const linhas = [...map.values()].sort((a, b) => b.total - a.total || a.vendedor.localeCompare(b.vendedor, 'pt-BR'));
  const totalPorDia = {};
  for (const c of cols) totalPorDia[c] = linhas.reduce((acc, l) => acc + (l.dias[c] || 0), 0);
  return {
    colunas: cols,
    linhas,
    totalPorDia,
    total: linhas.reduce((acc, l) => acc + l.total, 0),
  };
}

// ---------------------------------------------------------------------------
// PREMIAÇÕES — faixas de premiação (medidas ValorFaixa / FaixaPorPagamento…)
// ---------------------------------------------------------------------------
const FAIXAS_INTERNO = [
  [260, 3393, 8], [230, 3120, 7], [210, 2530, 6], [190, 2100, 5],
  [160, 1520, 4], [130, 1120, 3], [100, 780, 2],
];
const FAIXAS_EXTERNO = [
  [60, 2745, 13], [55, 2520, 12], [50, 2295, 11], [45, 2070, 10], [40, 1845, 9],
  [35, 1620, 8], [30, 1395, 7], [25, 1200, 6], [20, 1000, 5], [15, 600, 4],
  [12, 300, 3], [10, 150, 2],
];

/**
 * @param {number} dias   quantidade de pagamentos (ou ativações) do vendedor
 * @param {string} situacao 'Interno' | 'Externo'
 * @param {string|null} tecnologia tecnologia única selecionada no filtro
 */
export function faixaPremiacao(dias, situacao, tecnologia) {
  const interno = String(situacao).toLowerCase() === 'interno';
  if (String(tecnologia).toUpperCase() === 'TELEFONIA') {
    const taxa = interno ? 4.5 : 7.5;
    const valor = dias <= 1 ? 0 : taxa * dias;
    const faixa = dias <= 1
      ? `Faixa Telefonia ${interno ? 'Interno' : 'Externo'} 1`
      : `Faixa Telefonia ${interno ? 'Interno' : 'Externo'} ${taxa * dias}`;
    return { valor, faixa, numero: null };
  }
  const tabela = interno ? FAIXAS_INTERNO : FAIXAS_EXTERNO;
  for (const [min, valor, numero] of tabela) {
    if (dias > min) return { valor, faixa: `Faixa ${interno ? 'Interno' : 'Externo'} ${numero}`, numero };
  }
  return { valor: 0, faixa: `Faixa ${interno ? 'Interno' : 'Externo'} 1`, numero: 1 };
}

/** ValorPorTempoDeCasa: bônus por tempo de casa (só Externo, faixa >= 4). */
export function bonusTempoDeCasa(faixa, admissaoReal, dataRef) {
  if (!admissaoReal) return null;
  if (!faixa.faixa.startsWith('Faixa Externo') || !faixa.numero || faixa.numero < 4) return 0;
  const dias = diffDays(admissaoReal, dataRef);
  if (dias === null) return 0;
  const meses = Math.trunc(dias / 30);
  if (meses >= 37) return 300;
  if (meses >= 25) return 200;
  if (meses >= 13) return 100;
  return 0;
}

/**
 * Grupo do vendedor na data de referência:
 *   MesViradaPagante > fim do mês de referência -> "Ativos (<=60 dias)"
 *   caso contrário                              -> "Pagantes (>60 dias)"
 */
export function grupoVendedor(seller, dataRef) {
  if (!seller?.mesVirada) return null;
  return seller.mesVirada > endOfMonth(dataRef) ? 'ativos' : 'pagantes';
}

export function premiacoes(flt) {
  const state = getState();
  const dataRef = flt.ate || today();
  const tecUnica = flt.tecnologia && flt.tecnologia.length === 1 ? flt.tecnologia[0] : null;

  const pagantes = rows('pagantes', flt);
  // As faixas são meta de ativação, e a meta é só do B2C. É dinheiro a pagar: a
  // ativação corporativa não pode empurrar ninguém de faixa.
  const ativos = rows('ativos', flt).filter((f) => !f.corporativo);

  const porVend = (list) => {
    const m = new Map();
    for (const f of list) m.set(f.vendedor, (m.get(f.vendedor) || 0) + 1);
    return m;
  };
  const qtdPagantes = porVend(pagantes);
  const qtdAtivos = porVend(ativos);

  const listaPagantes = [];
  const listaAtivos = [];

  // como no relatório: linhas vêm de teams[VENDEDORES] e são separadas pelo
  // GrupoVendedorDinâmico; quem não está no new_sellers (RH) fica de fora.
  for (const [nome, seller] of state.sellersByName) {
    const team = state.teamsByName.get(nome);
    if (!team) continue;
    // Diferença proposital em relação ao Power BI: só entra quem está marcado
    // ATIVO na Comercial_Teams. O corte do Senior (termination_date IS NULL) já
    // vale para todas as telas, mas quem foi recontratado volta a ter registro
    // em aberto e reaparecia aqui mesmo estando fora da operação comercial.
    // Premiação é dinheiro a pagar: o desligado não pode concorrer.
    if (!team.ativo) continue;
    if (!matchVendedor(nome, flt, team)) continue;

    const grupo = grupoVendedor(seller, dataRef);
    const situacao = team.situacao || 'Externo';

    if (grupo === 'pagantes') {
      const dias = qtdPagantes.get(nome) || 0;
      if (dias > 0) {
        const faixa = faixaPremiacao(dias, situacao, tecUnica);
        const bonus = bonusTempoDeCasa(faixa, seller?.admissaoReal, dataRef);
        listaPagantes.push({
          vendedor: nome,
          equipe: team?.equipe || '',
          situacao,
          qtd: dias,
          valorFaixa: faixa.valor,
          faixa: faixa.faixa,
          valorTempoDeCasa: bonus,
          valorFinal: faixa.valor + (bonus || 0),
          tempoContrato: tempoContrato(seller?.admissaoReal, dataRef),
          admissaoSenior: seller?.admissaoSenior || null,
          admissao: seller?.dataInicio || null,
        });
      }
    }
    if (grupo === 'ativos') {
      // a tabela dos <=60 dias não filtra por quantidade: o novato aparece
      // mesmo sem ativações no período
      const dias = qtdAtivos.get(nome) || 0;
      {
        const faixa = faixaPremiacao(dias, situacao, tecUnica);
        listaAtivos.push({
          vendedor: nome,
          equipe: team?.equipe || '',
          situacao,
          qtd: dias,
          valorFaixa: faixa.valor,
          faixa: faixa.faixa,
          mesVirada: seller?.mesVirada || null,
          tempoContrato: tempoContrato(seller?.admissaoReal, dataRef),
          admissaoSenior: seller?.admissaoSenior || null,
          admissao: seller?.dataInicio || null,
        });
      }
    }
  }

  const sort = (a, b) => b.valorFaixa - a.valorFaixa || b.qtd - a.qtd || a.vendedor.localeCompare(b.vendedor, 'pt-BR');
  return {
    dataRef,
    tecnologia: tecUnica,
    pagantes: listaPagantes.sort(sort),
    ativos: listaAtivos.sort(sort),
    totalPagantes: listaPagantes.reduce((a, r) => a + r.valorFinal, 0),
    totalAtivos: listaAtivos.reduce((a, r) => a + r.valorFaixa, 0),
  };
}

// ---------------------------------------------------------------------------
// RAMPAGEM — vendedores nos primeiros 90 dias
// ---------------------------------------------------------------------------
/**
 * RAMPAGEM — aqui o período do slicer seleciona PESSOAS, não fatos.
 *
 * Nas outras telas o período recorta vendas pela data da venda. Nesta ele recorta
 * vendedores pela data de ADMISSÃO, e os visuais mostram os 90 dias inteiros de
 * quem foi selecionado. Filtrar janeiro responde *"quem entrou em janeiro, e como
 * foi a rampagem deles"* — com as vendas de fevereiro, março e abril junto, que é
 * onde a curva de fato acontece.
 *
 * Recortando os fatos pelo mesmo mês da admissão, como era antes, a tela mostrava
 * um pedaço arbitrário da curva: o mês inteiro de quem entrou no dia 2 e três dias
 * de quem entrou no dia 28 — e os dois apareciam lado a lado como se fosse a mesma
 * medida.
 *
 * **Sem período filtrado** o recorte é *quem está em rampagem hoje*, que é a
 * pergunta padrão da tela. O clique no gráfico (`zoom`) continua recortando por
 * data: ele é sobre o eixo do tempo, não sobre a admissão.
 */
export function rampagem(flt, granularidade = 'mes') {
  const state = getState();
  const hoje = today();
  const { de, ate } = flt;
  const temPeriodo = Boolean(de || ate);

  // fim da janela de cada vendedor: o 90º dia, ou hoje enquanto a rampagem corre
  const fimDaJanela = (s) => (s?.dataApos90 && s.dataApos90 < hoje ? s.dataApos90 : hoje);

  // quem o período selecionou. O RH traz a admissão da empresa toda, então novato
  // aqui é quem está no comercial.
  const selecionados = new Map();
  for (const s of state.sellersByName.values()) {
    if (!state.teamsByName.has(s.vendedor) || !s.admissaoReal) continue;
    // os filtros de PESSOA recortam a lista, não só os fatos: com "Canal: Interno"
    // o externo sai da tabela em vez de ficar nela zerado (ver `matchVendedor`)
    if (!matchVendedor(s.vendedor, flt, state.teamsByName.get(s.vendedor))) continue;
    if (temPeriodo) {
      if (de && s.admissaoReal < de) continue;
      if (ate && s.admissaoReal > ate) continue;
    } else if (!(s.admissaoReal <= hoje && s.dataApos90 >= hoje)) {
      continue;
    }
    selecionados.set(s.vendedor, s);
  }

  // vendas/ativações dentro dos 90 dias de rampagem, dos vendedores selecionados —
  // sem o recorte de período, que já foi gasto para escolher as pessoas
  const semPeriodo = semCampos(flt, 'de', 'ate');
  const naRampagem = (flag) => (f) => f[flag] === 1 && selecionados.has(f.vendedor);
  const vendas = rows('vendas', semPeriodo).filter(naRampagem('venda90'));
  const ativos = rows('ativos', semPeriodo).filter(naRampagem('ativo90'));
  // o gráfico do topo MOSTRA o período, então ignora o recorte que saiu do clique nele
  const vendasSemZoom = rowsExceto('vendas', semPeriodo, 'zoom', vendas).filter(naRampagem('venda90'));
  const ativosSemZoom = rowsExceto('ativos', semPeriodo, 'zoom', ativos).filter(naRampagem('ativo90'));

  const map = new Map();
  const linhaVazia = (nome) => {
    const seller = state.sellersByName.get(nome);
    const team = state.teamsByName.get(nome);
    return {
      vendedor: nome,
      equipe: team?.equipe || '',
      situacao: team?.situacao || '',
      admissaoReal: seller?.admissaoReal || null,
      dataApos90: seller?.dataApos90 || null,
      vendas: 0,
      ativos: 0,
      linhasVendas: [],
      linhasAtivos: [],
    };
  };
  // a tabela é a lista de quem entrou, não a de quem vendeu: o novato que não
  // engatou aparece zerado, que é metade do que se olha numa rampagem
  for (const nome of selecionados.keys()) map.set(nome, linhaVazia(nome));

  const bump = (f, campo) => {
    const nome = f.vendedor;
    if (!nome) return;
    let r = map.get(nome);
    if (!r) {
      r = linhaVazia(nome);
      map.set(nome, r);
    }
    r[campo] += 1;
    r[campo === 'vendas' ? 'linhasVendas' : 'linhasAtivos'].push(f);
  };
  vendas.forEach((f) => bump(f, 'vendas'));
  ativos.forEach((f) => bump(f, 'ativos'));

  const tabela = [...map.values()].map((r) => {
    // a janela de cada um é a própria rampagem — da admissão ao 90º dia, ou até hoje
    // se ela ainda corre. É o mesmo intervalo das vendas exibidas ao lado, e é o que
    // torna DIAS TRABALHADOS comparável entre quem entrou em dias diferentes do mês.
    const fim = fimDaJanela(r);
    const diasContratado = r.admissaoReal ? diffDays(r.admissaoReal, fim) : null;
    let diasTrabalhados = 0;
    if (r.admissaoReal) {
      let d = r.admissaoReal;
      while (d <= fim) {
        diasTrabalhados += dayWeight(d);
        d = addDays(d, 1);
      }
    }
    return {
      vendedor: r.vendedor,
      equipe: r.equipe,
      situacao: r.situacao,
      admissaoReal: r.admissaoReal,
      dataApos90: r.dataApos90,
      vendas: r.vendas,
      ativos: r.ativos,
      mediaVendas: mediaPorDiaUtil(r.linhasVendas, 'dtVenda'),
      mediaAtivos: mediaPorDiaUtil(r.linhasAtivos, 'dtAtiv'),
      diasContratado,
      diasTrabalhados,
      spark: (() => {
        const m = new Map();
        for (const f of r.linhasVendas) m.set(monthKey(f.dtVenda), (m.get(monthKey(f.dtVenda)) || 0) + 1);
        return [...m].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => ({ k, v }));
      })(),
    };
  }).sort((a, b) => b.vendas - a.vendas || a.vendedor.localeCompare(b.vendedor, 'pt-BR'));

  const meses = new Map();
  for (const m of serie(vendasSemZoom, 'dtVenda', granularidade)) {
    meses.set(m.periodo, { periodo: m.periodo, vendas: m.qtd, ativos: 0 });
  }
  for (const m of serie(ativosSemZoom, 'dtAtiv', granularidade)) {
    const cur = meses.get(m.periodo) || { periodo: m.periodo, vendas: 0, ativos: 0 };
    cur.ativos = m.qtd;
    meses.set(m.periodo, cur);
  }

  // a relação da direita é o próprio conjunto selecionado, do mais recente ao mais antigo
  const novatos = [...selecionados.values()]
    .map((s) => ({
      vendedor: s.vendedor,
      equipe: state.teamsByName.get(s.vendedor)?.equipe || '',
      admissaoReal: s.admissaoReal,
      dataApos90: s.dataApos90,
      diasContratado: diffDays(s.admissaoReal, fimDaJanela(s)),
      emRampagem: s.dataApos90 >= hoje,
    }))
    .sort((a, b) => b.admissaoReal.localeCompare(a.admissaoReal));

  return {
    dataRef: hoje,
    granularidade,
    kpis: {
      vendas: vendas.length,
      ativos: ativos.length,
      novatos: novatos.length,
    },
    serie: [...meses.values()].sort((a, b) => a.periodo.localeCompare(b.periodo)),
    porCidade: groupCount(vendas, (f) => f.cidade, { limit: 15 }),
    tabela,
    novatos,
  };
}

export function qtdPagantesPorGrupo(flt) {
  const state = getState();
  const dataRef = flt.ate || today();
  const list = rows('pagantes', flt);
  let ativos = 0;
  let pagantes = 0;
  for (const f of list) {
    const seller = state.sellersByName.get(f.vendedor);
    if (grupoVendedor(seller, dataRef) === 'pagantes') pagantes += 1;
    else ativos += 1;
  }
  return { ativos, pagantes, virada: startOfNextMonth(dataRef) };
}
