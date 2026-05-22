import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { DReasoning } from './DReasoning';

const meta: Meta<typeof DReasoning> = {
  component: DReasoning,
  title: 'Originate/DReasoning',
};
export default meta;
type Story = StoryObj<typeof DReasoning>;

export const Null: Story = { args: { reasoning: null } };

export const Short: Story = {
  args: {
    reasoning:
      'I considered three approaches before settling on momentum-based filtering.',
  },
};

export const Long: Story = {
  args: {
    reasoning: `Step 1: Examined the user's request for swing-trading strategies on PLTR.

Step 2: Considered three signal families:
  - Trend-following (e.g., MACD crossovers)
  - Mean-reversion (e.g., Bollinger Band reversals)
  - Momentum (e.g., RSI oversold/overbought)

Step 3: Selected momentum because the user specified moderate risk tolerance + swing holding period, which aligns with momentum's typical 2-10 day holding patterns.

Step 4: Composed the recipe with conservative position sizing (5% fixed pct) to match risk profile.`,
  },
};
