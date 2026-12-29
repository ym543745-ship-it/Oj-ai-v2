import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {initAppAutoUpdate} from './lib/autoUpdate.ts';

initAppAutoUpdate();

createRoot(document.getElementById('root')!).render(<App />);
