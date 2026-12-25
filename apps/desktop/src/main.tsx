import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ShowcasePage } from './app/ShowcasePage';
import { SIMULATED } from './data/dataSource';
import '@fontsource-variable/inter';
import './styles/tokens.css';
import './styles/global.css';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Root element #root not found');

if (SIMULATED) document.title = 'Aperture Demo (simulated data)';

createRoot(rootElement).render(
  <StrictMode>{window.location.hash === '#showcase' ? <ShowcasePage /> : <App />}</StrictMode>,
);
