import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { TickerPanel } from './TickerPanel';

const meta: Meta<typeof TickerPanel> = {
  component: TickerPanel,
  title: 'Originate/TickerPanel',
};
export default meta;
type Story = StoryObj<typeof TickerPanel>;

export const Default: Story = { args: { ticker: 'PLTR' } };
