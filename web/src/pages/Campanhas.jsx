import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiUpload, useDados } from '../api';
import { useFilters } from '../filters';
import { SlicerBarCampanhas } from '../components/SlicerBarCampanhas';
import { BotaoExportar, Erro, Kpi, Loading, Vazio, Visual } from '../components/ui';
import { BarrasHorizontais, ComboChart, CORES } from '../components/charts';
import { Tabela } from '../components/tables';
import { brl, int, labelData, labelPeriodo, pct } from '../format';
import {
  baixarCSV, baixarDoServidor, sufixoPeriodo, tabelaParaCSV,
} from '../exportar';

/**
 * CAMPANHAS DE MARKETING — investimento em Google e Meta contra os leads de cada
 * origem.
 *
 * O LEAD tem duas fontes:
 *  - META: o "Relatório analítico de rastreamento de posts" do Matrix, que
 *    registra o clique no anúncio (Click-to-WhatsApp) — inclusive de quem mandou
 *    só "Oi" ou falou só com o robô. Não sai por API: é importado aqui como CSV.
 *    A etiqueta de marketing do Meta cobre só 1 em cada 10 desses leads.
 *  - GOOGLE, SITE e MELHOR PLANO: a etiqueta de origem que o robô do Matrix grava
 *    quando a conversa começa por um botão (landing page do Google, botões de
 *    plano do site, comparador Melhor Plano). Chega sozinha, com o resto do Matrix.
 * Um protocolo é um lead só; se duas fontes o reclamam, ver unirOrigens no servidor.
 */
const SUBPAGINAS = [
  { id: 'geral', label: 'Visão geral' },
  { id: 'google', label: 'Google Ads' },
  { id: 'meta', label: 'Meta Ads' },
  { id: 'atendimentos', label: 'Leads' },
];

function SubNav({ atual, onChange }) {
  return (
    <nav className="subnav">
      {SUBPAGINAS.map((s) => (
        <button key={s.id} type="button" className={atual === s.id ? 'on' : ''} onClick={() => onChange(s.id)}>
          {s.label}
        </button>
      ))}
    </nav>
  );
}

/** Onde o CSV é exportado: a tela do relatório no Matrix (exige login no Matrix). */
const URL_RELATORIO_MATRIX = 'https://sebratel.matrixdobrasil.ai/relatorio-atendimento/relatorio-analitico-rastreamento-posts';

const dataHoraBR = (v) => (v ? `${labelData(v.slice(0, 10))} ${v.slice(11, 16)}` : '—');

/**
 * De onde vêm os leads e quando foi a última importação — com o botão de importar
 * para quem tem acesso a esta tela (antes era só admin; o servidor afrouxou junto,
 * ver routes/admin.js). Quem importa troca a base que todo mundo vê, por isso o
 * banner sempre mostra quem fez a última importação.
 *
 * O arquivo vai cru para o servidor, que decide a codificação e grava. A resposta
 * só volta com o modelo já reconstruído, então invalidar o cache em seguida basta
 * para a tela mostrar os leads novos.
 */
