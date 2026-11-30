import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return;
            // Mermaid faz code-split interno — não forçar chunk único.
            if (id.includes('mermaid') || id.includes('@mermaid-js')) return;
            if (
              id.includes('react-force-graph') ||
              id.includes('force-graph') ||
              id.includes('react-kapsule') ||
              id.includes('kapsule') ||
              id.includes('d3-')
            ) {
              return 'graph-vendor';
            }
            if (id.includes('firebase')) return 'firebase';
            if (id.includes('lucide-react')) return 'lucide';
            if (id.includes('react-dom') || id.includes('/react/')) return 'react-vendor';
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
