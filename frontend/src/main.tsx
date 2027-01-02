import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Registers the nldd-* custom elements we use.
import './components/nldd/register';
// Tokens, fonts and the reset. Before our own stylesheet, which reads the tokens.
import '@nldd/design-system/styles';
// The theme color. It only applies together with data-nldd-theme on <html> in
// index.html, and its selector beats the default tokens in any order.
import '@nldd/design-system/styles/themes/paars';
// Before the app: the browser offers to install it only once, while loading.
import './utils/installApp';
import App from './App';
import './utilities.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
