import '@vitejs/plugin-react/preamble';
import { createRoot } from 'react-dom/client';
import Browser from './Browser';
createRoot(document.getElementById('root')!).render(<Browser />);
