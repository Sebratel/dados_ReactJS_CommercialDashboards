import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { SessionProvider, iniciarEntradaHub } from './auth/session.jsx';
import './theme.css';
import './config.css';
import './preditivo.css';
import './insights.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { refetchOnWindowFocus: true, retry: 1 },
  },
});

/**
 * A troca do `?sso_token=` do HUBBI acontece ANTES de montar: assim a tela já
 * encontra a sessão e não mostra o login. Falha na troca não impede a montagem —
 * a tela de login mostra o motivo.
 */
iniciarEntradaHub().catch(() => {}).finally(() => ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <SessionProvider>
          <App />
        </SessionProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
));