function Importacao({ frescor }) {
  const qc = useQueryClient();
  const input = useRef(null);
  const [estado, setEstado] = useState({ enviando: false, resultado: null, erro: null });
  const ultima = frescor?.ultimaImportacao;

  const enviar = async (arquivo) => {
    if (!arquivo) return;
    setEstado({ enviando: true, resultado: null, erro: null });
    try {
      const resultado = await apiUpload('/campanhas/rastreamento', arquivo);
      setEstado({ enviando: false, resultado, erro: null });
      qc.invalidateQueries();
    } catch (err) {
      setEstado({ enviando: false, resultado: null, erro: err.message });
    } finally {
      if (input.current) input.current.value = '';
    }
  };

  const r = estado.resultado;
  return (
    <>
      <div className={`banner importacao${ultima ? ' banner-aviso' : ''}`}>
        <div className="texto">
          {ultima ? (
            <>
              Leads do <b>Meta</b> pelo rastreamento de posts do Matrix, de <b>{labelData(frescor.rastreamentoDe)}</b> a
              {' '}<b>{labelData(frescor.rastreamento)}</b>. Última importação em {dataHoraBR(ultima.importado_em)}
              {ultima.importado_por ? <> por {ultima.importado_por}</> : null}. O relatório não sai por API:
              {' '}depois do último dia importado, não há lead do Meta.
            </>
          ) : (
            <>
              <b>Nenhum rastreamento importado ainda.</b> Os leads do Meta vêm do “Relatório analítico de
              {' '}rastreamento de posts” do Matrix: exporte o CSV na tela de relatórios do Matrix e importe aqui.
            </>
          )}
          {' '}Google, site e Melhor Plano chegam sozinhos, pela etiqueta de origem do Matrix
          {frescor?.etiquetas ? <> (até <b>{labelData(frescor.etiquetas)}</b>)</> : null}.
        </div>
        <a
          className="botao-enquadrar"
          href={URL_RELATORIO_MATRIX}
          target="_blank"
          rel="noopener noreferrer"
          title="Abre o Relatório analítico de rastreamento de posts no Matrix, de onde se exporta o CSV."
        >
          Abrir relatório no Matrix ↗
        </a>
        <input
          ref={input}
          id="importar-rastreamento"
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={(e) => enviar(e.target.files?.[0])}
        />
        <button
          type="button"
          className="botao-enquadrar"
          disabled={estado.enviando}
          onClick={() => input.current?.click()}
          title="Importar o CSV do Relatório analítico de rastreamento de posts. Reimportar um período atualiza, não duplica."
        >
          {estado.enviando ? 'Importando…' : 'Importar CSV do Matrix'}
        </button>
      </div>
      {r && (
        <div className="banner">
          Importado: <b>{int(r.linhas)}</b> mensagens de {labelData(r.de)} a {labelData(r.ate)} —
          {' '}{int(r.novas)} novas e {int(r.existentes)} que já estavam na base (regravadas, sem duplicar)
          {r.recusadas ? <>, <b>{int(r.recusadas)} recusadas</b> (ex.: linha {r.exemplosRecusadas[0]?.linha}, {r.exemplosRecusadas[0]?.motivo})</> : null}.
        </div>
      )}
      {estado.erro && <div className="banner error">A importação não foi feita: {estado.erro}</div>}
    </>
  );
}

/**
 * Investimento e leads param em datas diferentes: são duas cargas manuais. Sem
 * este aviso, o custo por lead de um mês sem investimento carregado sai zero e
 * parece real.
 */
function AvisoFrescor({ frescor }) {
  if (!frescor?.rastreamento) return null;
  const { google, meta, rastreamento } = frescor;
  if (!meta || meta >= rastreamento) return null;
  return (
    <div className="banner banner-aviso">
      O investimento do Meta vai até <b>{labelData(meta)}</b> (Google {labelData(google) || '—'}) e os leads vão até
      {' '}<b>{labelData(rastreamento)}</b>. Depois de {labelData(meta)} o custo por lead cai porque falta o
      {' '}investimento, não porque ele acabou.
    </div>
  );
}

/** Valor que não existe (custo de origem orgânica) é "—", não zero. */
const ouTraco = (f) => (v) => (v === null || v === undefined ? '—' : f(v));

/**
 * A carga de anúncio parou? As duas reenviam os últimos 7 dias e o dia de hoje
 * fica de fora, então dado de mais de 3 dias atrás é carga parada, não atraso.
 */
const parada = (ultimoDia) => {
  if (!ultimoDia) return false;
  const limite = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  return String(ultimoDia).slice(0, 10) < limite;
};

