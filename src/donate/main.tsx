import { createRoot } from 'react-dom/client';
import '../app/style.css';
import { DonationPage } from './DonationPage';

createRoot(document.getElementById('root')!).render(<DonationPage />);
