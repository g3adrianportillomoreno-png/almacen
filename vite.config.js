import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    react(), 
    tailwindcss(),
    basicSsl() // Permite usar https:// localmente para poder probar la cámara en el celular
  ],
  server: {
    host: true // Expone la app a la red local (WIFI)
  },
  build: {
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom)[\\/]/
            },
            {
              name: 'vendor-supabase',
              test: /[\\/]node_modules[\\/]@supabase[\\/]/
            },
            {
              name: 'vendor-xlsx',
              test: /[\\/]node_modules[\\/](xlsx|exceljs)[\\/]/
            },
            {
              name: 'vendor-pdf',
              test: /[\\/]node_modules[\\/]pdfjs-dist[\\/]/
            },
            {
              name: 'vendor-scanner',
              test: /[\\/]node_modules[\\/]html5-qrcode[\\/]/
            }
          ]
        }
      }
    }
  }
})