const COLUNAS_ORIGEM = [
  { key: 'key', titulo: 'ORIGEM', align: 'left' },
  { key: 'leads', titulo: 'LEADS', fmt: int, databar: { cor: CORES.gold } },
  { key: 'vendas', titulo: 'VENDAS', fmt: int },
  { key: 'conversao', titulo: 'CONVERSÃO', fmt: pct },
  { key: 'investimento', titulo: 'INVESTIMENTO', fmt: ouTraco(brl) },
  { key: 'custoPorLead', titulo: 'CUSTO / LEAD', fmt: ouTraco(brl) },
];

const COLUNAS_ANUNCIO = [
  { key: 'key', titulo: 'ANÚNCIO / ENTRADA', align: 'left' },
  { key: 'leads', titulo: 'LEADS', fmt: int, databar: { cor: CORES.gold } },
  { key: 'vendas', titulo: 'VENDAS', fmt: int },
  { key: 'conversao', titulo: 'CONVERSÃO', fmt: pct },
  { key: 'abandono', titulo: 'ABANDONO', fmt: pct },
  { key: 'fatiaSemAtendente', titulo: 'SEM ATENDENTE', fmt: pct },
];

export default function Campanhas() {
  const { filtros, setFiltro } = useFilters();
  const sub = SUBPAGINAS.some((s) => s.id === filtros.cpag) ? filtros.cpag : SUBPAGINAS[0].id;

  return (
    <main className="page">
      <SubNav atual={sub} onChange={(id) => setFiltro({ cpag: id })} />
      {sub === 'geral' && <PaginaGeral filtros={filtros} />}
      {sub === 'google' && <PaginaPlataforma filtros={filtros} plataforma="google" />}
      {sub === 'meta' && <PaginaPlataforma filtros={filtros} plataforma="meta" />}
      {sub === 'atendimentos' && <PaginaLeads filtros={filtros} />}
    </main>
  );
}

