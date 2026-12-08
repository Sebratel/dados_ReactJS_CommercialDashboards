/**
 * Exportação em CSV dos conjuntos completos (sem o corte que as telas aplicam).
 *
 * Formato pensado para abrir direto no Excel em português: separador ";",
 * BOM UTF-8 (senão os acentos quebram), decimal com vírgula e datas dd/mm/aaaa.
 */
import { getState } from './store.js';
import { parseFilters, premiacoes, rampagem, rows } from './measures.js';
import { diffDays, today } from './dates.js';
import {
  condominiosPronto, linhasCondominios, linhasPorCondominio, parseFiltrosCondominios,
  splittersCondominios,
} from './condominios.js';
import {
  duracaoTexto, linhasLeads, linhasNegociacoes, negociacoesPronto, painelDesempenho,
  parseFiltrosDesempenho, parseFiltrosLeads, parseFiltrosNegociacoes,
} from './leads.js';
import { parseFiltrosCampanhas } from './campanhas.js';
import { linhasAtendimentosCampanhas, linhasCampanhasAnuncio } from './paineis-campanhas.js';
import { PLATAFORMAS } from './vocabulario.js';
import { planosMaisVendidos } from './paineis.js';
import {
  cestaGeral, contratosGeral, filaGeral, parseFiltrosGeral, parseFiltrosPesquisa,
  protocolosPesquisa, relatoriosPronto,
} from './relatorios.js';
import {
  METAS, dataHoraCsv, horasCsv, painelSlaBko, parseFiltrosSla, slaPronto,
} from './slaBko.js';

const BOM = '﻿';

const dataBR = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
/**
 * Data COM hora, para o CRM: lead e negociação acontecem várias vezes no mesmo
 * dia, e sem a hora a planilha perde a ordem dos eventos do dia.
 */
const dataHoraBR = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const numBR = (v, casas = 2) => (v === null || v === undefined || v === '' ? '' : Number(v).toFixed(casas).replace('.', ','));
const inteiro = (v) => (v === null || v === undefined || v === '' ? '' : String(Math.round(Number(v))));
/** Fração (0,35) como percentual (35,00) — a coluna leva "(%)" no título. */
const pctBR = (v) => (v === null || v === undefined || v === '' ? '' : numBR(Number(v) * 100));

