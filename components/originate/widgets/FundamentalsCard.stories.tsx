import type { Meta, StoryObj } from '@storybook/nextjs-vite';

import { FundamentalsCard } from './FundamentalsCard';

const meta: Meta<typeof FundamentalsCard> = {
  component: FundamentalsCard,
  title: 'Originate/widgets/FundamentalsCard',
  args: { ticker: 'PLTR', defaultCollapsed: true },
};
export default meta;

type Story = StoryObj<typeof FundamentalsCard>;

export const Default: Story = {};

export const Expanded: Story = { args: { defaultCollapsed: false } };
