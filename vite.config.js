import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

let apiOrigin;
export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: 'duet-api-preconnect',
    apply: 'build',
    configResolved(config) {
      const env = config.env;
      const url = env.VITE_API_URL || env.VITE_SOCKET_URL;
      apiOrigin = url?.startsWith('https://') ? new URL(url).origin : null;
    },
    transformIndexHtml() {
      if (!apiOrigin) return [];
      return [{ tag: 'link', attrs: { rel: 'preconnect', href: apiOrigin, crossorigin: '' }, injectTo: 'head-prepend' }];
    },
  }],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/livekit-client')) return 'vendor-livekit';
          if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) return 'vendor-react';
          if (id.includes('node_modules/lucide-react')) return 'vendor-icons';
          if (id.includes('node_modules/socket.io-client')) return 'vendor-socket';
          if (id.includes('node_modules/qrcode')) return 'vendor-qrcode';
        },
      },
    },
  },
});
