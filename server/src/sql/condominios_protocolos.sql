-- Protocolos de adequação de condomínio — os dois blocos do fim da tela Condomínios.
--
-- Quem separa os blocos é a CATEGORIA 3 da matriz de categorias do atendimento, e não a
-- equipe: o mesmo protocolo passa por várias equipes (viabilidade, adequação, validação)
-- e mudaria de lista no meio do caminho. As categorias 1 e 2 são as mesmas nos dois:
--   1: Infraestrutura (698)  >  2: Adequação de condomínio (1040)
-- $1 = lista das categorias 3, definida em CATEGORIAS_PROTOCOLOS (model/condominios.js).
--
-- Tipo e catálogo NÃO entram no filtro de propósito: cada categoria 3 tem os seus (as
-- ordens verticais têm três, por porte), então fixar um deixaria protocolo de fora.
--
-- Sem recorte de data, como o resto desta tela.
SELECT
    m.service_category_id_3          AS categoria_id,
    c3.title                         AS categoria,
    ai.protocol                      AS protocolo,
    a.title                          AS titulo,
    -- tipo, catálogo e cliente servem para tirar do título o que é padrão do Voalle
    it.title                         AS tipo,
    cs.title                         AS catalogo,
    cli.name                         AS cliente,
    s.title                          AS status,
    -- mesma regra de fila de backlog.sql: em aberto = nem Encerrado (4) nem Cancelado (8)
    COALESCE(ai.incident_status_id NOT IN (4, 8), TRUE) AS aberto,
    r.name                           AS responsavel,
    a.created::date                  AS abertura,
    a.conclusion_date::date          AS conclusao
FROM assignment_incidents ai
JOIN assignments a                         ON a.id   = ai.assignment_id
JOIN solicitation_category_matrices m      ON m.id   = ai.solicitation_category_matrix_id
JOIN solicitation_service_categories c3    ON c3.id  = m.service_category_id_3
LEFT JOIN incident_types it                ON it.id  = ai.incident_type_id
LEFT JOIN catalog_services cs              ON cs.id  = ai.catalog_service_id
LEFT JOIN incident_status s                ON s.id   = ai.incident_status_id
LEFT JOIN people cli                       ON cli.id = ai.client_id
LEFT JOIN people r                         ON r.id   = a.responsible_id
WHERE m.service_category_id_1 = 698
  AND m.service_category_id_2 = 1040
  AND m.service_category_id_3 = ANY($1::bigint[])
  AND a.deleted IS NOT TRUE
