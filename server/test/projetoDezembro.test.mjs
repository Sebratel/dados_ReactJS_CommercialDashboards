/**
 * PROJETO DEZEMBRO — os dois tipos de atendimento novos do Voalle:
 *
 *   1322  #HR - TEC - Instalação de Fibra / PROJETO DEZEMBRO
 *   1323  TEC - Instalação de Fibra / PROJETO DEZEMBRO
 *
 * Os `.sql` rodam no Voalle, então não há como executá-los aqui. O que estes testes
 * travam é a LISTA de tipos de cada consulta: esquecer um dos pontos faz a venda do
 * projeto sumir só de uma tela (ou contar como TELEFONIA), sem erro nenhum.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const lerSql = (nome) => readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'sql', nome), 'utf8');

const BASE = lerSql('base.sql');
const ALOC = lerSql('aloc.sql');
const SLA = lerSql('sla_bko.sql');

/** Todas as listas `it.id IN (...)` do arquivo, já como conjuntos de ids. */
const listas = (sql, campo) => [...sql.matchAll(new RegExp(`${campo}\\s+IN\\s*\\(([^)]*)\\)`, 'gi'))]
  .map((m) => new Set(m[1].split(',').map((x) => x.replace(/['\s]/g, '')).filter(Boolean)));

test('base.sql: a venda do projeto entra na carga e conta como FIBRA', () => {
  const todas = listas(BASE, 'it\\.id');
  const carga = todas.find((l) => l.has('275') && l.has('1254')); // o WHERE: traz também telefonia
  assert.ok(carga.has('1322') && carga.has('1323'), 'WHERE sem os tipos novos');

  const fibra = todas.find((l) => l.has('1136') && !l.has('275') && l.has('1254'));
  assert.ok(fibra.has('1322') && fibra.has('1323'),
    'sem isso a venda cairia no ELSE e viraria TELEFONIA');
  assert.ok(!fibra.has('249'), 'rádio não pode vazar para a lista de fibra');
});

test('base.sql: 1322 e 1323 entram na marca de tipo padrão das canceladas', () => {
  const padrao = listas(BASE, 'bool_or\\(it\\.id')[0];
  assert.ok(padrao.has('1322') && padrao.has('1323'), '#HR só sinaliza urgência: os dois entram');
  // os #HR antigos seguem fora, como no relatório de origem
  assert.ok(!padrao.has('1254') && !padrao.has('1255'));
});

test('aloc.sql: a data de ativação do projeto sai da saída do equipamento', () => {
  const todas = listas(ALOC, 'it\\.id');
  // as duas listas do CASE (fibra/rádio: out_date) + o WHERE
  assert.equal(todas.length, 3);
  for (const l of todas) {
    assert.ok(l.has('1322') && l.has('1323'), `lista sem os tipos novos: ${[...l]}`);
  }
  // fibra e rádio usam out_date; telefonia (275/1011) usa a conclusão do atendimento
  const doCase = todas.filter((l) => !l.has('275'));
  assert.equal(doCase.length, 2, 'os tipos novos não podem ir para o ramo da telefonia');
});

test('sla_bko.sql: os tipos novos entram pelo id, sem depender do título exato', () => {
  const cte = SLA.slice(SLA.search(/WITH\s+tipos_fibra/i), SLA.search(/assignments_filtradas\s+AS/i));
  assert.match(cte, /OR\s+id\s+IN\s*\(\s*1322\s*,\s*1323\s*\)/i);
  // a regra do título exato continua valendo para a lista original
  assert.match(cte, /TRIM\(title\)\s+IN\s*\(\s*'#HR - TEC - Instalação de Fibra'/i);
  // Cortesia, Rádio e Telefonia continuam fora
  assert.doesNotMatch(cte, /OR\s+id\s+IN\s*\([^)]*\b(249|275|1011|1015)\b/i);
});
