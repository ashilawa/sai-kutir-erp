import React, { ReactNode, useMemo } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { AuthProvider, useAuth } from './auth';
import { ToastProvider } from './components/common';
import { createAppTheme } from './theme';
import App from './App';

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } } });

/** Each society gets its own brand colour; the platform console uses the default. */
function Themed({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const theme = useMemo(() => createAppTheme(session?.societyId ? session.brandColor : undefined), [session?.societyId, session?.brandColor]);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {children}
    </ThemeProvider>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <Themed>
            <ToastProvider>
              <App />
            </ToastProvider>
          </Themed>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
