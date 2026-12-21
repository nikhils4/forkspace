import '@xyflow/react/dist/style.css';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { Boundary } from './Boundary.tsx';
import { MotionRoot } from './motion.tsx';
import { removeOldServiceWorker } from './pwa.ts';
import { applyMono, applyTheme } from './theme.ts';
import { applySizes } from './Grip.tsx';
import { applyLook, loadCustomCss } from './look.ts';
import { connect } from './store.ts';
import './styles.css';
import './calm.css';
import './workspace.css';
import './shell.css';
import './sidebar.css';
import './themes.css';
import './polish.css';
import './home.css';
import './constellation.css';
import './codewindow.css';
import { keepBalanced } from './contrast.ts';

applyTheme();
applyMono();
applyLook();
applySizes();
loadCustomCss();
keepBalanced();
removeOldServiceWorker();
connect();
createRoot(document.getElementById('root')!).render(
  <Boundary>
    <MotionRoot>
      <App />
    </MotionRoot>
  </Boundary>,
);
