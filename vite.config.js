import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// `npm run dev`      -> http://localhost:5173 (desktop)
// `npm run dev:vr`   -> https://<your-LAN-IP>:5443 (Meta Quest browser needs HTTPS for WebXR;
//                       its own port, so it can run alongside `npm run dev`)
export default defineConfig({
  plugins: process.env.HTTPS ? [basicSsl()] : [],
  server: { host: true, port: 5173 },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
