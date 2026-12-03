import '@xyflow/react/dist/style.css';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { Boundary } from './Boundary.tsx';
import { registerSW } from './pwa.ts';
import { applyTheme } from './theme.ts';
import { connect } from './store.ts';
import './styles.css';
import './calm.css';
import './workspace.css';
import './shell.css';

applyTheme();
registerSW();
connect();
createRoot(document.getElementById('root')!).render(
  <Boundary>
    <App />
  </Boundary>,
);
