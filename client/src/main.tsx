import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './styles.css';
import { AuthProvider } from './auth';
import { UiProvider } from './ui';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode><BrowserRouter><UiProvider><AuthProvider><App /></AuthProvider></UiProvider></BrowserRouter></StrictMode>,
);
