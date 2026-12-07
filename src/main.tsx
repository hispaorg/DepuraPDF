import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Permite al CSS adaptar la cabecera al sistema (p. ej. hueco para los semáforos de macOS).
document.documentElement.dataset.platform = window.depuraDesktop?.platform ?? 'web';

createRoot(document.getElementById('root')!).render(<App />);