// ---------------------------------------------------------------- VISÃO GERAL
function PaginaGeral({ filtros }) {
  const { data, error, isLoading } = useDados('/campanhas', filtros);
  const vazio = isLoading && !data;
  const serie = (data?.serie || []).map((m) => ({ ...m, label: labelPeriodo(m.periodo) }));
  const k = data?.kpis;

  const colunasCidade = [
    { key: 'key', titulo: 'CIDADE', align: 'left' },
    { key: 'investimento', titulo: 'INVESTIMENTO', fmt: brl },
    { key: 'leads', titulo: 'LEADS', fmt: int, databar: { cor: CORES.gold } },
    { key: 'vendas', titulo: 'VENDAS', fmt: int },
    { key: 'conversao', titulo: 'CONVERSÃO', fmt: pct },
  ];

  if (error) return <Erro erro={error} />;

  return (
    <>
      <SlicerBarCampanhas campos={['plataforma', 'familia', 'cidade', 'anuncio']} />
      <Importacao frescor={data?.frescor} />
      <AvisoFrescor frescor={data?.frescor} />

      <div className="kpi-faixa">
        <Kpi value={brl(k?.investimento || 0)} label="INVESTIMENTO" desc={`Meta ${brl(k?.investimentoMeta || 0)} · Google ${brl(k?.investimentoGoogle || 0)}`} />
        <Kpi
          value={int(k?.leads || 0)}
          label="LEADS"
          small
          desc={`Meta ${int(k?.leadsMeta || 0)} · outras origens ${int((k?.leads || 0) - (k?.leadsMeta || 0))}`}
          title="Um lead por protocolo. Meta pelo rastreamento de posts; Google, site e Melhor Plano pela etiqueta de origem do Matrix."
        />
        <Kpi value={int(k?.vendas || 0)} label="VENDAS CONCLUÍDAS" small desc={`conversão ${pct(k?.conversao || 0)}`} />
        <Kpi
          value={brl(k?.custoPorLead || 0)}
          label="CUSTO / LEAD (META)"
          small
          desc={`${brl(k?.investimentoMetaCoberto || 0)} ÷ ${int(k?.leadsMeta || 0)} leads do Meta`}
          title="Gasto do Meta contra lead do Meta, só nos dias que o rastreamento importado cobre — lead do site ou do Melhor Plano não entra no divisor, e gasto de mês sem lead importado não entra no dividendo. Recrutamento entra apenas com o botão da barra."
        />
        <Kpi
          value={pct(k?.fatiaSemAtendente || 0)}
          label="NÃO CHEGARAM A ATENDENTE"
          small
          desc={`${int(k?.semAtendente || 0)} leads só com o robô`}
          title="O lead não existe no histórico de atendimentos do Matrix: conversou só com a ISA, ou o atendimento ainda não foi finalizado."
        />
      </div>

      <Visual
        title="LEADS POR ORIGEM"
        sub="custo por lead só onde há investimento; site e Melhor Plano não têm gasto em tabela nossa"
        flush
        className="v-auto"
      >
        {vazio ? <Loading />
          : (data?.porOrigem || []).length
            ? <Tabela colunas={COLUNAS_ORIGEM} dados={data.porOrigem} />
            : <Vazio texto="Nenhum lead nem investimento no período." />}
      </Visual>

      <div className="grid linha-64-36">
        <Visual
          title="INVESTIMENTO META x LEADS DO META / MÊS"
          sub="o gasto que gerou o lead e o lead que ele gerou, no mesmo eixo do tempo"
          className="v-grafico"
        >
          {vazio ? <Loading /> : (
            <ComboChart
              data={serie}
              barKey="investimentoMeta"
              barName="INVESTIMENTO META"
              barFmt={brl}
              lineKey="leadsMeta"
              lineName="LEADS DO META"
              escalaSecundaria
            />
          )}
        </Visual>

        <Visual title="LEADS POR CLASSIFICAÇÃO" className="v-grafico">
          {vazio ? <Loading /> : <BarrasHorizontais data={data?.porClassificacao || []} nome="LEADS" larguraCategoria={170} />}
        </Visual>
      </div>

      <Visual
        title="LEADS POR ANÚNCIO / ENTRADA"
        sub="o título do anúncio do Meta, ou o botão por onde a conversa começou — nenhuma das fontes diz a campanha"
        flush
        className="v-tabela"
        actions={(
          <BotaoExportar onExportar={() => baixarCSV(
            'campanhas-leads-por-anuncio', tabelaParaCSV(COLUNAS_ANUNCIO, data?.porAnuncio || []),
            sufixoPeriodo(filtros, ['cde', 'cate']),
          )} />
        )}
      >
        {vazio ? <Loading />
          : (data?.porAnuncio || []).length
            ? <Tabela colunas={COLUNAS_ANUNCIO} dados={data.porAnuncio} ordemInicial={{ key: 'leads', dir: 'desc' }} />
            : <Vazio texto="Nenhum lead no período. Confira se o rastreamento deste período já foi importado." />}
      </Visual>

      <Visual
        title="POR CIDADE"
        sub="investimento das campanhas que nomeiam a cidade; lead pela cidade do anúncio ou da mensagem (o de etiqueta não tem cidade)"
        flush
        className="v-tabela"
      >
        {vazio ? <Loading /> : <Tabela colunas={colunasCidade} dados={data?.porCidade || []} ordemInicial={{ key: 'leads', dir: 'desc' }} />}
      </Visual>
    </>
  );
}

