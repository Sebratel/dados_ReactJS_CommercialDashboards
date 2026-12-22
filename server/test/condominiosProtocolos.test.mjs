/**
 * PROTOCOLOS DE ADEQUAÇÃO DE CONDOMÍNIO — os dois blocos do fim da tela Condomínios.
 *
 * O que se segura aqui:
 *   1. quem separa os blocos é a categoria 3: viabilidade de um lado, ordem vertical e
 *      ordem horizontal juntas do outro;
 *   2. os em aberto vêm primeiro, e dentro de cada grupo o mais recente antes;
 *   3. "ainda não carregou" não se confunde com "não existe protocolo";
 *   4. o assunto mostra o condomínio, e nunca o nome de quem abriu no lugar dele.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.AUTH_ENABLED = 'false';
process.env.DB_VOALLE_HOST = 'inexistente';
process.env.DB_VOALLE_DATABASE = 'inexistente';
process.env.DB_MARIA_HOST = 'inexistente';

const {
  assuntoDoProtocolo, erroProtocolos, protocolosCondominios, protocolosProntos,
  setFonteCondominios, setFonteErroCondominios,
} = await import('../src/model/condominios.js');

const VIABILIDADE = 1014;
const VERTICAL = 1010;
const HORIZONTAL = 1009;

/** Linha no formato da consulta: o driver devolve int8 como texto. */
const linha = (categoria, protocolo, abertura, aberto = false) => ({
  categoria_id: String(categoria),
  categoria: `CATEGORIA ${categoria}`,
  protocolo: String(protocolo),
  titulo: `Protocolo ${protocolo} - RESIDENCIAL ${protocolo} - FULANA`,
  tipo: 'Tipo',
  catalogo: 'Catálogo',
  cliente: null,
  status: aberto ? 'Andamento' : 'Encerrado',
  aberto,
  responsavel: null,
  abertura,
  conclusao: aberto ? null : abertura,
});

test('antes da carga não está pronto; a falha da consulta fica visível', () => {
  assert.equal(protocolosProntos(), false);
  assert.equal(erroProtocolos(), null);
  setFonteErroCondominios('protocolos', new Error('timeout'));
  assert.equal(protocolosProntos(), false);
  assert.equal(erroProtocolos(), 'timeout');
});

test('a categoria 3 separa os blocos, com os em aberto no topo', () => {
  setFonteCondominios('protocolos', [
    linha(VERTICAL, 999999, '2026-04-20'),
    linha(HORIZONTAL, 1000001, '2026-04-20'),
    linha(VIABILIDADE, 1958823, '2026-12-21', true),
    linha(VERTICAL, 1507868, '2026-01-12', true),
    linha(HORIZONTAL, 1647856, '2026-05-12', true),
  ]);
  const { blocos } = protocolosCondominios();
  assert.equal(protocolosProntos(), true);
  assert.equal(erroProtocolos(), null);
  assert.deepEqual(blocos.ordens.linhas.map((l) => l.protocolo), [1647856, 1507868, 1000001, 999999]);
  assert.deepEqual([blocos.ordens.total, blocos.ordens.abertos], [4, 2]);
  assert.deepEqual(blocos.viabilidade.linhas.map((l) => l.protocolo), [1958823]);
});

test('sem protocolo o bloco vem vazio, não ausente', () => {
  setFonteCondominios('protocolos', []);
  const { blocos } = protocolosCondominios();
  assert.equal(protocolosProntos(), true);
  assert.deepEqual(blocos.ordens, { total: 0, abertos: 0, linhas: [] });
});

test('o assunto fica com o nome do condomínio', () => {
  const padrao = { tipo: 'Infra - Ordem Vertical  PP', catalogo: 'Ordem PP' };
  const titulo = 'Protocolo 1934261 - Infra - Ordem Vertical PP / Ordem PP - CONDOMINIO TOULOUSE';
  assert.equal(assuntoDoProtocolo({ ...padrao, titulo, cliente: 'CONDOMINIO TOULOUSE' }), 'CONDOMINIO TOULOUSE');
  assert.equal(
    assuntoDoProtocolo({ ...padrao, titulo: 'Protocolo 1572247 - ED.  TORRE CORAL - FULANA', cliente: null }),
    'ED. TORRE CORAL - FULANA',
  );
  assert.equal(assuntoDoProtocolo({ titulo: null }), '');
});

test('sem cliente o título padrão fica: o que sobraria é o nome de quem abriu', () => {
  assert.equal(
    assuntoDoProtocolo({
      titulo: 'Protocolo 1877185 - Infra - Viabilidade / Viabilidade - FULANA',
      tipo: 'Infra - Viabilidade',
      catalogo: 'Viabilidade',
      cliente: null,
    }),
    'Infra - Viabilidade / Viabilidade - FULANA',
  );
});
