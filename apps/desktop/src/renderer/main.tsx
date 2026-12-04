import '@vitejs/plugin-react/preamble';
import { createRoot } from 'react-dom/client';
import Desktop from './Desktop';
createRoot(document.getElementById('root')!).render(<Desktop />);
