-- Protocolos CORPORATIVOS (B2B): uma linha por PROTOCOLO, ativado ou não.
--
-- Não existe no Power BI. Alimenta duas contas, cada uma com a sua data:
--   data_ativacao ......... a ativação, uma por protocolo
--   data_criacao_contrato . a venda no Resumo de vendas, uma por contrato
--
-- A regra de ativação é a do relatório diário de Ativações e Cancelamentos (n8n), e os
-- números dos dois precisam bater:
--
--   1. RELATO DO TÉCNICO: "Foi feita a instalação? Sim". Vale a data do primeiro
--      relato com "Sim" (final_date; se vazia, beginning_date). Um "Não" anterior
--      não atrapalha.
--   2. SAÍDA DE PATRIMÔNIO: sem nenhum "Sim", vale a primeira saída de equipamento
--      do protocolo.
--   3. Nenhum dos dois: não é ativação, e `data_ativacao` vem nula.
--
-- Não entram na regra, de propósito: se o protocolo foi encerrado e se o contrato
-- está ativo.
--
-- O QUE MUDA EM RELAÇÃO A `aloc.sql` (B2C)
-- Lá a ativação é do CONTRATO; aqui é do PROTOCOLO. Dois protocolos no mesmo contrato
-- são duas ativações, e por isso esta consulta não passa por `base.sql`, que guarda
-- uma linha por contrato.
--
-- $1 (Janela de dados) recorta CADA data por si: a que cai antes da janela vem nula.
-- Com um corte único para as duas, a ampliação feita hoje num contrato de 2017 ou
-- sumiria das ativações, ou viraria uma venda de 2017.
WITH protocolos AS (
    SELECT
        ai.assignment_id,
        ai.protocol                AS protocolo,
        ai.client_id,
        ai.contract_service_tag_id,
        it.title                   AS tipo_solicitacao
    FROM assignment_incidents ai
    JOIN incident_types it ON it.id = ai.incident_type_id
    -- 1297 ATIVACAO · 1331 LINK IP FULL · 1332 LINK PME · 1333 LINK L2L
    -- 1335 DUPLA ABORDAGEM · 1336 FIBRA APAGADA (todos TEC-CORP-ATIVACAO)
    WHERE it.id IN (1297, 1331, 1332, 1333, 1335, 1336)
),
relatos AS (
    SELECT
        r.assignment_id,
        COALESCE(r.final_date, r.beginning_date) AS data_relato,
        -- o relato vem em HTML: tira as tags, o &nbsp; e os espaços repetidos
        regexp_replace(
            regexp_replace(replace(replace(r.description, '&nbsp;', ' '), chr(160), ' '), '<[^>]*>', ' ', 'g'),
            '\s+', ' ', 'g')                      AS texto
    FROM reports r
    WHERE r.assignment_id IN (SELECT assignment_id FROM protocolos)
),
por_relato AS (
    SELECT assignment_id, MIN(data_relato) AS data_relato
    FROM relatos
    WHERE lower(substring(texto FROM '(?i)foi feita a instala[^ ?]* ?\? ?:? ?([^ .,;]+)')) = 'sim'
    GROUP BY assignment_id
),
por_patrimonio AS (
    SELECT ppl.assignment_id, MIN(plis.out_date) AS data_saida
    FROM patrimony_packing_lists ppl
    JOIN patrimony_packing_list_items plis ON plis.patrimony_packing_list_id = ppl.id
    WHERE plis.out_date IS NOT NULL
      AND ppl.assignment_id IN (SELECT assignment_id FROM protocolos)
    GROUP BY ppl.assignment_id
),
ativacao AS (
    -- a ordem do COALESCE é a regra de prioridade: relato primeiro
    SELECT a.assignment_id, COALESCE(pr.data_relato, pp.data_saida)::date AS data_ativacao
    FROM (SELECT DISTINCT assignment_id FROM protocolos) a
    LEFT JOIN por_relato pr     ON pr.assignment_id = a.assignment_id
    LEFT JOIN por_patrimonio pp ON pp.assignment_id = a.assignment_id
)
-- DISTINCT ON porque região e setor do vendedor podem devolver mais de uma linha por
-- pessoa: sem ele, um protocolo viraria dois.
SELECT DISTINCT ON (pt.assignment_id, pt.protocolo)
    pt.protocolo,
    pt.tipo_solicitacao,
    CASE WHEN at.data_ativacao >= $1::date THEN at.data_ativacao END AS data_ativacao,
    CASE WHEN c.created > $1::date THEN c.created::date END         AS data_criacao_contrato,
    c.contract_number         AS contrato,
    p.name                    AS cliente,
    p.city                    AS cidade,
    p.neighborhood            AS bairro,
    p.created::date           AS cadastro_cliente,
    p2.name                   AS vendedor,
    rc.city                   AS regiao_vendedor,
    isc.title                 AS canal,
    c.v_status                AS status_contrato,
    c.cancellation_motive     AS status_cancelamento,
    c.cancellation_date::date AS data_cancelado,
    c.amount::float8          AS valor
FROM protocolos pt
LEFT JOIN ativacao at                 ON at.assignment_id = pt.assignment_id
LEFT JOIN contract_service_tags cst   ON cst.id = pt.contract_service_tag_id
LEFT JOIN contracts c                 ON c.id   = cst.contract_id
LEFT JOIN people p                    ON p.id   = pt.client_id
LEFT JOIN people p2                   ON p2.id  = c.seller_1_id
LEFT JOIN people_crm_informations pci ON pci.person_id = p2.id
LEFT JOIN industry_sectors isc        ON isc.id = pci.industry_sector_id
LEFT JOIN region_cities rc            ON rc.region_id = p2.region_id
WHERE at.data_ativacao >= $1::date
   OR c.created > $1::date
ORDER BY pt.assignment_id, pt.protocolo, c.contract_number, isc.title, rc.city
