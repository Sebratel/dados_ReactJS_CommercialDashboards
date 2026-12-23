/**
 * Seletor de status dos dois blocos de protocolos da tela Condomínios.
 *
 * As opções saem dos dados, e não de uma lista fixa: o Voalle tem mais de cem status e
 * os destes protocolos mudam conforme o andamento ("Visita 1", "Retorno 1"…). Com lista
 * fixa, um status novo ficaria sem botão e o protocolo só apareceria em "Todos".
 */

/** Os dois grupos que não são status do Voalle; o "*" evita colidir com um título. */
export const TODOS = '*';
export const EM_ABERTO = '*aberto';

/**
 * `[{ id, nome, n }]`: os dois grupos, depois os status em aberto e por fim os
 * finalizados, em ordem alfabética — pela contagem, os botões trocariam de lugar
 * de um dia para o outro.
 */
export function opcoesDeStatus(linhas) {
  const porStatus = new Map();
  for (const { status, aberto } of linhas) {
    if (!status) continue; // sem status no Voalle: fica em "Todos" e em "Em aberto"
    if (!porStatus.has(status)) porStatus.set(status, { id: status, nome: status, n: 0, aberto });
    porStatus.get(status).n += 1;
  }
  return [
    { id: TODOS, nome: 'Todos', n: linhas.length },
    { id: EM_ABERTO, nome: 'Em aberto', n: linhas.filter((l) => l.aberto).length },
    ...[...porStatus.values()]
      .sort((a, b) => Number(b.aberto) - Number(a.aberto) || a.nome.localeCompare(b.nome, 'pt-BR'))
      .map(({ id, nome, n }) => ({ id, nome, n })),
  ];
}

export function filtrarPorStatus(linhas, status) {
  if (status === TODOS) return linhas;
  if (status === EM_ABERTO) return linhas.filter((l) => l.aberto);
  return linhas.filter((l) => l.status === status);
}
