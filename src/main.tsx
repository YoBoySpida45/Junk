import React from 'react';
import { createRoot } from 'react-dom/client';
import csvText from '../data/nascar_simulator_2008_2012_2016_2019_2026.csv?raw';
import { buildDataset } from './engine';
import { StoreProvider } from './ui/store';
import { App } from './ui/App';
import './styles.css';

// The historical dataset ships with the app and is parsed once at startup.
const ds = buildDataset(csvText);

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <StoreProvider ds={ds}>
      <App />
    </StoreProvider>
  </React.StrictMode>,
);
