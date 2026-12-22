import { defineConfig } from 'vitest/config'
import { tjaparser } from './tools/tjaparser'

// The tests need none of the page's plugins (vite.config.ts), only the parser.
export default defineConfig({
  resolve: { alias: tjaparser },
  test: { include: ['tests/**/*.test.ts'] },
})
