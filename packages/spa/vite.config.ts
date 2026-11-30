import { reactRouter } from '@react-router/dev/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite-plus'

export default defineConfig(({ mode }) => {
  return {
    plugins: [mode === 'test' ? react() : reactRouter()],
    test: {
      // Vitest v4 compatibility: preserve mock call history.
      // Remove after tests no longer rely on calls from setup or earlier tests.
      // https://viteplus.dev/guide/vitest-v5#remove-unneeded-compatibility-settings
      // https://vitest.dev/guide/migration/#clearmocks-is-enabled-by-default
      clearMocks: false,
      environment: 'happy-dom',
      exclude: ['**/node_modules/**', '**/dist/**', '**/.react-router/**']
    }
  }
})
