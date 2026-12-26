// Docktron Hyper-Realistic Reboot: the HUD is the whole app. Desktop/web,
// Business, Essentials, Self-test and Chat tabs are frozen in the backlog —
// their code stays dormant in the repo, unreachable from this entry.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import Hud from './hud/Hud';
import './hud/hud.css';
createRoot(document.getElementById('root')!).render(
  <StrictMode><Hud /></StrictMode>,
);
