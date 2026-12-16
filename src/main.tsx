import React from 'react';
import { createRoot } from 'react-dom/client';
import csvText from '../data/nascar_simulator_2008_2012_2016_2019_2026.csv?raw';
import pointsCsvText from '../data/nascar_points_and_playoffs_2008_2012_2016_2019_2026.csv?raw';
import { buildDataset } from './engine';
import { StoreProvider } from './ui/store';
import { App } from './ui/App';
import { ThemeProvider } from './ui/theme';
import '@fontsource/saira-extra-condensed/latin-800.css';
import '@fontsource/teko/latin-600.css';
import '@fontsource/bungee/latin-400.css';
import '@fontsource/racing-sans-one/latin-400.css';
import './styles.css';

// Older browsers (Safari before 15.4) lack structuredClone; career state is plain JSON data.
if (typeof globalThis.structuredClone !== 'function') {
  (globalThis as { structuredClone: <T>(v: T) => T }).structuredClone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
}

// The historical dataset ships with the app and is parsed once at startup.
const ds = buildDataset(csvText, pointsCsvText);

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <StoreProvider ds={ds}>
        <App />
      </StoreProvider>
    </ThemeProvider>
  </React.StrictMode>,
);
