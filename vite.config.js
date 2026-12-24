import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

let apiBase;
export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: 'duet-api-preconnect',
    apply: 'build',
    configResolved(config) {
      const env = config.env;
      const url = env.VITE_API_URL || env.VITE_SOCKET_URL;
      apiBase = url?.startsWith('https://') ? url.trim().replace(/\/+$/, '') : null;
    },
    transformIndexHtml(_html, { bundle }) {
      const tags = [];
      if (apiBase) {
        tags.push({ tag: 'link', attrs: { rel: 'preconnect', href: new URL(apiBase).origin, crossorigin: '' } });
        tags.push({ tag: 'meta', attrs: { name: 'duet-api', content: apiBase } });
      }
      // Only expose build-generated paths. The early loader chooses one page.
      for (const chunk of Object.values(bundle || {})) {
        if (chunk.type !== 'chunk' || !['LandingPage', 'CommunityPage', 'CommunityInbox', 'CommunityProfile', 'RoomView'].includes(chunk.name)) continue;
        tags.push({ tag: 'meta', attrs: { name: 'duet-page-' + chunk.name, content: '/' + chunk.fileName } });
      }
      return tags.map(tag => ({ ...tag, injectTo: 'head-prepend' }));
    },
  }],
  build: {
    rollupOptions: {
      input: { main: 'index.html', splash: 'splash.html', pip: 'pip.html' },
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
