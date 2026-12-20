import { defineConfig } from 'vitest/config'

// The tests need none of the page's plugins or aliases (vite.config.ts): they read src/chart
// and src/play alone.
export default defineConfig({
  test: { include: ['tests/**/*.test.ts'] },
})
