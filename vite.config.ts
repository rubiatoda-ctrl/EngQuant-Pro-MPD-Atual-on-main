import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  define: {
    // Garante que o process.env.GEMINI_API_KEY funcione no código do cliente,
    // mapeando para a variável exposta pelo Vite (VITE_API_KEY ou configuração de define)
    'process.env.GEMINI_API_KEY': JSON.stringify(process.env.GEMINI_API_KEY)
  },
  build: {
    outDir: 'dist',
    sourcemap: false
  }
});