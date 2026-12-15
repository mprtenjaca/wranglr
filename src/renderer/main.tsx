import { createRoot } from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@xterm/xterm/css/xterm.css';
import './styles.css';
import { App } from './App';
import { rp } from './rp';

// Platform-specific layout (Windows: the title bar buttons sit over the toolbar's right end).
document.documentElement.dataset.platform = rp.platform;

createRoot(document.getElementById('root')!).render(<App />);