function celula(valor) {
  const s = valor === null || valor === undefined ? '' : String(valor);
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function paraCSV(colunas, linhas) {
  const cabecalho = colunas.map((c) => celula(c.titulo)).join(';');
  const corpo = linhas.map((l) => colunas.map((c) => celula(c.valor(l))).join(';'));
  return BOM + [cabecalho, ...corpo].join('\r\n') + '\r\n';
}

/** Campos comuns dos conjuntos da tela SLA BKO, que lêem os filtros dela. */
const sla = (titulo, arquivo) => ({
  titulo,
  descricao: `${titulo} (tela SLA BKO).`,
  tela: 'sla-bko',
  arquivo,
  escopo: 'sla',
  soNaTela: true,
  pronto: slaPronto,
});
const painelSla = (flt) => painelSlaBko(flt, undefined, { completo: true });
/** Fila e pendentes são retrato de agora: o período não recorta, e o nome não leva datas. */
const RETRATO_DO_AGORA = () => [];

/** Campos comuns do contrato, reaproveitados pelos três conjuntos principais. */
const contrato = (extras = []) => [
  { titulo: 'CONTRATO', valor: (f) => f.contrato },
  { titulo: 'CLIENTE', valor: (f) => f.cliente },
  { titulo: 'VENDEDOR', valor: (f) => f.vendedor },
  { titulo: 'EQUIPE', valor: (f) => f.equipe },
  { titulo: 'SITUAÇÃO', valor: (f) => f.situacao },
  { titulo: 'CANAL', valor: (f) => f.canal },
  { titulo: 'TECNOLOGIA', valor: (f) => f.tecnologia },
  { titulo: 'CIDADE', valor: (f) => f.cidade },
  { titulo: 'REGIÃO DO VENDEDOR', valor: (f) => f.regiao },
  { titulo: 'VALOR', valor: (f) => numBR(f.valor) },
  ...extras,
  { titulo: 'DATA DA VENDA', valor: (f) => dataBR(f.dtVenda) },
  { titulo: 'DATA DA ATIVAÇÃO', valor: (f) => dataBR(f.dtAtiv) },
  { titulo: 'DATA DO 1º PAGAMENTO', valor: (f) => dataBR(f.dtPagto) },
  { titulo: 'STATUS DO CONTRATO', valor: (f) => f.statusContrato },
  { titulo: 'MOTIVO DE CANCELAMENTO', valor: (f) => f.statusCancelamento },
];

export const CONJUNTOS = {
  vendas: {
    titulo: 'Vendas (contratos criados)',
    descricao: 'Um registro por contrato criado no período, com a data de ativação e a do primeiro pagamento quando já existem.',
    tela: 'vendas',
    arquivo: 'vendas',
    colunas: () => contrato([{ titulo: 'HORA DA VENDA', valor: (f) => f.horaVenda || '' }]),
    linhas: (flt) => rows('vendas', flt).sort((a, b) => (b.dtVenda || '').localeCompare(a.dtVenda || '')),
  },
  ativacoes: {
    titulo: 'Ativações',
    descricao: 'Contratos com instalação concluída no período (fibra e rádio pela saída do equipamento, telefonia pelo relatório técnico).',
    tela: 'ativacoes',
    arquivo: 'ativacoes',
    colunas: () => contrato(),
    linhas: (flt) => rows('ativos', flt).sort((a, b) => (b.dtAtiv || '').localeCompare(a.dtAtiv || '')),
  },
  'primeiro-pagamento': {
    titulo: 'Primeiro pagamento',
    descricao: 'Clientes que pagaram a primeira fatura no período, com o plano contratado.',
    tela: 'primeiro-pagamento',
    arquivo: 'primeiro-pagamento',
    colunas: () => contrato([
      { titulo: 'PLANO', valor: (f) => f.plano },
      { titulo: 'VENCIMENTO', valor: (f) => dataBR(f.dtVencimento) },
    ]),
    linhas: (flt) => rows('pagantes', flt).sort((a, b) => (b.dtPagto || '').localeCompare(a.dtPagto || '')),
  },
  'vendas-canceladas': {
    titulo: 'Vendas canceladas',
    descricao: 'Contratos cancelados que nunca chegaram a ser ativados, com o motivo do cancelamento e o tipo de atendimento.',
    tela: 'vendas-canceladas',
    arquivo: 'vendas-canceladas',
    colunas: () => contrato([
      { titulo: 'TIPO SOLICITAÇÃO', valor: (f) => f.tipoSolicitacao || '' },
      { titulo: 'HORA DA VENDA', valor: (f) => f.horaVenda || '' },
      { titulo: 'DATA DO CANCELAMENTO', valor: (f) => dataBR(f.dtCancelado) },
      {
        titulo: 'DIAS ATÉ CANCELAR',
        valor: (f) => (f.dtVenda && f.dtCancelado ? inteiro(diffDays(f.dtVenda, f.dtCancelado)) : ''),
      },
    ]),
    // o mesmo recorte da tela, inclusive o segundo período (data do cancelamento):
    // CSV que traz linha que a tela não mostra é a forma mais rápida de alguém
    // apresentar um total que ninguém consegue reproduzir
    linhas: (flt) => rows('vendas', flt)
      .filter((f) => f.statusContrato === 'Cancelado' && !f.dtAtiv && f.temTipoPadrao)
      .filter((f) => {
        if (!flt.cancDe && !flt.cancAte) return true;
        if (!f.dtCancelado) return false;
        return (!flt.cancDe || f.dtCancelado >= flt.cancDe)
          && (!flt.cancAte || f.dtCancelado <= flt.cancAte);
      })
      .sort((a, b) => (b.dtVenda || '').localeCompare(a.dtVenda || '')),
  },
  'premiacoes-pagantes': {
    titulo: 'Premiações — mais de 60 dias',
    descricao: 'Faixa e valor de premiação por vendedor, calculados sobre os primeiros pagamentos do período.',
    tela: 'premiacoes',
    arquivo: 'premiacoes-mais-60-dias',
    colunas: () => [
      { titulo: 'VENDEDOR', valor: (r) => r.vendedor },
      { titulo: 'EQUIPE', valor: (r) => r.equipe },
      { titulo: 'SITUAÇÃO', valor: (r) => r.situacao },
      { titulo: 'PRIMEIROS PAGAMENTOS', valor: (r) => inteiro(r.qtd) },
      { titulo: 'FAIXA', valor: (r) => r.faixa },
      { titulo: 'VALOR DA FAIXA', valor: (r) => numBR(r.valorFaixa) },
      { titulo: 'TEMPO DE CASA', valor: (r) => numBR(r.valorTempoDeCasa) },
      { titulo: 'VALOR FINAL', valor: (r) => numBR(r.valorFinal) },
      { titulo: 'TEMPO DE CONTRATO', valor: (r) => r.tempoContrato },
      { titulo: 'ADMISSÃO (RH)', valor: (r) => dataBR(r.admissaoSenior) },
    ],
    linhas: (flt) => premiacoes(flt).pagantes,
  },
  'premiacoes-ativos': {
    titulo: 'Premiações — até 60 dias',
    descricao: 'Vendedores que ainda não viraram pagantes, premiados pelas ativações.',
    tela: 'premiacoes',
    arquivo: 'premiacoes-ate-60-dias',
    colunas: () => [
      { titulo: 'VENDEDOR', valor: (r) => r.vendedor },
      { titulo: 'EQUIPE', valor: (r) => r.equipe },
      { titulo: 'SITUAÇÃO', valor: (r) => r.situacao },
      { titulo: 'ATIVAÇÕES', valor: (r) => inteiro(r.qtd) },
      { titulo: 'FAIXA', valor: (r) => r.faixa },
      { titulo: 'VALOR DA FAIXA', valor: (r) => numBR(r.valorFaixa) },
      { titulo: 'VIRA PAGANTE EM', valor: (r) => dataBR(r.mesVirada) },
      { titulo: 'TEMPO DE CONTRATO', valor: (r) => r.tempoContrato },
      { titulo: 'ADMISSÃO (RH)', valor: (r) => dataBR(r.admissaoSenior) },
    ],
    linhas: (flt) => premiacoes(flt).ativos,
  },
  rampagem: {
    titulo: 'Rampagem (novatos)',
    descricao: 'Desempenho dos vendedores dentro dos 90 primeiros dias de casa.',
    tela: 'rampagem',
    arquivo: 'rampagem',
    colunas: () => [
      { titulo: 'VENDEDOR', valor: (r) => r.vendedor },
      { titulo: 'EQUIPE', valor: (r) => r.equipe },
      { titulo: 'SITUAÇÃO', valor: (r) => r.situacao },
      { titulo: 'ADMISSÃO', valor: (r) => dataBR(r.admissaoReal) },
      { titulo: 'FIM DA RAMPAGEM', valor: (r) => dataBR(r.dataApos90) },
      { titulo: 'VENDAS EM 90 DIAS', valor: (r) => inteiro(r.vendas) },
      { titulo: 'MÉDIA DE VENDAS', valor: (r) => numBR(r.mediaVendas) },
      { titulo: 'ATIVAÇÕES EM 90 DIAS', valor: (r) => inteiro(r.ativos) },
      { titulo: 'MÉDIA DE ATIVAÇÕES', valor: (r) => numBR(r.mediaAtivos) },
      { titulo: 'DIAS CONTRATADO', valor: (r) => inteiro(r.diasContratado) },
      { titulo: 'DIAS TRABALHADOS', valor: (r) => numBR(r.diasTrabalhados, 1) },
    ],
    linhas: (flt) => rampagem(flt).tabela,
  },
  vendedores: {
    titulo: 'Resumo por vendedor',
    descricao: 'Vendas, ativações e primeiros pagamentos consolidados por vendedor no período.',
    tela: 'vendas',
    arquivo: 'resumo-por-vendedor',
    colunas: () => [
      { titulo: 'VENDEDOR', valor: (r) => r.vendedor },
      { titulo: 'EQUIPE', valor: (r) => r.equipe },
      { titulo: 'SITUAÇÃO', valor: (r) => r.situacao },
      { titulo: 'VENDAS', valor: (r) => inteiro(r.vendas) },
      { titulo: 'ATIVAÇÕES', valor: (r) => inteiro(r.ativacoes) },
      { titulo: '1º PAGAMENTOS', valor: (r) => inteiro(r.pagantes) },
      { titulo: 'VALOR VENDIDO', valor: (r) => numBR(r.valor) },
      { titulo: 'DIAS DE CASA', valor: (r) => inteiro(r.diasDeCasa) },
    ],
    linhas: (flt) => {
      const estado = getState();
      const mapa = new Map();
      const garante = (nome) => {
        if (!mapa.has(nome)) {
          const t = estado.teamsByName.get(nome);
          const s = estado.sellersByName.get(nome);
          mapa.set(nome, {
            vendedor: nome,
            equipe: t?.equipe || '',
            situacao: t?.situacao || '',
            vendas: 0,
            ativacoes: 0,
            pagantes: 0,
            valor: 0,
            diasDeCasa: s?.admissaoReal ? diffDays(s.admissaoReal, flt.ate || today()) : null,
          });
        }
        return mapa.get(nome);
      };
      for (const f of rows('vendas', flt)) {
        const r = garante(f.vendedor);
        r.vendas += 1;
        r.valor += Number(f.valor) || 0;
      }
      for (const f of rows('ativos', flt)) garante(f.vendedor).ativacoes += 1;
      for (const f of rows('pagantes', flt)) garante(f.vendedor).pagantes += 1;
      return [...mapa.values()].sort((a, b) => b.vendas - a.vendas);
    },
  },

  // ---------------------------------------------------------- condomínios
  // `escopo: 'condominios'` avisa às rotas que estes dois conjuntos leem os
  // filtros da tela de condomínios, não os comerciais. Sem essa marca eles
  // receberiam `de`/`ate` de vendas e exportariam o recorte errado calados.
  condominios: {
    titulo: 'Condomínios — portas dos splitters',
    descricao: 'Uma linha por porta de splitter de condomínio, com o cliente da porta quando existe e as coordenadas do splitter e do cliente.',
    tela: 'condominios',
    arquivo: 'condominios-portas',
    escopo: 'condominios',
    colunas: () => [
      { titulo: 'CONDOMÍNIO', valor: (f) => f.condominio },
      { titulo: 'SPLITTER', valor: (f) => f.splitter },
      { titulo: 'CÓDIGO DO SPLITTER', valor: (f) => f.splitterCodigo },
      { titulo: 'PORTA', valor: (f) => inteiro(f.porta) },
      { titulo: 'PORTA COM CLIENTE', valor: (f) => (f.temCliente ? 'Sim' : 'Não') },
      { titulo: 'USUÁRIO', valor: (f) => f.usuario },
      { titulo: 'CLIENTE', valor: (f) => f.cliente },
      { titulo: 'CONTRATO', valor: (f) => f.contrato },
      { titulo: 'DATA DE APROVAÇÃO', valor: (f) => dataBR(f.dataAprovacao) },
      { titulo: 'STATUS DO CONTRATO', valor: (f) => f.statusContrato },
      { titulo: 'CIDADE DO SPLITTER', valor: (f) => f.cidade },
      { titulo: 'CIDADE DO CLIENTE', valor: (f) => f.cidadeCliente },
      { titulo: 'RUA', valor: (f) => f.rua },
      { titulo: 'NÚMERO', valor: (f) => f.numero },
      { titulo: 'BAIRRO', valor: (f) => f.bairro },
      { titulo: 'PONTO DE ACESSO', valor: (f) => f.pontoAcesso },
      { titulo: 'CONCENTRADOR', valor: (f) => f.concentrador },
      { titulo: 'SITE', valor: (f) => f.site },
      { titulo: 'SPLITTER PRIMÁRIO', valor: (f) => f.primario },
      { titulo: 'SPLITTER CRIADO EM', valor: (f) => dataBR(f.criado) },
      { titulo: 'DIAS DE VIDA', valor: (f) => inteiro(f.diasDeVida) },
      { titulo: 'CAPACIDADE', valor: (f) => inteiro(f.capacidade) },
      { titulo: 'PORTAS OCUPADAS', valor: (f) => inteiro(f.ocupadas) },
      { titulo: 'PORTAS DISPONÍVEIS', valor: (f) => inteiro(f.disponiveis) },
      { titulo: 'OCUPAÇÃO (%)', valor: (f) => numBR(f.percentual * 100, 2) },
      { titulo: 'FAIXA', valor: (f) => f.classificacao },
      { titulo: 'PLACA', valor: (f) => inteiro(f.placa) },
      { titulo: 'PON', valor: (f) => inteiro(f.pon) },
      // as coordenadas saem aqui porque a tela não tem mapa: quem precisa da
      // localização joga o CSV no mapa que já usa
      { titulo: 'LATITUDE DO SPLITTER', valor: (f) => f.splitterLat },
      { titulo: 'LONGITUDE DO SPLITTER', valor: (f) => f.splitterLng },
      { titulo: 'LATITUDE DO CLIENTE', valor: (f) => f.clienteLat },
      { titulo: 'LONGITUDE DO CLIENTE', valor: (f) => f.clienteLng },
    ],
    linhas: (flt) => linhasCondominios(flt)
      .slice()
      .sort((a, b) => a.condominio.localeCompare(b.condominio, 'pt-BR')
        || a.splitter.localeCompare(b.splitter, 'pt-BR')
        || a.porta - b.porta),
  },
  'condominios-ocupacao': {
    titulo: 'Condomínios — ocupação por splitter',
    descricao: 'Uma linha por splitter de condomínio: capacidade, portas ocupadas, percentual, faixa e localização.',
    tela: 'condominios',
    arquivo: 'condominios-ocupacao',
    escopo: 'condominios',
    colunas: () => [
      { titulo: 'CONDOMÍNIO', valor: (s) => s.condominio },
      { titulo: 'SPLITTER', valor: (s) => s.splitter },
      { titulo: 'PONTO DE ACESSO', valor: (s) => s.pontoAcesso },
      { titulo: 'CONCENTRADOR', valor: (s) => s.concentrador },
      { titulo: 'SITE', valor: (s) => s.site },
      { titulo: 'CIDADE', valor: (s) => s.cidade },
      { titulo: 'CAPACIDADE', valor: (s) => inteiro(s.capacidade) },
      { titulo: 'PORTAS CADASTRADAS', valor: (s) => inteiro(s.portas) },
      { titulo: 'PORTAS OCUPADAS', valor: (s) => inteiro(s.ocupadas) },
      { titulo: 'PORTAS DISPONÍVEIS', valor: (s) => inteiro(s.disponiveis) },
      { titulo: 'CLIENTES', valor: (s) => inteiro(s.clientes) },
      { titulo: 'OCUPAÇÃO (%)', valor: (s) => numBR(s.percentual * 100, 2) },
      { titulo: 'FAIXA', valor: (s) => s.classificacao },
      { titulo: 'CRIADO EM', valor: (s) => dataBR(s.criado) },
      { titulo: 'DIAS DE VIDA', valor: (s) => inteiro(s.diasDeVida) },
      { titulo: 'LATITUDE', valor: (s) => s.lat },
      { titulo: 'LONGITUDE', valor: (s) => s.lng },
    ],
    linhas: (flt) => splittersCondominios(flt),
  },

  // --------------------------------------------------------- leads (CRM)
  leads: {
    titulo: 'Leads (CRM)',
    descricao: 'Uma linha por lead cadastrado no CRM no período, com endereço, origem, dono, status do funil e coordenadas.',
    tela: 'leads',
    arquivo: 'leads',
    escopo: 'leads',
    colunas: () => [
      { titulo: 'ID', valor: (l) => inteiro(l.leadId) },
      { titulo: 'LEAD', valor: (l) => l.nome },
      { titulo: 'STATUS', valor: (l) => l.status },
      { titulo: 'CADASTRADO EM', valor: (l) => dataHoraBR(l.dtCadastro) },
      { titulo: 'TEMPO DE VIDA', valor: (l) => duracaoTexto(l.tempoDeVidaMin, '') },
      { titulo: 'DONO DO LEAD', valor: (l) => l.dono },
      { titulo: 'EQUIPE', valor: (l) => l.equipe },
      { titulo: 'CRIADO POR', valor: (l) => l.criadoPor },
      { titulo: 'PROPRIETÁRIO DA VENDA', valor: (l) => l.proprietarioVenda },
      { titulo: 'TIME', valor: (l) => l.time },
      { titulo: 'ORIGEM', valor: (l) => l.origem },
      { titulo: 'FORMA DE CONTATO', valor: (l) => l.forma },
      { titulo: 'MOTIVO DA OPORTUNIDADE', valor: (l) => l.motivo },
      { titulo: 'NEGOCIAÇÕES', valor: (l) => inteiro(l.negociacoes) },
      { titulo: 'SITUAÇÃO NO CRM', valor: (l) => l.situacao },
      { titulo: 'DELETADO', valor: (l) => l.deletado },
      { titulo: 'TIPO DE PESSOA', valor: (l) => l.tipoDocumento },
      { titulo: 'CPF/CNPJ', valor: (l) => l.cpfCnpj },
      { titulo: 'GÊNERO', valor: (l) => l.genero },
      { titulo: 'NASCIMENTO', valor: (l) => dataBR(l.dtNascimento) },
      { titulo: 'TELEFONE', valor: (l) => l.telefone },
      { titulo: 'CELULAR', valor: (l) => l.celular },
      { titulo: 'E-MAIL', valor: (l) => l.email },
      { titulo: 'CEP', valor: (l) => l.cep },
      { titulo: 'CIDADE', valor: (l) => l.cidade },
      { titulo: 'BAIRRO', valor: (l) => l.bairro },
      { titulo: 'RUA', valor: (l) => l.rua },
      { titulo: 'NÚMERO', valor: (l) => l.numero },
      // a tela não tem mapa: quem precisa da localização joga o CSV no mapa que já usa
      { titulo: 'LATITUDE', valor: (l) => l.lat },
      { titulo: 'LONGITUDE', valor: (l) => l.lng },
      { titulo: 'PROTOCOLO', valor: (l) => l.protocolo },
      { titulo: 'MODIFICADO POR', valor: (l) => l.modificadoPor },
      { titulo: 'MODIFICADO EM', valor: (l) => dataHoraBR(l.dtModificacao) },
      { titulo: 'DESCARTADO EM', valor: (l) => dataHoraBR(l.dtDescarte) },
    ],
    linhas: (flt) => linhasLeads(flt)
      .slice()
      .sort((a, b) => (b.dtCadastro || '').localeCompare(a.dtCadastro || '')),
  },
  negociacoes: {
    titulo: 'Negociações (CRM)',
    descricao: 'Uma linha por etapa de venda criada no período, com responsável, fase do funil, motivo do desfecho, duração, plano e valor. O recorte é a data de criação da NEGOCIAÇÃO.',
    tela: 'leads',
    arquivo: 'negociacoes',
    escopo: 'negociacoes',
    colunas: () => [
      { titulo: 'ID', valor: (n) => inteiro(n.negociacaoId) },
      { titulo: 'NEGOCIAÇÃO', valor: (n) => n.titulo },
      { titulo: 'STATUS', valor: (n) => n.status },
      { titulo: 'MOTIVO', valor: (n) => n.motivo },
      { titulo: 'FASE DO FUNIL', valor: (n) => n.faseFunil },
      { titulo: 'LEAD', valor: (n) => n.nome },
      { titulo: 'LEAD ID', valor: (n) => inteiro(n.leadId) },
      { titulo: 'RESPONSÁVEL', valor: (n) => n.responsavel },
      { titulo: 'EQUIPE DO RESPONSÁVEL', valor: (n) => n.equipe },
      { titulo: 'TIME', valor: (n) => n.time },
      { titulo: 'CAMPANHA', valor: (n) => n.campanha },
      { titulo: 'ORIGEM', valor: (n) => n.origem },
      { titulo: 'FORMA DE CONTATO', valor: (n) => n.forma },
      { titulo: 'REGIÃO', valor: (n) => n.regiao },
      { titulo: 'CRIADA EM', valor: (n) => dataHoraBR(n.dtCriacao) },
      { titulo: 'INÍCIO', valor: (n) => dataHoraBR(n.dtInicio) },
      { titulo: 'FIM', valor: (n) => dataHoraBR(n.dtFim) },
      { titulo: 'DURAÇÃO', valor: (n) => duracaoTexto(n.duracaoMin, '') },
      { titulo: 'PROBABILIDADE (%)', valor: (n) => inteiro(n.probabilidade) },
      { titulo: 'PREVISÃO DE FECHAMENTO', valor: (n) => dataBR(n.dtProvavelFechamento) },
      { titulo: 'CONTRATO', valor: (n) => n.contrato },
      { titulo: 'TIPO DE CONTRATO', valor: (n) => n.tipoContrato },
      { titulo: 'PLANO', valor: (n) => n.servico },
      { titulo: 'VALOR DO PLANO', valor: (n) => numBR(n.valor) },
      { titulo: 'PROTOCOLO', valor: (n) => n.protocolo },
    ],
    linhas: (flt) => linhasNegociacoes(flt)
      .slice()
      .sort((a, b) => b.negociacaoId - a.negociacaoId),
  },

  // ------------------------------------------------------------- campanhas
  // `escopo: 'campanhas'` pelo mesmo motivo dos de condomínio: esta tela tem o
  // próprio par de datas (`cde`/`cate`) e as próprias dimensões.
  'campanhas-atendimentos': {
    titulo: 'Campanhas — leads',
    descricao: 'Um lead por linha — do rastreamento de posts (Meta) ou de uma etiqueta de origem do Matrix (Google, site, Melhor Plano) —, com a porta de entrada e o desfecho no Matrix.',
    tela: 'campanhas',
    arquivo: 'campanhas-leads',
    escopo: 'campanhas',
    colunas: () => [
      { titulo: 'PROTOCOLO', valor: (a) => a.protocolo },
      { titulo: 'ENTRADA', valor: (a) => a.entradaHora },
      { titulo: 'ORIGEM', valor: (a) => PLATAFORMAS[a.plataforma] || a.plataforma },
      { titulo: 'TAMBÉM VEIO DE', valor: (a) => (a.outrasOrigens || []).map((o) => PLATAFORMAS[o] || o).join(', ') },
      { titulo: 'ETIQUETA', valor: (a) => a.etiqueta || '' },
      { titulo: 'ANÚNCIO / ENTRADA', valor: (a) => a.titulo },
      { titulo: 'TIPO', valor: (a) => a.tipo },
      { titulo: 'CIDADE', valor: (a) => a.cidade || '' },
      { titulo: 'CONTATO', valor: (a) => a.contato },
      { titulo: 'TELEFONE', valor: (a) => a.telefone },
      { titulo: 'PRIMEIRA MENSAGEM', valor: (a) => a.mensagem },
      { titulo: 'MENSAGENS', valor: (a) => inteiro(a.mensagens) },
      { titulo: 'CHEGOU A ATENDENTE', valor: (a) => (a.noMatrix ? 'Sim' : 'Não') },
      { titulo: 'ATENDIMENTO', valor: (a) => dataBR(a.atendimento) },
      { titulo: 'FINALIZAÇÃO', valor: (a) => dataBR(a.finalizacao) },
      { titulo: 'ATENDENTE', valor: (a) => a.atendente },
      { titulo: 'CLASSIFICAÇÃO', valor: (a) => a.classificacao },
      { titulo: 'VENDA CONCLUÍDA', valor: (a) => (a.venda ? 'Sim' : 'Não') },
    ],
    linhas: (flt) => linhasAtendimentosCampanhas(flt),
  },
  'campanhas-anuncios': {
    titulo: 'Campanhas — investimento em anúncio',
    descricao: 'Uma campanha de Google ou Meta por linha, com investimento, entrega e custo unitário no período.',
    tela: 'campanhas',
    arquivo: 'campanhas-anuncios',
    escopo: 'campanhas',
    colunas: () => [
      { titulo: 'PLATAFORMA', valor: (c) => c.plataforma },
      { titulo: 'CAMPANHA', valor: (c) => c.campanha },
      { titulo: 'TIPO', valor: (c) => c.familia },
      { titulo: 'CIDADE', valor: (c) => c.cidade },
      { titulo: 'DE', valor: (c) => dataBR(c.de) },
      { titulo: 'ATÉ', valor: (c) => dataBR(c.ate) },
      { titulo: 'INVESTIMENTO', valor: (c) => numBR(c.investimento) },
      { titulo: 'IMPRESSÕES', valor: (c) => inteiro(c.impressoes) },
      { titulo: 'CLIQUES', valor: (c) => inteiro(c.cliques) },
      { titulo: 'ALCANCE', valor: (c) => inteiro(c.alcance) },
      { titulo: 'RESULTADOS', valor: (c) => inteiro(c.resultados) },
      { titulo: 'CPM', valor: (c) => numBR(c.custoPorMil) },
    ],
    linhas: (flt) => linhasCampanhasAnuncio(flt),
  },

  // ------------------------------------------- tabelas com amostra na tela
  /*
   * Os conjuntos abaixo são o "CSV completo" de tabelas que a tela corta para não
   * pesar o navegador (400 contratos, 300 condomínios, 200 vendedores…). Até
   * 10/11/2026 os botões delas montavam o CSV no navegador a partir da amostra, e o
   * arquivo saía com as mesmas 400 linhas da tela — num filtro de 1.300 contratos.
   *
   * As colunas repetem as da tabela da tela, na mesma ordem e com o mesmo título: o
   * arquivo é aquela tabela, inteira. Por isso também `soNaTela`: cada um lê os
   * filtros da SUA tela, e a tela de Exportações não tem esses filtros para mandar.
   */
  'relatorios-contratos': {
    titulo: 'Relatórios — contratos',
    descricao: 'Contratos da aba Geral dos Relatórios Comercial, do mais recente para o mais antigo.',
    tela: 'relatorios',
    arquivo: 'contratos',
    escopo: 'relatorios-geral',
    soNaTela: true,
    pronto: relatoriosPronto,
    colunas: () => [
      { titulo: 'CRIAÇÃO', valor: (f) => dataBR(f.dtVenda) },
      { titulo: 'HORA', valor: (f) => f.horaVenda },
      { titulo: 'CONTRATO', valor: (f) => f.contrato },
      { titulo: 'CLIENTE', valor: (f) => f.cliente },
      { titulo: 'CIDADE', valor: (f) => f.cidade },
      { titulo: 'BAIRRO', valor: (f) => f.bairro },
      { titulo: 'VENDEDOR', valor: (f) => f.vendedor },
      { titulo: 'SITUAÇÃO', valor: (f) => f.situacao },
      { titulo: 'STATUS', valor: (f) => f.statusContrato },
      { titulo: 'CANCELADO', valor: (f) => dataBR(f.dtCancelado) },
      { titulo: 'MOTIVO', valor: (f) => f.statusCancelamento },
      { titulo: 'ATIVAÇÃO', valor: (f) => dataBR(f.dtAtiv) },
      { titulo: 'VALOR', valor: (f) => numBR(f.valor) },
      { titulo: 'TEC.', valor: (f) => f.tecnologia },
      // a ponte histórica não tem contrato, protocolo nem bairro: sem esta coluna a
      // célula vazia pareceria defeito de carga (mesmo rótulo da tela)
      { titulo: 'ORIGEM', valor: (f) => (f.origem === 'ponte' ? 'Histórico' : 'Voalle') },
    ],
    linhas: (flt) => contratosGeral(flt),
  },
  'relatorios-cesta': {
    titulo: 'Relatórios — cesta de produtos',
    descricao: 'Itens da cesta de produtos dos contratos da aba Geral dos Relatórios Comercial.',
    tela: 'relatorios',
    arquivo: 'cesta-de-produtos',
    escopo: 'relatorios-geral',
    soNaTela: true,
    pronto: relatoriosPronto,
    colunas: () => [
      { titulo: 'CONTRATO', valor: (c) => c.contrato },
      { titulo: 'TIPO', valor: (c) => c.tipoContrato },
      { titulo: 'VALOR DO PLANO', valor: (c) => numBR(c.valorPlano) },
      { titulo: 'STATUS', valor: (c) => c.statusContrato },
      { titulo: 'ETIQUETA', valor: (c) => c.etiqueta },
      { titulo: 'CÓD.', valor: (c) => c.codigoServico },
      { titulo: 'SERVIÇO PRINCIPAL', valor: (c) => c.servico },
      { titulo: 'UN.', valor: (c) => inteiro(c.unidades) },
      { titulo: 'VALOR', valor: (c) => numBR(c.valor) },
      { titulo: 'ADICIONADO', valor: (c) => dataBR(c.adicionadoEm) },
      { titulo: 'SITUAÇÃO', valor: (c) => c.situacaoItem },
    ],
    linhas: (flt) => cestaGeral(flt),
  },
  'relatorios-fila': {
    titulo: 'Relatórios — fila de instalação',
    descricao: 'Instalações em aberto da aba Geral dos Relatórios Comercial (sem recorte de data).',
    tela: 'relatorios',
    arquivo: 'fila-de-instalacao',
    escopo: 'relatorios-geral',
    soNaTela: true,
    pronto: relatoriosPronto,
    colunas: () => [
      { titulo: 'PROTOCOLO', valor: (f) => f.protocolo },
      { titulo: 'STATUS', valor: (f) => f.status },
      { titulo: 'CONTRATO', valor: (f) => f.contrato },
      { titulo: 'STATUS DO CONTRATO', valor: (f) => f.statusContrato },
      { titulo: 'CLIENTE', valor: (f) => f.cliente },
      { titulo: 'CIDADE', valor: (f) => f.cidade },
      { titulo: 'BAIRRO', valor: (f) => f.bairro },
      { titulo: 'CANAL', valor: (f) => f.canal },
      { titulo: 'EQUIPE', valor: (f) => f.equipe },
      { titulo: 'VENDEDOR', valor: (f) => f.vendedor },
    ],
    linhas: (flt) => filaGeral(flt),
  },
  'relatorios-pesquisas': {
    titulo: 'Relatórios — pesquisas de cancelamento',
    descricao: 'Um protocolo de pesquisa de cancelamento por linha, do mais recente para o mais antigo.',
    tela: 'relatorios',
    arquivo: 'pesquisas-de-cancelamento',
    escopo: 'relatorios-pesquisa',
    soNaTela: true,
    pronto: relatoriosPronto,
    colunas: () => [
      { titulo: 'PROTOCOLO', valor: (p) => p.numeroProtocolo },
      // a fonte só traz a data (sem hora) da abertura
      { titulo: 'ABERTURA', valor: (p) => dataBR(p.criado) },
      { titulo: 'CLIENTE', valor: (p) => p.cliente },
      { titulo: 'CONTRATO', valor: (p) => p.contrato },
      { titulo: 'ETIQUETA', valor: (p) => p.etiqueta },
      { titulo: 'STATUS', valor: (p) => p.status },
      { titulo: 'CIDADE', valor: (p) => p.cidade },
      { titulo: 'BAIRRO', valor: (p) => p.bairro },
      { titulo: 'RUA', valor: (p) => p.rua },
      { titulo: 'Nº', valor: (p) => p.numero },
      { titulo: 'ENCERRADO POR', valor: (p) => p.encerradoPor },
      { titulo: 'CANCELAMENTO', valor: (p) => dataBR(p.dataCancelamento) },
      { titulo: 'MOTIVO', valor: (p) => p.motivoCancelamento },
    ],
    linhas: (flt) => protocolosPesquisa(flt),
  },
  'condominios-por-condominio': {
    titulo: 'Condomínios — por condomínio',
    descricao: 'Uma linha por condomínio: splitters, clientes, capacidade, portas ocupadas, ocupação e faixa.',
    tela: 'condominios',
    arquivo: 'condominios-por-condominio',
    escopo: 'condominios',
    soNaTela: true,
    pronto: condominiosPronto,
    colunas: () => [
      { titulo: 'CONDOMÍNIO', valor: (c) => c.key },
      { titulo: 'SPLITTERS', valor: (c) => inteiro(c.splitters) },
      { titulo: 'CLIENTES', valor: (c) => inteiro(c.clientes) },
      { titulo: 'CAPACIDADE', valor: (c) => inteiro(c.capacidade) },
      { titulo: 'PORTAS OCUPADAS', valor: (c) => inteiro(c.ocupadas) },
      { titulo: 'OCUPAÇÃO (%)', valor: (c) => pctBR(c.percentual) },
      { titulo: 'FAIXA', valor: (c) => c.classificacao },
    ],
    linhas: (flt) => linhasPorCondominio(flt),
  },
  'desempenho-produtividade': {
    titulo: 'Desempenho — produtividade',
    descricao: 'Leads cadastrados, negociações conduzidas e as taxas de conversão por vendedor ou por cidade.',
    tela: 'leads',
    arquivo: (flt) => `desempenho-por-${flt.por}`,
    escopo: 'desempenho',
    soNaTela: true,
    pronto: negociacoesPronto,
    periodo: (flt) => [flt.leadDe, flt.leadAte],
    colunas: (flt) => [
      { titulo: flt?.por === 'cidade' ? 'CIDADE' : 'VENDEDOR', valor: (l) => l.key },
      { titulo: 'LEADS CADASTRADOS', valor: (l) => inteiro(l.cadastrados) },
      { titulo: 'CADASTRADOS E GANHOS', valor: (l) => inteiro(l.ganhosLead) },
      { titulo: 'CONVERSÃO DE CADASTRO (%)', valor: (l) => pctBR(l.taxaCadastro) },
      { titulo: 'NEGOCIAÇÕES CONDUZIDAS', valor: (l) => inteiro(l.conduzidas) },
      { titulo: 'CONDUZIDAS GANHAS', valor: (l) => inteiro(l.ganhasNeg) },
      { titulo: 'CONVERSÃO DE NEGOCIAÇÃO (%)', valor: (l) => pctBR(l.taxaNegociacao) },
      { titulo: 'VENDAS SOBRE CADASTRO (%)', valor: (l) => pctBR(l.taxaVendas) },
    ],
    linhas: (flt) => painelDesempenho(flt, flt.por, { completo: true }).produtividade,
  },
  'planos-mais-vendidos': {
    titulo: 'Primeiro pagamento — planos mais vendidos',
    descricao: 'Primeiros pagamentos do período agrupados por plano e valor.',
    tela: 'primeiro-pagamento',
    arquivo: 'planos-mais-vendidos',
    soNaTela: true,
    colunas: () => [
      { titulo: 'PLANO', valor: (p) => p.plano },
      { titulo: 'VALOR PADRÃO', valor: (p) => numBR(p.valorPadrao) },
      { titulo: 'QUANTIDADE', valor: (p) => inteiro(p.qtd) },
      { titulo: 'VALOR TOTAL', valor: (p) => numBR(p.valorTotal) },
    ],
    linhas: (flt) => planosMaisVendidos(flt),
  },

  // ------------------------------------------------------------- SLA BKO
  // Rankings cortados em 40/60 nomes, pendentes em 300 e filas em 3.000 na tela.
  // Horas no formato do CSV de detalhamento desta tela (hh:mm:ss úteis).
  'sla-bko-analistas': {
    ...sla('Analistas do BKO — triagem no uMov', 'sla-bko-analistas'),
    colunas: () => [
      { titulo: 'ANALISTA', valor: (l) => l.nome },
      { titulo: 'ANÁLISES', valor: (l) => inteiro(l.n) },
      { titulo: 'APROVADAS', valor: (l) => inteiro(l.aprovadas) },
      { titulo: 'REPROVADAS', valor: (l) => inteiro(l.reprovadas) },
      { titulo: 'MEDIANA (HH:MM:SS ÚTEIS)', valor: (l) => horasCsv(l.mediana) },
      { titulo: 'MÉDIA (HH:MM:SS ÚTEIS)', valor: (l) => horasCsv(l.media) },
    ],
    linhas: (flt) => painelSla(flt).triagem.porAnalista,
  },
  'sla-bko-atendentes': {
    ...sla('Atendentes — agendamento no Elleven', 'sla-bko-atendentes'),
    colunas: () => [
      { titulo: 'ATENDENTE (AGENDAMENTO)', valor: (l) => l.nome },
      { titulo: 'AGENDAMENTOS', valor: (l) => inteiro(l.n) },
      { titulo: 'MEDIANA (HH:MM:SS ÚTEIS)', valor: (l) => horasCsv(l.mediana) },
      { titulo: 'MÉDIA (HH:MM:SS ÚTEIS)', valor: (l) => horasCsv(l.media) },
      { titulo: `% EM ${METAS.agendamento} H`, valor: (l) => pctBR(l.pctNoPrazo) },
    ],
    linhas: (flt) => painelSla(flt).agendamento.porAtendente,
  },
  'sla-bko-vendedores': {
    ...sla('Vendedores externos — envios no uMov', 'sla-bko-vendedores'),
    // a tela mostra média OU mediana (escolha local, que não vai na consulta);
    // o arquivo leva as duas
    colunas: () => [
      { titulo: 'VENDEDOR', valor: (l) => l.nome },
      { titulo: 'ENVIOS', valor: (l) => inteiro(l.n) },
      { titulo: 'REPROVADOS', valor: (l) => inteiro(l.reprovadas) },
      { titulo: '% REPROVAÇÃO', valor: (l) => pctBR(l.pctReprovacao) },
      { titulo: 'MÉDIA ATÉ ANÁLISE (HH:MM:SS ÚTEIS)', valor: (l) => horasCsv(l.media) },
      { titulo: 'MEDIANA ATÉ ANÁLISE (HH:MM:SS ÚTEIS)', valor: (l) => horasCsv(l.mediana) },
    ],
    linhas: (flt) => painelSla(flt).triagem.porVendedor,
  },
  'sla-bko-pendentes-cadastro': {
    ...sla('Pendentes de cadastro — enviados no uMov, sem cadastro no Elleven', 'sla-bko-pendentes-cadastro'),
    periodo: RETRATO_DO_AGORA,
    colunas: () => [
      { titulo: 'ETAPA', valor: (l) => l.etapa },
      { titulo: 'ESPERANDO (HH:MM:SS ÚTEIS)', valor: (l) => horasCsv(l.esperaHoras) },
      { titulo: `FORA DO PRAZO (${METAS.cadastro} H)`, valor: (l) => (l.fora ? 'sim' : 'não') },
      { titulo: 'ÚLTIMO ENVIO (A1)', valor: (l) => dataHoraCsv(l.envio) },
      { titulo: 'APROVADO EM', valor: (l) => dataHoraCsv(l.aprovadoEm) },
      { titulo: 'ENVIOS', valor: (l) => inteiro(l.envios) },
      { titulo: 'VENDEDOR', valor: (l) => l.vendedor },
      { titulo: 'ANALISTA', valor: (l) => l.analista },
      { titulo: 'CLIENTE', valor: (l) => l.cliente },
      { titulo: 'TAREFA UMOV', valor: (l) => l.idTarefa },
    ],
    linhas: (flt) => painelSla(flt).cadastro.pendentes.lista,
  },
  'sla-bko-fila-umov': {
    ...sla('Fila no uMov — aguardando análise do BKO', 'sla-bko-fila-umov'),
    periodo: RETRATO_DO_AGORA,
    colunas: () => [
      { titulo: 'TAREFA', valor: (l) => l.idTarefa },
      { titulo: 'ESPERANDO (HH:MM:SS ÚTEIS)', valor: (l) => horasCsv(l.esperaHoras) },
      { titulo: 'ENVIADA EM', valor: (l) => dataHoraCsv(l.envio) },
      { titulo: 'ENVIOS', valor: (l) => inteiro(l.qtdEnvios) },
      { titulo: 'VENDEDOR', valor: (l) => l.vendedor },
      { titulo: 'CLIENTE', valor: (l) => l.cliente },
    ],
    linhas: (flt) => painelSla(flt).fila.umov,
  },
  'sla-bko-fila-elleven': {
    ...sla('Fila no Elleven — cadastradas sem agendamento', 'sla-bko-fila-elleven'),
    periodo: RETRATO_DO_AGORA,
    colunas: () => [
      { titulo: 'PROTOCOLO', valor: (l) => l.protocolo },
      { titulo: 'SEM AGENDAR HÁ (HH:MM:SS ÚTEIS)', valor: (l) => horasCsv(l.esperaHoras) },
      { titulo: 'CANAL', valor: (l) => l.canal },
      { titulo: 'CADASTRO', valor: (l) => dataHoraCsv(l.criadoEm) },
      { titulo: '1º CONTATO', valor: (l) => dataHoraCsv(l.contatoEm) },
      { titulo: 'EQUIPE ATUAL', valor: (l) => l.equipe },
      { titulo: 'STATUS', valor: (l) => l.statusProtocolo },
      { titulo: 'CLIENTE', valor: (l) => l.cliente },
    ],
    linhas: (flt) => painelSla(flt).fila.elleven,
  },
};

/**
 * Cada conjunto lê os filtros da SUA tela. A tela de exportações manda a query
 * inteira e quem decide o que é filtro é o conjunto — se ela decidisse, um dia
 * alguém acrescentaria um conjunto novo e ele receberia `de`/`ate` de vendas
 * sem ninguém notar, exportando o recorte errado em silêncio.
 */
export function filtrosDoConjunto(conjunto, query = {}, equipesPermitidas = null) {
  // `equipesPermitidas` é o escopo de equipe da pessoa. Os conjuntos comerciais já o
  // recebem pelo `equipe` da query (o middleware reescreve); Relatórios e SLA têm os
  // próprios campos e o recebem aqui — o arquivo não pode ver mais que a tela.
  if (conjunto?.escopo === 'condominios') return parseFiltrosCondominios(query);
  if (conjunto?.escopo === 'leads') return parseFiltrosLeads(query);
  if (conjunto?.escopo === 'negociacoes') return parseFiltrosNegociacoes(query);
  if (conjunto?.escopo === 'campanhas') return parseFiltrosCampanhas(query);
  if (conjunto?.escopo === 'relatorios-geral') return parseFiltrosGeral(query, equipesPermitidas);
  if (conjunto?.escopo === 'relatorios-pesquisa') return parseFiltrosPesquisa(query);
  if (conjunto?.escopo === 'sla') return parseFiltrosSla(query, equipesPermitidas);
  if (conjunto?.escopo === 'desempenho') {
    // a mesma leitura da rota /desempenho: o que não for "cidade" é vendedor
    return { ...parseFiltrosDesempenho(query), por: query.por === 'cidade' ? 'cidade' : 'vendedor' };
  }
  return parseFilters(query);
}

/**
 * Se o modelo do conjunto já carregou. Sem esta checagem, exportar antes da carga
 * baixava um CSV só com o cabeçalho — que se lê como "não há registro", não como
 * "o dado ainda não chegou".
 */
export const conjuntoPronto = (conjunto) => !conjunto?.pronto || conjunto.pronto();

/** `<arquivo>_<periodo>`, a forma dos nomes que a tela também usa (ver `baixarCSV`). */
function nomeDoArquivo(conjunto, flt) {
  const arquivo = typeof conjunto.arquivo === 'function' ? conjunto.arquivo(flt) : conjunto.arquivo;
  const datas = conjunto.periodo ? conjunto.periodo(flt) : [flt.de, flt.ate];
  const periodo = datas.filter(Boolean).join('_a_') || 'completo';
  return `${arquivo}_${periodo}.csv`;
}

export function listarConjuntos(usuarioPodeVer, query, equipesPermitidas = null) {
  return Object.entries(CONJUNTOS)
    .filter(([, c]) => !c.soNaTela && usuarioPodeVer(c.tela))
    .map(([id, c]) => {
      const flt = filtrosDoConjunto(c, query, equipesPermitidas);
      const colunas = c.colunas(flt);
      // a contagem já sai aqui: o usuário precisa saber o tamanho antes de baixar
      let linhas = null;
      try {
        linhas = c.linhas(flt).length;
      } catch { /* se falhar, a tela mostra a amostra sob demanda */ }
      return {
        id,
        titulo: c.titulo,
        descricao: c.descricao,
        tela: c.tela,
        linhas,
        colunas: colunas.length,
        campos: colunas.map((col) => col.titulo),
      };
    });
}

/** Primeiras linhas do conjunto, já formatadas como sairão no arquivo. */
export function gerarAmostra(id, flt, limite = 8) {
  const conjunto = CONJUNTOS[id];
  if (!conjunto) throw new Error(`Conjunto desconhecido: ${id}`);
  const lim = Math.min(Math.max(Number(limite) || 8, 1), 50);
  const colunas = conjunto.colunas(flt);
  const todas = conjunto.linhas(flt);
  return {
    colunas: colunas.map((c) => c.titulo),
    linhas: todas.slice(0, lim).map((l) => colunas.map((c) => c.valor(l))),
    total: todas.length,
    exibindo: Math.min(lim, todas.length),
  };
}

export function gerarCSV(id, flt) {
  const conjunto = CONJUNTOS[id];
  if (!conjunto) throw new Error(`Conjunto desconhecido: ${id}`);
  const colunas = conjunto.colunas(flt);
  const linhas = conjunto.linhas(flt);
  return {
    csv: paraCSV(colunas, linhas),
    linhas: linhas.length,
    nome: nomeDoArquivo(conjunto, flt),
  };
}
