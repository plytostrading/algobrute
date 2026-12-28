import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { TickerTabs } from './TickerTabs';

const meta: Meta<typeof TickerTabs> = {
  component: TickerTabs,
  title: 'Originate/TickerTabs',
  args: {
    addTicker: () => {},
    removeTicker: () => {},
    setActiveTicker: () => {},
  },
};
export default meta;
type Story = StoryObj<typeof TickerTabs>;

export const Empty: Story = {
  args: { tickers: [], activeTicker: null },
};

export const TwoTickers: Story = {
  args: { tickers: ['PLTR', 'NVDA'], activeTicker: 'PLTR' },
};
