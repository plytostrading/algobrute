import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { TickerRail } from './TickerRail';

const meta: Meta<typeof TickerRail> = {
  component: TickerRail,
  title: 'Originate/TickerRail',
  args: {
    addTicker: () => {},
    removeTicker: () => {},
    setActiveTicker: () => {},
  },
};
export default meta;
type Story = StoryObj<typeof TickerRail>;

export const Empty: Story = {
  args: { tickers: [], activeTicker: null },
};

export const SingleTicker: Story = {
  args: { tickers: ['PLTR'], activeTicker: 'PLTR' },
};

export const ThreeTickers: Story = {
  args: { tickers: ['PLTR', 'NVDA', 'TSLA'], activeTicker: 'NVDA' },
};
