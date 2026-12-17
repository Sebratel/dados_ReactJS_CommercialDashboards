import express from 'express';
import compression from 'compression';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { assertConfig, config } from './config.js';
import { api } from './routes/api.js';
import { admin } from './routes/admin.js';
import { refreshAll, startScheduler } from './etl/refresh.js';
import * as cofre from './cofre.js';

assertConfig();

/**
 * POR QUE O PROCESSO MORREU — a pergunta que 431 reinícios não responderam.
 *
 * Em 24/10/2026 o contêiner acumulou 431 reinícios e o painel só mostrava o
 * contador. O motivo estava no log, mas perdido entre as linhas do ETL; e uma
 * promessa rejeitada sem `catch` em qualquer lugar derruba o processo inteiro
 * no Node 18+, sem deixar nada escrito.
 *
 * Os dois ganchos abaixo não consertam falha nenhuma — fazem a falha FALAR.
 *
 * `unhandledRejection` não derruba: este é um painel de LEITURA, e uma carga
 * que falhou não justifica tirar a tela do ar de quem está olhando. O erro
 * aparece marcado e a vida segue com o dado anterior.
 *
 * `uncaughtException` DERRUBA, de propósito: ali o estado do processo é
 * desconhecido, e servir número errado é pior do que não servir. A diferença é
 * que agora ele morre dizendo por quê.
 */
process.on('unhandledRejection', (motivo) => {
  const erro = motivo instanceof Error ? motivo : new Error(String(motivo));
  console.error(`[processo] promessa rejeitada sem catch — SEGUINDO: ${erro.message}\n${erro.stack}`);
});

process.on('uncaughtException', (err) => {
  console.error(`[processo] exceção não capturada — ENCERRANDO: ${err.message}\n${err.stack}`);
  process.exit(1);
});

/**
 * Memória a cada cinco minutos, para o próximo estouro ter rastro.
 *
 * O crash de 24/10 foi do V8 batendo em `--max-old-space-size`, não do cgroup
 * (`OOMKilled: false`). Nenhum painel de contêiner enxerga esse teto: para o
 * Docker a memória estava folgada. Só o próprio processo sabe, e agora conta.
 */
const MEM_MS = Number(process.env.LOG_MEM_MS || 300000);
if (MEM_MS > 0) {
  const t = setInterval(() => {
    const m = process.memoryUsage();
    const mb = (v) => Math.round(v / 1048576);
    const teto = mb(m.heapTotal);
    const uso = mb(m.heapUsed);
    const aviso = uso / Math.max(teto, 1) > 0.85 ? '  ATENÇÃO: perto do teto do heap' : '';
    console.log(`[mem] heap ${uso}/${teto} MB · rss ${mb(m.rss)} MB · externo ${mb(m.external)} MB${aviso}`);
  }, MEM_MS);
  t.unref?.();
}

/**
 * A chave que cifra os segredos em repouso (hoje a do provedor de IA) PRECISA
 * vir do ambiente.
 *
 * Sem `SECRET_KEY`, `ia/cripto.js` gera uma e guarda em `data/.secret` — um
 * arquivo no volume da stack. Em 02/10/2026 a stack foi recriada do zero, o
 * volume foi junto, e com ele a chave: o `ia.json` virou texto cifrado que
 * ninguém mais consegue abrir. O banco guarda a configuração, mas não adianta
 * guardar o cadeado junto com o que ele tranca.
 *
 * O aviso é no boot e é barulhento de propósito. Em desenvolvimento a geração
 * automática continua valendo — é o que deixa clonar o repo e rodar.
 */
function avisarSeChaveEfemera() {
  if (process.env.SECRET_KEY) return;
  console.warn(
    '[cripto] SECRET_KEY não definida — a chave de cifra será gerada em disco e MORRE '
    + 'se a stack for recriada, levando junto a chave do provedor de IA. '
    + 'Defina SECRET_KEY no ambiente: openssl rand -base64 48',
  );
}

if (process.env.HUB_ONLY === 'true' && !config.hub.only) {
  console.warn('[auth] HUB_ONLY=true IGNORADO: falta HUB_SSO_SECRET ou HUB_APP_ID (não há cartão do HUBBI configurado).');
} else if (config.hub.only) {
  console.log(`[auth] HUB_ONLY ativo: só entra quem vem do HUBBI (${config.hub.appIds.length} cartão(ões)) — sem exceção de admin.`);
} else if (config.hub.sso) {
  console.log(`[auth] entrada pelo HUBBI ligada (${config.hub.appIds.length} cartão(ões)); o login com Google continua valendo.`);
}
if (config.hub.segredo && config.hub.segredo.length < 32) {
  console.warn('[auth] HUB_SSO_SECRET com menos de 32 caracteres: use o mesmo HUBBI_SSO_SECRET do HUBBI.');
}

const app = express();
app.disable('x-powered-by');

/**
 * O HUBBI abre este painel num iframe. Com a entrada pelo HUBBI configurada,
 * `frame-ancestors` libera só o próprio site e o HUBBI (produção e staging, a
 * 3011); qualquer outro site que tente enquadrar a tela é barrado pelo navegador.
 *
 * Sem as variáveis do HUBBI o cabeçalho não é enviado, para nada mudar em quem
 * já enquadra o painel hoje.
 */
const QUADROS = "frame-ancestors 'self' https://bi.sebratel.net.br http://186.219.134.246:3011";
if (config.hub.sso) {
  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy', QUADROS);
    res.removeHeader('X-Frame-Options');
    next();
  });
}
app.use(compression());
app.use(cors());
app.use(express.json());

// sessão, gestão de acessos e catálogo de queries
app.use('/api', admin);
// dados do dashboard
app.use('/api', api);

// SPA (build do Vite copiado para server/public na imagem Docker)
if (fs.existsSync(config.publicDir)) {
  app.use(express.static(config.publicDir, { maxAge: '1h', index: false }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    return res.sendFile(path.join(config.publicDir, 'index.html'));
  });
} else {
  console.warn(`[web] pasta ${config.publicDir} não encontrada — servindo apenas a API`);
}

/**
 * A CONFIGURAÇÃO VEM ANTES DE QUALQUER COISA.
 *
 * Papéis e acesso por tela são lidos de forma SÍNCRONA pelo middleware de toda
 * requisição, então precisam estar em memória antes da primeira delas. Por isso
 * o `await` aqui em cima, e não junto da carga de dados: o ETL pode demorar
 * minutos, o cofre leva milissegundos, e subir o servidor antes dele serviria
 * requisição com a matriz de acesso vazia — todo mundo caindo para o padrão.
 *
 * Falha do banco NÃO derruba o boot: `carregar` cai para o espelho local e
 * registra o erro, que a tela de Configurações mostra.
 */
await cofre.carregar();
avisarSeChaveEfemera();

const server = app.listen(config.port, () => {
  console.log(`[web] dashboard comercial em http://0.0.0.0:${config.port}`);
});

server.keepAliveTimeout = 120000;
server.headersTimeout = 125000;

console.log('[etl] carga inicial…');
refreshAll()
  .then(() => {
    console.log('[etl] carga inicial concluída');
    startScheduler();
  })
  .catch((err) => {
    console.error('[etl] falha na carga inicial:', err);
    startScheduler();
  });

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log(`\n[web] ${sig} recebido, encerrando…`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
