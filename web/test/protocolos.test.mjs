/**
 * SELETOR DE STATUS dos dois blocos de protocolos da tela Condomínios.
 *
 * O que se segura aqui:
 *   1. todo status que existe nos dados tem botão, com a contagem certa;
 *   2. "Em aberto" é o grupo que o servidor marcou, e não um status do Voalle;
 *   3. o CSV leva todas as linhas do status escolhido, e não só as que cabem no bloco.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { tabelaParaCSV } from '../src/exportar.js';
import { EM_ABERTO, TODOS, filtrarPorStatus, opcoesDeStatus } from '../src/protocolos.js';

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

test('os botões são os grupos, depois os status em aberto e por fim os finalizados', () => {
  assert.deepEqual(opcoesDeStatus(LINHAS).map(({ nome, n }) => [nome, n]), [
    ['Todos', 254],
    ['Em aberto', 10],
    ['Abertura', 3],
    ['Andamento', 6],
    ['Cancelado', 6],
    ['Encerrado', 238],
  ]);
});

test('cada botão mostra exatamente as linhas que ele conta', () => {
  for (const { id, nome, n } of opcoesDeStatus(LINHAS)) {
    assert.equal(filtrarPorStatus(LINHAS, id).length, n, nome);
  }
  assert.ok(filtrarPorStatus(LINHAS, EM_ABERTO).every((l) => l.aberto));
});

test('sem protocolo, os dois grupos continuam lá, zerados', () => {
  assert.deepEqual(opcoesDeStatus([]).map(({ id, n }) => [id, n]), [[TODOS, 0], [EM_ABERTO, 0]]);
});

test('o CSV leva todas as linhas do status, e não só as visíveis no bloco', () => {
  const colunas = [{ key: 'protocolo', titulo: 'PROTOCOLO' }, { key: 'status', titulo: 'STATUS' }];
  const linhasDoCSV = (status) => tabelaParaCSV(colunas, filtrarPorStatus(LINHAS, status))
    .trimEnd().split('\r\n').length - 1;
  assert.equal(linhasDoCSV(TODOS), 254);
  assert.equal(linhasDoCSV('Encerrado'), 238);
  assert.equal(linhasDoCSV(EM_ABERTO), 10);
});
