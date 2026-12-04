import { createRoot } from 'react-dom/client';
import App from './App';
import 'vsfx-viewer/style.css';
import './styles.css';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Không tìm thấy #root');

createRoot(rootEl).render(
    <App />
);
