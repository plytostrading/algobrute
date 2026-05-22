import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { PreFlightCockpit } from './PreFlightCockpit';

const meta: Meta<typeof PreFlightCockpit> = {
  component: PreFlightCockpit,
  title: 'Originate/PreFlightCockpit',
  args: { isOpen: true, onSubmit: () => {}, onSkip: () => {} },
};
export default meta;
type Story = StoryObj<typeof PreFlightCockpit>;
export const Default: Story = {};
export const Closed: Story = { args: { isOpen: false } };
