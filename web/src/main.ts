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
import { App, initialSource } from './app/app';

async function boot(): Promise<void> {
  const mount = document.getElementById('app');
  if (!mount) return;
  const { source, title } = await initialSource();
  const app = new App(mount, source, title);
  await app.start();
  document.body.classList.add('is-ready');
}

void boot();
