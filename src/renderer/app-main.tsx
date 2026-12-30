import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './styles/vkx.css';
import { App } from './App';
import { initPlatformBridge } from './platform/tauri-bridge';

async function bootstrap() {
  await initPlatformBridge();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}

void bootstrap();
