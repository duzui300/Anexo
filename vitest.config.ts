import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    globals: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/unit/**/*.test.ts'],
          exclude: ['tests/unit/conversations.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'component',
          environment: 'jsdom',
          setupFiles: ['./tests/setup.ts'],
          include: ['tests/component/**/*.test.tsx', 'tests/unit/conversations.test.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/entrypoints/**', 'src/types/**', 'src/**/*.d.ts'],
      thresholds: {
        statements: 88,
        branches: 78,
        functions: 86,
        lines: 90,
        'src/features/data/useDataTransfer.ts': { branches: 75 },
        'src/chatgpt/context.ts': { branches: 75 },
        'src/app/rail/use-active-turn.ts': { branches: 75 },
        'src/app/overlay/SessionAiDrawer.tsx': { branches: 75 },
        'src/app/sidebar/App.tsx': { branches: 75 },
        'src/app/rail/SideChatPanel.tsx': { branches: 75 },
        'src/app/sidebar/ConversationSection.tsx': { branches: 75 },
      },
    },
  },
});
