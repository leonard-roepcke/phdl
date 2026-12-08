import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import './styles/base.css';
import './styles/app.css';
import './styles/panels.css';
import './styles/overlays.css';
import './styles/files.css';
import './styles/interact.css';
import { App, sharedDesign } from './app/app';

async function boot(): Promise<void> {
  const mount = document.getElementById('app');
  if (!mount) return;
  const app = new App(mount, await sharedDesign());
  await app.start();
  document.body.classList.add('is-ready');
}

void boot();