// ------------------------------------------------------- GOOGLE ADS / META ADS
function PaginaPlataforma({ filtros, plataforma }) {
  const { data, error, isLoading } = useDados(`/campanhas/${plataforma}`, filtros);
  const vazio = isLoading && !data;
  const serie = (data?.serie || []).map((m) => ({ ...m, label: labelPeriodo(m.periodo) }));
  const ehGoogle = plataforma === 'google';

  const colunas = [
    { key: 'campanha', titulo: 'CAMPANHA', align: 'left' },
    { key: 'cidade', titulo: 'CIDADE', align: 'left' },
    { key: 'de', titulo: 'DE', align: 'center', fmt: labelData },
    { key: 'ate', titulo: 'ATÉ', align: 'center', fmt: labelData },
    { key: 'investimento', titulo: 'INVESTIMENTO', fmt: brl, databar: { cor: CORES.gold } },
    { key: 'impressoes', titulo: 'IMPRESSÕES', fmt: int },
    ...(ehGoogle
      ? [
        { key: 'cliques', titulo: 'CLIQUES', fmt: int },
        { key: 'ctr', titulo: 'CTR', fmt: pct },
        { key: 'cpc', titulo: 'CPC', fmt: brl },
      ]
      : [
        { key: 'alcance', titulo: 'ALCANCE', fmt: int },
        { key: 'resultados', titulo: 'RESULTADOS', fmt: int },
        { key: 'custoPorResultado', titulo: 'CUSTO / RESULT.', fmt: brl },
      ]),
    { key: 'custoPorMil', titulo: 'CPM', fmt: brl },
  ];

  if (error) return <Erro erro={error} />;

  return (
    <>
      <SlicerBarCampanhas campos={['familia', 'cidade']} />

      {data?.frescor && (
        <div className={`banner${parada(data.frescor) ? ' banner-aviso' : ''}`}>
          Investimento carregado até <b>{labelData(data.frescor)}</b>. A carga é automática
          {' '}({ehGoogle ? 'script diário no Google Ads → n8n' : 'Marketing API, a cada 3 h'})
          {parada(data.frescor)
            ? <> e <b>parou</b>: nada depois dessa data aparece aqui até ela voltar.{ehGoogle ? ' Confira o script no Google Ads (Ferramentas › Ações em massa › Scripts).' : ''}</>
            : '.'}
        </div>
      )}

      <div className="kpi-faixa">
        <Kpi value={brl(data?.kpis?.investimento || 0)} label="INVESTIMENTO" desc={`${int(data?.kpis?.campanhas || 0)} campanhas no período`} />
        <Kpi value={int(data?.kpis?.impressoes || 0)} label="IMPRESSÕES" small />
        {ehGoogle
          ? <Kpi value={int(data?.kpis?.cliques || 0)} label="CLIQUES" small />
          : <Kpi value={int(data?.kpis?.resultados || 0)} label="RESULTADOS" small desc="conversas iniciadas, pelo Meta" />}
        <Kpi
          value={int(data?.kpis?.leads || 0)}
          label="LEADS NO MATRIX"
          small
          desc={ehGoogle ? 'etiqueta da landing page' : 'rastreamento de posts'}
          title={ehGoogle
            ? 'Conversas que o robô do Matrix etiquetou como vindas da landing page do Google (MARKETING_LANDINGPAGE_GOOGLEADS_…).'
            : 'Leads que o rastreamento de posts do Matrix registrou como clique em anúncio do Meta.'}
        />
        <Kpi
          value={ouTraco(brl)(data?.kpis?.custoPorLead)}
          label="CUSTO / LEAD"
          small
          desc={data?.kpis?.custoPorLead == null && data?.kpis?.leads ? 'sem investimento carregado nos dias dos leads' : undefined}
          title="Gasto da plataforma só nos dias que a fonte de lead dela cobre, dividido pelos leads dela."
        />
      </div>

      {ehGoogle && (
        <div className="banner">
          O lead do Google vem da <b>etiqueta da landing page</b> que o robô do Matrix grava quando a conversa começa
          {' '}pelo botão da página (<i>MARKETING_LANDINGPAGE_GOOGLEADS_…</i>). Sem conversa etiquetada, o investimento
          {' '}aparece e o lead fica em zero. Quem chega pelo botão do site entra como <b>Site</b>, na visão geral.
        </div>
      )}

      <div className="grid linha-64-36">
        <Visual title={ehGoogle ? 'INVESTIMENTO / MÊS' : 'INVESTIMENTO x LEADS / MÊS'} className="v-grafico">
          {vazio ? <Loading /> : (
            <ComboChart
              data={serie} barKey="investimento" barName="INVESTIMENTO" barFmt={brl}
              lineKey={ehGoogle ? 'cliques' : 'leads'} lineName={ehGoogle ? 'CLIQUES' : 'LEADS'} escalaSecundaria
            />
          )}
        </Visual>
        <Visual title="INVESTIMENTO POR TIPO DE CAMPANHA" className="v-grafico">
          {vazio ? <Loading /> : <BarrasHorizontais data={data?.porFamilia || []} nome="INVESTIMENTO" fmt={brl} larguraCategoria={150} />}
        </Visual>
      </div>

      <Visual
        title="CAMPANHAS"
        flush
        className="v-tabela-alta"
        actions={(
          <BotaoExportar onExportar={() => baixarCSV(
            `campanhas-${plataforma}`, tabelaParaCSV(colunas, data?.tabela || []),
            sufixoPeriodo(filtros, ['cde', 'cate']),
          )} />
        )}
      >
        {vazio ? <Loading /> : <Tabela colunas={colunas} dados={data?.tabela || []} ordemInicial={{ key: 'investimento', dir: 'desc' }} />}
      </Visual>
    </>
  );
}

