/**
 * Seletor de status dos dois blocos de protocolos da tela Condomínios.
 *
 * As opções saem dos dados, e não de uma lista fixa: o Voalle tem mais de cem status e
 * os destes protocolos mudam conforme o andamento ("Visita 1", "Retorno 1"…). Com lista
 * fixa, um status novo ficaria sem botão e o protocolo só apareceria em "Todos".
 *
 * A SELEÇÃO é uma lista de ids, e aceita quantos status a pessoa quiser. Vazia = todos.
 * "Em aberto" é guardado como grupo, e não como a lista dos status abertos de agora: a
 * tela se atualiza sozinha, e um protocolo que passasse de "Andamento" para um status
 * que ainda não existia sumiria da vista de quem pediu "Em aberto".
 */

/** Os dois atalhos, que não são status do Voalle; o "*" evita colidir com um título. */
export const TODOS = '*';
export const EM_ABERTO = '*aberto';

/**
 * `[{ id, nome, n, aberto }]`: os dois atalhos, depois os status em aberto e por fim os
 * finalizados, em ordem alfabética — pela contagem, os botões trocariam de lugar de um
 * dia para o outro.
 */
export function opcoesDeStatus(linhas) {
  const porStatus = new Map();
  for (const { status, aberto } of linhas) {
    if (!porStatus.has(status)) {
      porStatus.set(status, { id: status, nome: status || 'Sem status', n: 0, aberto });
    }
    porStatus.get(status).n += 1;
  }
  return [
    { id: TODOS, nome: 'Todos', n: linhas.length, aberto: false },
    { id: EM_ABERTO, nome: 'Em aberto', n: linhas.filter((l) => l.aberto).length, aberto: false },
    ...[...porStatus.values()]
      .sort((a, b) => Number(b.aberto) - Number(a.aberto) || a.nome.localeCompare(b.nome, 'pt-BR')),
  ];
}

/** O botão está aceso? "Em aberto" acende também cada um dos status abertos. */
export function statusAceso(selecao, opcao) {
  if (opcao.id === TODOS) return selecao.length === 0;
  return selecao.includes(opcao.id) || (opcao.aberto && selecao.includes(EM_ABERTO));
}

/** A seleção depois do clique em `opcao`: liga o que estava apagado e apaga o que estava ligado. */
export function alternarStatus(selecao, opcao, opcoes) {
  if (opcao.id === TODOS) return [];
  const abertos = opcoes.filter((o) => o.aberto).map((o) => o.id);
  const semAbertos = selecao.filter((id) => id !== EM_ABERTO && !abertos.includes(id));
  if (opcao.id === EM_ABERTO) {
    return selecao.includes(EM_ABERTO) ? semAbertos : [...semAbertos, EM_ABERTO];
  }
  if (!opcao.aberto) {
    return selecao.includes(opcao.id) ? selecao.filter((id) => id !== opcao.id) : [...selecao, opcao.id];
  }
  const acesos = opcoes.filter((o) => o.aberto && statusAceso(selecao, o)).map((o) => o.id);
  const novos = acesos.includes(opcao.id) ? acesos.filter((id) => id !== opcao.id) : [...acesos, opcao.id];
  // marcou um a um todos os abertos: é o mesmo que "Em aberto", e o atalho acende junto
  return [...semAbertos, ...(novos.length === abertos.length ? [EM_ABERTO] : novos)];
}

export function filtrarPorStatus(linhas, selecao) {
  if (!selecao.length) return linhas;
  return linhas.filter((l) => selecao.includes(l.status) || (l.aberto && selecao.includes(EM_ABERTO)));
}

/** O que está selecionado, em texto, para o subtítulo e o nome do arquivo. */
export function nomeDaSelecao(selecao, opcoes) {
  const nomes = opcoes.filter((o) => selecao.includes(o.id)).map((o) => o.nome);
  return nomes.length > 3 ? `${nomes.length} status` : nomes.join(', ');
}
