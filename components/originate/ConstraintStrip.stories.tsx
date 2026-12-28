import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { ConstraintStrip } from './ConstraintStrip';

const meta: Meta<typeof ConstraintStrip> = {
  component: ConstraintStrip,
  title: 'Originate/ConstraintStrip',
  args: { setPreConditioning: () => {}, onEditAll: () => {} },
};
export default meta;
type Story = StoryObj<typeof ConstraintStrip>;

export const Empty: Story = { args: { preConditioning: null } };

export const Populated: Story = {
  args: {
    preConditioning: {
      tickers: ['PLTR', 'NVDA'],
      holding_period: 'swing',
      strategy_class_hint: 'momentum',
      position_sizing: 'fixed_pct',
      position_size_pct: 0.05,
      risk_tolerance: 'moderate',
    },
  },
};

export const PartiallySet: Story = {
  args: {
    preConditioning: {
      tickers: ['PLTR'],
      holding_period: 'positional',
      strategy_class_hint: null,
      position_sizing: null,
      position_size_pct: null,
      risk_tolerance: 'aggressive',
    },
  },
};