// ---------------------------------------------------------------------- LEADS
function PaginaLeads({ filtros }) {
  const { data, error, isLoading } = useDados('/campanhas/atendimentos', filtros);
  const vazio = isLoading && !data;
  const serie = (data?.serie || []).map((m) => ({ ...m, label: labelPeriodo(m.periodo) }));
  const k = data?.kpis;

  const colunas = [
    { key: 'entrada', titulo: 'ENTRADA', align: 'center', fmt: labelData },
    { key: 'origem', titulo: 'ORIGEM', align: 'left' },
    { key: 'protocolo', titulo: 'PROTOCOLO', align: 'left' },
    { key: 'contato', titulo: 'CONTATO', align: 'left' },
    { key: 'telefone', titulo: 'TELEFONE', align: 'left' },
    { key: 'titulo', titulo: 'ANÚNCIO / ENTRADA', align: 'left' },
    { key: 'cidade', titulo: 'CIDADE', align: 'left' },
    { key: 'mensagem', titulo: 'PRIMEIRA MENSAGEM', align: 'left' },
    { key: 'atendente', titulo: 'ATENDENTE', align: 'left' },
    { key: 'classificacao', titulo: 'CLASSIFICAÇÃO', align: 'left' },
  ];
  const contagem = (titulo, cor = CORES.primary) => [
    { key: 'key', titulo, align: 'left' },
    { key: 'valor', titulo: 'LEADS', fmt: int, databar: { cor } },
  ];
  const colunasCidade = [
    { key: 'key', titulo: 'CIDADE', align: 'left' },
    { key: 'leads', titulo: 'LEADS', fmt: int, databar: { cor: CORES.gold } },
    { key: 'vendas', titulo: 'VENDAS', fmt: int },
    { key: 'fatiaSemAtendente', titulo: 'SEM ATENDENTE', fmt: pct },
  ];
  const colunasOrigem = [
    { key: 'key', titulo: 'ORIGEM', align: 'left' },
    { key: 'leads', titulo: 'LEADS', fmt: int, databar: { cor: CORES.gold } },
    { key: 'vendas', titulo: 'VENDAS', fmt: int },
    { key: 'conversao', titulo: 'CONVERSÃO', fmt: pct },
    { key: 'abandono', titulo: 'ABANDONO', fmt: pct },
    { key: 'fatiaSemAtendente', titulo: 'SEM ATENDENTE', fmt: pct },
  ];

  if (error) return <Erro erro={error} />;

  return (
    <>
      <SlicerBarCampanhas campos={['plataforma', 'cidade', 'anuncio', 'tipo', 'classificacao', 'atendente']} />
      <Importacao frescor={data?.frescor} />

      <div className="kpi-faixa">
        <Kpi value={int(k?.leads || 0)} label="LEADS" desc="um por protocolo, de todas as origens" />
        <Kpi value={int(k?.vendas || 0)} label="VENDAS CONCLUÍDAS" small desc={`efetividade ${pct(k?.conversao || 0)}`} />
        <Kpi
          value={pct(k?.abandono || 0)}
          label="TAXA DE ABANDONO"
          small
          desc="falta de contato sem retorno do cliente"
          title="Mesma medida do relatório de origem: leads classificados como FALTA DE CONTATO (SEM RETORNO CLIENTE) sobre o total."
        />
        <Kpi
          value={pct(k?.fatiaSemAtendente || 0)}
          label="NÃO CHEGARAM A ATENDENTE"
          small
          desc={`${int(k?.semAtendente || 0)} leads`}
          title="O histórico de atendimentos do Matrix (db_matrix) só guarda atendimento com atendente. Quem conversou só com a ISA aparece aqui."
        />
      </div>

      <Visual title="POR ORIGEM" sub="Meta pelo rastreamento; Google, site e Melhor Plano pela etiqueta do Matrix" flush className="v-auto">
        {vazio ? <Loading /> : <Tabela colunas={colunasOrigem} dados={data?.porOrigem || []} ordemInicial={{ key: 'leads', dir: 'desc' }} />}
      </Visual>

      <Visual title="LEADS x VENDAS / MÊS" className="v-grafico">
        {vazio ? <Loading /> : (
          <ComboChart data={serie} barKey="leads" barName="LEADS" lineKey="vendas" lineName="VENDAS" escalaSecundaria />
        )}
      </Visual>

      <div className="grid linha-33-67">
        <Visual title="POR CLASSIFICAÇÃO" flush className="v-meia">
          {vazio ? <Loading /> : <Tabela colunas={contagem('CLASSIFICAÇÃO')} dados={data?.porClassificacao || []} />}
        </Visual>
        <Visual
          title="POR ANÚNCIO / ENTRADA"
          sub="o título do anúncio, ou o botão por onde a conversa começou"
          flush
          className="v-meia"
          actions={(
            <BotaoExportar onExportar={() => baixarCSV(
              'campanhas-leads-por-anuncio', tabelaParaCSV(COLUNAS_ANUNCIO, data?.porAnuncio || []),
              sufixoPeriodo(filtros, ['cde', 'cate']),
            )} />
          )}
        >
          {vazio ? <Loading /> : <Tabela colunas={COLUNAS_ANUNCIO} dados={data?.porAnuncio || []} ordemInicial={{ key: 'leads', dir: 'desc' }} />}
        </Visual>
      </div>

      <div className="grid linha-dupla">
        <Visual title="POR CIDADE" sub="a do título do anúncio ou a que o cliente escreveu" flush className="v-meia">
          {vazio ? <Loading /> : <Tabela colunas={colunasCidade} dados={data?.porCidade || []} ordemInicial={{ key: 'leads', dir: 'desc' }} />}
        </Visual>
        <Visual title="POR ATENDENTE" sub="só dos leads que chegaram a um atendente" flush className="v-meia">
          {vazio ? <Loading /> : <Tabela colunas={contagem('ATENDENTE', CORES.goldSoft)} dados={data?.porAtendente || []} />}
        </Visual>
      </div>

      <Visual
        title="RELATÓRIO DETALHADO DOS LEADS"
        sub={data ? `${int(data.total)} leads · a tabela mostra os ${int((data.detalhe || []).length)} mais recentes; o CSV traz todos` : ''}
        flush
        className="v-tabela-alta"
        actions={(
          <BotaoExportar
            titulo="Baixar todos os leads do filtro em CSV (não só os que a tabela mostra)"
            onExportar={() => baixarDoServidor('campanhas-atendimentos', filtros)}
          />
        )}
      >
        {vazio ? <Loading /> : <Tabela colunas={colunas} dados={data?.detalhe || []} />}
      </Visual>
    </>
  );
}
