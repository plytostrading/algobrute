import type { Preview } from '@storybook/nextjs-vite'
import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import '../app/globals.css'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: Infinity } },
})

const preview: Preview = {
  parameters: {
    nextjs: { appDirectory: true },
    actions: { argTypesRegex: '^on[A-Z].*' },
    backgrounds: {
      default: 'app',
      values: [{ name: 'app', value: '#0a0a0a' }],
    },
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
    a11y: {
      // 'todo' - show a11y violations in the test UI only
      // 'error' - fail CI on a11y violations
      // 'off' - skip a11y checks entirely
      test: 'todo',
    },
  },
  decorators: [
    (Story) => (
      <QueryClientProvider client={queryClient}>
        <Story />
      </QueryClientProvider>
    ),
  ],
}

export default preview
