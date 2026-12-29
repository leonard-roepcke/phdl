import './styles/base.css';
import './styles/app.css';
import './styles/panels.css';
import './styles/overlays.css';
import './styles/files.css';
import './styles/interact.css';
import './styles/path.css';
import { watchKeyboardPresence } from './ui/keyboard-presence';
import { App, sharedDesign } from './app/app';

async function boot(): Promise<void> {
  const mount = document.getElementById('app');
  if (!mount) return;
  watchKeyboardPresence();
  const app = new App(mount, await sharedDesign());
  await app.start();
  document.body.classList.add('is-ready');
}

void boot();
