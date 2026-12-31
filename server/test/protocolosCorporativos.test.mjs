/**
 * PROTOCOLOS CORPORATIVOS (B2B) — tipos 1297, 1331, 1332, 1333, 1335 e 1336.
 *
 * Quatro coisas quebrariam caladas e são o que estes testes travam:
 *
 *   1. a regra de ativação (relato "Sim" antes da saída de equipamento), que precisa
 *      bater com o relatório diário do n8n;
 *   2. o Canal "Corporativo", que vem do tipo do protocolo e não do vendedor;
 *   3. não vazar para venda, meta, premiação ou rampagem;
 *   4. a única exceção: no Resumo de vendas entra um por CONTRATO, sem contar de novo
 *      quem já é venda pelos tipos antigos.
 *
 * O `.sql` roda no Voalle, então dele só dá para travar a estrutura.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

process.env.AUTH_ENABLED = 'false';
process.env.DB_VOALLE_HOST = 'inexistente';
process.env.DB_VOALLE_DATABASE = 'inexistente';
process.env.DB_MARIA_HOST = 'inexistente';

const { build, getState, setSource } = await import('../src/model/store.js');
const { parseFilters, premiacoes, rampagem, rows } = await import('../src/model/measures.js');
const { painelAtivacoes, painelDiretoria, painelVendas } = await import('../src/model/paineis.js');
const {
  construirRelatorios, filtrosGeral, filtrosResumo, painelDiario, painelEquipes, painelGeral, painelResumo,
  parseFiltrosDiario, parseFiltrosEquipes, parseFiltrosGeral, parseFiltrosResumo,
} = await import('../src/model/relatorios.js');
const { gerarCSV } = await import('../src/model/exportar.js');

const SQL = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'sql', 'protocolos_corporativos.sql'), 'utf8')
  .replace(/^\s*--.*$/gm, '');

// ------------------------------------------------------------------ consulta
test('a consulta traz exatamente os seis tipos corporativos', () => {
  const ids = SQL.match(/it\.id\s+IN\s*\(([^)]*)\)/i)[1].split(',').map((x) => x.trim());
  assert.deepEqual(ids, ['1297', '1331', '1332', '1333', '1335', '1336']);
});

test('o relato com "Sim" vence a saída de equipamento', () => {
  // a ordem dentro do COALESCE É a regra de prioridade
  const ordens = [...SQL.matchAll(/COALESCE\((pr|pp)\.\w+,\s*(pr|pp)\.\w+\)/g)].map((m) => `${m[1]},${m[2]}`);
  assert.deepEqual(ordens, ['pr,pp']);
  assert.match(SQL, /COALESCE\(r\.final_date,\s*r\.beginning_date\)/);
  assert.match(SQL, /=\s*'sim'/);
});

test('cada data tem o seu corte: a anterior à janela vem nula', () => {
  assert.match(SQL, /CASE WHEN at\.data_ativacao >= \$1::date THEN at\.data_ativacao END/);
  assert.match(SQL, /CASE WHEN c\.created > \$1::date THEN c\.created::date END/);
  // e a linha sai se QUALQUER uma das duas cair na janela
  assert.match(SQL, /WHERE at\.data_ativacao >= \$1::date\s+OR c\.created > \$1::date/);
});

test('a consulta não exige protocolo encerrado nem contrato ativo', () => {
  const filtro = SQL.slice(SQL.lastIndexOf('WHERE'));
  assert.doesNotMatch(filtro, /v_status|conclusion_date|cancellation/i);
});

test('a leitura do relato entende o HTML e a primeira resposta depois da pergunta', () => {
  // o mesmo padrão da consulta, em JS: garante que ele lê os formatos reais do relato
  const padrao = SQL.match(/FROM '\(\?i\)([^']+)'/)[1];
  const responder = (html) => {
    const texto = html.replaceAll('&nbsp;', ' ').replace(/\u00a0/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
    return texto.match(new RegExp(padrao, 'i'))?.[1]?.toLowerCase() ?? null;
  };
  assert.equal(responder('<p>Foi feita a instalação?&nbsp;<b>Sim</b></p>'), 'sim');
  assert.equal(responder('<p>Foi feita a instalação? : SIM, tudo certo</p>'), 'sim');
  assert.equal(responder('<p>Foi feita a instalação? Não</p>'), 'não');
  assert.equal(responder('<p>Visita remarcada</p>'), null);
});

// -------------------------------------------------------------------- modelo
const venda = (over = {}) => ({
  clientes: 'MARIA DE SOUZA', contrato: '4001', protocolo: 1, cidade: 'CANOAS', bairro: 'CENTRO',
  vendedor: 'ANA SOUZA', regiao_vendedor: '', status_contrato: 'Normal', status_cancelamento: '',
  canal: 'PAP', tecnologia: 'FIBRA', tipo_solicitacao: 'TEC - Instalação de Fibra', tem_tipo_padrao: true,
  valor: 100, data_criacao_contrato: '2026-10-01', hora_criacao: '10:00', cadastro_cliente: '2026-10-01',
  data_cancelado: null, created_key: 'K-4001', ...over,
});
const corp = (over = {}) => ({
  protocolo: '9001', tipo_solicitacao: 'TEC-CORP-ATIVACAO', data_ativacao: '2026-10-10',
  contrato: '7001', cliente: 'EMPRESA X', cidade: 'ESTEIO', bairro: 'CENTRO', cadastro_cliente: '2017-01-13',
  data_criacao_contrato: '2026-10-02',
  vendedor: 'ANA SOUZA', regiao_vendedor: '', canal: 'Corporativo', status_contrato: 'Normal',
  status_cancelamento: '', data_cancelado: null, valor: 610, ...over,
});

function montar(corporativo) {
  setSource('base', [venda()]);
  setSource('aloc', [{ contrato: '4001', cliente: 'MARIA DE SOUZA', data_ativacao: '2026-10-05' }]);
  setSource('phone', []);
  setSource('pagto', []);
  // ANA é do Canal Interno e está no RH: é por ela que a tag, a premiação e a rampagem são postas à prova
  setSource('teams', [{ vendedores: 'ANA SOUZA', equipes: 'EQUIPE A', situacao: 'Interno', ativo: 'TRUE' }]);
  setSource('sellers', [{ vendedor: 'ANA SOUZA', admissao: '2026-09-20', email: '' }]);
  setSource('senior', [{ seller: 'ANA SOUZA', admission_date: '2026-09-20', position: 'VENDEDOR', email: '' }]);
  setSource('corporativo', corporativo);
  build();
}
const outubro = (q = {}) => parseFilters({ de: '2026-10-01', ate: '2026-10-31', ...q });

test('conta uma ativação por protocolo, mesmo no mesmo contrato', () => {
  montar([corp(), corp({ protocolo: '9002', data_ativacao: '2026-10-11' })]);
  assert.equal(rows('ativos', outubro({ situacao: 'Corporativo' })).length, 2);
  assert.equal(painelAtivacoes(outubro(), 'mes').kpis.totalAtivos, 3, '1 do B2C + 2 corporativas');
});

test('o mês é o da data de ativação', () => {
  montar([corp({ data_ativacao: '2026-11-02' })]);
  assert.equal(rows('ativos', outubro({ situacao: 'Corporativo' })).length, 0);
  assert.equal(rows('ativos', parseFilters({ de: '2026-11-01', ate: '2026-11-30' })).length, 1);
});

test('o Canal é Corporativo mesmo com vendedor de outro canal', () => {
  montar([corp()]);
  assert.ok(getState().dims.situacoes.includes('Corporativo'), 'a opção tem que existir no seletor');
  assert.deepEqual(rows('ativos', outubro({ situacao: 'Interno' })).map((f) => f.contrato), ['4001'],
    'a venda corporativa da ANA não pode cair em Interno');
  assert.deepEqual(rows('ativos', outubro({ situacao: 'Corporativo' })).map((f) => f.contrato), ['7001']);
  // a equipe continua sendo a do vendedor: é ela que o escopo de acesso usa
  assert.equal(getState().corporativos[0].equipe, 'EQUIPE A');
});

test('sem ativação corporativa carregada, o seletor não oferece a opção', () => {
  montar([]);
  assert.deepEqual(getState().dims.situacoes, ['Interno']);
});

test('não conta como venda nem mexe no valor vendido', () => {
  montar([]);
  const antes = painelDiretoria(outubro(), 'mes').kpis;
  const vendasAntes = painelVendas(outubro(), 'mes').kpis;
  montar([corp()]);
  const depois = painelDiretoria(outubro(), 'mes').kpis;
  assert.equal(depois.totalAtivos, antes.totalAtivos + 1);
  for (const campo of ['totalVendas', 'valorTicket', 'mediaVendas', 'totalPagantes', 'valorPagantes']) {
    assert.equal(depois[campo], antes[campo], campo);
  }
  assert.equal(painelVendas(outubro(), 'mes').kpis.totalVendas, vendasAntes.totalVendas);
  assert.equal(getState().facts.length, 1, 'a tabela de fatos continua com uma linha por contrato');
});

test('não entra na premiação nem na rampagem', () => {
  // na rampagem o período escolhe pela ADMISSÃO: setembro traz a ANA, e os 90 dias dela cobrem outubro
  const daAna = parseFilters({ de: '2026-09-01', ate: '2026-09-30' });
  montar([]);
  const premio = premiacoes(outubro());
  const novatos = rampagem(daAna, 'mes');
  assert.equal(novatos.tabela[0]?.ativos, 1, 'o exemplo precisa ter a ANA em rampagem, senão o teste não prova nada');
  montar([corp(), corp({ protocolo: '9002' }), corp({ protocolo: '9003' })]);
  assert.deepEqual(premiacoes(outubro()), premio, 'premiação é dinheiro: a faixa não pode mudar');
  assert.deepEqual(rampagem(daAna, 'mes'), novatos);
});

// --------------------------------------------------------- Resumo de vendas
const resumo = (q = {}, escopo = null) => painelResumo(
  parseFiltrosResumo({ vde: '2026-10-01', vate: '2026-10-31', ...q }, escopo));

test('no Resumo de vendas entra um por contrato, na data de criação', () => {
  montar([corp(), corp({ protocolo: '9002', data_ativacao: '2026-11-20' })]);
  construirRelatorios();
  const { cartoes, total } = resumo();
  assert.equal(cartoes.contratos, 2, 'a venda da MARIA + o contrato 7001, que tem dois protocolos');
  assert.equal(cartoes.valor, 710, 'a mensalidade conta uma vez');
  assert.deepEqual(total.periodos, ['2026-10'], 'a ativação de novembro não cria venda em novembro');
  assert.equal(resumo({ vsit: 'Corporativo' }).cartoes.contratos, 1);
  assert.equal(resumo({ vsit: 'Interno' }).cartoes.contratos, 1);
});

test('no Resumo, contrato corporativo ainda não ativado também conta', () => {
  montar([corp({ data_ativacao: null })]);
  construirRelatorios();
  assert.equal(resumo({ vsit: 'Corporativo' }).cartoes.contratos, 1);
  assert.equal(rows('ativos', outubro({ situacao: 'Corporativo' })).length, 0, 'e segue fora das ativações');
});

test('contrato que já é venda pelos tipos antigos não conta duas vezes', () => {
  montar([corp({ contrato: '4001', cliente: 'MARIA DE SOUZA' })]);
  construirRelatorios();
  assert.equal(resumo().cartoes.contratos, 1);
});

test('contrato criado antes da janela só entra como ativação', () => {
  montar([corp({ data_criacao_contrato: null })]);
  construirRelatorios();
  assert.equal(resumo({ vde: '', vate: '' }).cartoes.contratos, 1, 'só a venda da MARIA');
  assert.equal(rows('ativos', outubro({ situacao: 'Corporativo' })).length, 1);
});

test('os seletores do Resumo oferecem os valores corporativos, e só os do Resumo', () => {
  montar([corp()]);
  construirRelatorios();
  const f = filtrosResumo();
  assert.ok(f.situacoes.includes('Corporativo') && f.situacoes.includes('Interno'));
  assert.ok(f.tipos.includes('TEC-CORP-ATIVACAO') && f.cidades.includes('ESTEIO'));
  assert.ok(!filtrosGeral().situacoes.includes('Corporativo'), 'na Geral devolveria tela vazia');
});

test('o escopo de equipe vale para os corporativos do Resumo', () => {
  montar([corp()]);
  construirRelatorios();
  assert.equal(resumo({}, ['EQUIPE A']).cartoes.contratos, 2);
  assert.equal(resumo({}, ['EQUIPE B']).cartoes.contratos, 0);
  assert.ok(!filtrosResumo(['EQUIPE B']).situacoes.includes('Corporativo'));
});

test('as outras abas de Relatórios não mudam, a começar pela meta do Diário', () => {
  const periodo = { rde: '2026-10-01', rate: '2026-10-31', qde: '2026-10-01', qate: '2026-10-31', dde: '2026-10-01', date: '2026-10-31' };
  const foto = () => {
    construirRelatorios();
    return {
      geral: painelGeral(parseFiltrosGeral(periodo)).cartoes,
      equipes: painelEquipes(parseFiltrosEquipes(periodo)).totais,
      diario: painelDiario(parseFiltrosDiario(periodo)).fibra,
    };
  };
  montar([]);
  const antes = foto();
  assert.equal(antes.diario.cartoes.ativos, 1, 'o exemplo precisa ter ativação no período');
  montar([corp()]);
  assert.deepEqual(foto(), antes);
});

test('o valor do contrato não se repete a cada protocolo', () => {
  montar([corp({ protocolo: '9002', data_ativacao: '2026-10-12' }), corp()]);
  const valores = Object.fromEntries(getState().corporativos.map((f) => [f.protocolo, f.valor]));
  assert.deepEqual(valores, { 9001: 610, 9002: 0 }, 'fica no primeiro protocolo ativado');
});

test('contrato já ativado por um tipo antigo não soma o valor de novo', () => {
  const mesmoContrato = { contrato: '4001', cliente: 'MARIA DE SOUZA', valor: 100 };
  montar([corp(mesmoContrato)]);
  const ativos = rows('ativos', outubro());
  assert.equal(ativos.length, 2, 'a quantidade segue uma por protocolo');
  assert.equal(ativos.reduce((a, f) => a + f.valor, 0), 100, 'a mensalidade conta uma vez');
  const { kpis } = painelAtivacoes(outubro(), 'mes');
  assert.equal(kpis.totalAtivos, 2);

  // sem a ativação antiga não há repetição: o valor fica na corporativa
  montar([corp(mesmoContrato)]);
  setSource('aloc', []);
  build();
  assert.deepEqual(rows('ativos', outubro()).map((f) => [f.corporativo, f.valor]), [[true, 100]]);
});

test('o CSV de ativações traz o protocolo e o tipo, para conferir com o n8n', async () => {
  montar([corp(), corp({ protocolo: '9002', tipo_solicitacao: 'TEC-CORP-ATIVACAO-LINK PME' })]);
  const saida = await gerarCSV('ativacoes', outubro({ situacao: 'Corporativo' }));
  const texto = typeof saida === 'string' ? saida : (saida.csv ?? saida.conteudo ?? saida.texto);
  assert.match(texto, /PROTOCOLO;TIPO SOLICITAÇÃO/);
  assert.match(texto, /9001;TEC-CORP-ATIVACAO\b/);
  assert.match(texto, /9002;TEC-CORP-ATIVACAO-LINK PME/);
});
