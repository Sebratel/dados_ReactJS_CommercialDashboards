/**
 * SELETOR DE STATUS dos dois blocos de protocolos da tela Condomínios.
 *
 * O que se segura aqui:
 *   1. todo status que existe nos dados tem botão, com a contagem certa;
 *   2. dá para combinar quantos status quiser, e um não desmarca o outro;
 *   3. "Em aberto" é o grupo que o servidor marcou, e acompanha status que surgir depois;
 *   4. o CSV leva todas as linhas da seleção, e não só as que cabem no bloco.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { tabelaParaCSV } from '../src/exportar.js';
import {
  EM_ABERTO, TODOS, alternarStatus, filtrarPorStatus, nomeDaSelecao, opcoesDeStatus, statusAceso,
} from '../src/protocolos.js';

const varias = (n, status, aberto) => Array.from({ length: n }, (_, i) => ({
  protocolo: i + 1, status, aberto,
}));

const LINHAS = [
  ...varias(6, 'Andamento', true),
  ...varias(3, 'Abertura', true),
  ...varias(1, '', true),
  ...varias(238, 'Encerrado', false),
  ...varias(6, 'Cancelado', false),
];
const OPCOES = opcoesDeStatus(LINHAS);

/** Clica nos botões pelo nome, em sequência, a partir de "Todos". */
const clicar = (...nomes) => nomes.reduce(
  (selecao, nome) => alternarStatus(selecao, OPCOES.find((o) => o.nome === nome), OPCOES), [],
);
const acesos = (selecao) => OPCOES.filter((o) => statusAceso(selecao, o)).map((o) => o.nome);
const quantas = (selecao) => filtrarPorStatus(LINHAS, selecao).length;

test('os botões são os atalhos, depois os status em aberto e por fim os finalizados', () => {
  assert.deepEqual(OPCOES.map(({ nome, n }) => [nome, n]), [
    ['Todos', 254],
    ['Em aberto', 10],
    ['Abertura', 3],
    ['Andamento', 6],
    ['Sem status', 1],
    ['Cancelado', 6],
    ['Encerrado', 238],
  ]);
});

test('cada botão sozinho mostra exatamente as linhas que ele conta', () => {
  for (const { nome, n } of OPCOES) assert.equal(quantas(clicar(nome)), n, nome);
});

test('dá para marcar mais de um status, e as linhas somam', () => {
  const selecao = clicar('Andamento', 'Cancelado', 'Abertura');
  assert.deepEqual(acesos(selecao), ['Abertura', 'Andamento', 'Cancelado']);
  assert.equal(quantas(selecao), 15);
});

test('clicar de novo desmarca só aquele; sem nenhum marcado volta para "Todos"', () => {
  assert.deepEqual(acesos(clicar('Andamento', 'Cancelado', 'Andamento')), ['Cancelado']);
  assert.deepEqual(acesos(clicar('Andamento', 'Andamento')), ['Todos']);
  assert.deepEqual(acesos(clicar('Andamento', 'Cancelado', 'Todos')), ['Todos']);
});

test('"Em aberto" acende todos os abertos, e dá para tirar um deles', () => {
  assert.deepEqual(acesos(clicar('Em aberto')), ['Em aberto', 'Abertura', 'Andamento', 'Sem status']);
  const semAndamento = clicar('Em aberto', 'Andamento');
  assert.deepEqual(acesos(semAndamento), ['Abertura', 'Sem status']);
  assert.equal(quantas(semAndamento), 4);
});

test('"Em aberto" combina com finalizado, e desmarcar um não mexe no outro', () => {
  assert.equal(quantas(clicar('Em aberto', 'Cancelado')), 16);
  assert.deepEqual(acesos(clicar('Em aberto', 'Cancelado', 'Em aberto')), ['Cancelado']);
  assert.deepEqual(acesos(clicar('Em aberto', 'Cancelado', 'Cancelado')),
    ['Em aberto', 'Abertura', 'Andamento', 'Sem status']);
});

test('marcar um a um todos os abertos é o mesmo que "Em aberto"', () => {
  assert.deepEqual(clicar('Abertura', 'Andamento', 'Sem status'), [EM_ABERTO]);
});

test('"Em aberto" pega também o status que só surgiu depois do clique', () => {
  const depois = [...LINHAS, ...varias(2, 'Visita 1', true)];
  assert.equal(filtrarPorStatus(depois, clicar('Em aberto')).length, 12);
});

test('o texto da seleção lista até três nomes', () => {
  assert.equal(nomeDaSelecao(clicar('Cancelado', 'Andamento'), OPCOES), 'Andamento, Cancelado');
  assert.equal(nomeDaSelecao(clicar('Em aberto', 'Cancelado'), OPCOES), 'Em aberto, Cancelado');
  assert.equal(nomeDaSelecao(clicar('Abertura', 'Andamento', 'Cancelado', 'Encerrado'), OPCOES), '4 status');
});

test('sem protocolo, os dois atalhos continuam lá, zerados', () => {
  assert.deepEqual(opcoesDeStatus([]).map(({ id, n }) => [id, n]), [[TODOS, 0], [EM_ABERTO, 0]]);
});

test('o CSV leva todas as linhas da seleção, e não só as visíveis no bloco', () => {
  const colunas = [{ key: 'protocolo', titulo: 'PROTOCOLO' }, { key: 'status', titulo: 'STATUS' }];
  const linhasDoCSV = (selecao) => tabelaParaCSV(colunas, filtrarPorStatus(LINHAS, selecao))
    .trimEnd().split('\r\n').length - 1;
  assert.equal(linhasDoCSV(clicar('Todos')), 254);
  assert.equal(linhasDoCSV(clicar('Encerrado')), 238);
  assert.equal(linhasDoCSV(clicar('Encerrado', 'Andamento')), 244);
});
