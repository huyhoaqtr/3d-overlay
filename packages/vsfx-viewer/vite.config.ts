import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// build thư viện -> dist/index.js (lõi) + dist/react.js (component React) + dist/style.css.
// three, three-mesh-bvh, react để ngoài (peer / dependency của package); worker nhúng inline (`?worker&inline`)
// và tự gộp three bên trong (worker không dùng được import trần của trang).
export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  build: {
    outDir: 'dist',
    emptyOutDir: false,             // .d.ts do tsc ghi trước vào dist
    copyPublicDir: false,
    sourcemap: false,
    lib: {
      entry: { index: 'src/index.ts', react: 'src/react/index.ts' },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
      cssFileName: 'style',
    },
    rollupOptions: {
      external: [/^three($|\/)/, 'three-mesh-bvh', 'react', 'react/jsx-runtime', 'react-dom'],
    },
  },
});
