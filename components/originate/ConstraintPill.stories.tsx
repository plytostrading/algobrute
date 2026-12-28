import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { ConstraintPill } from './ConstraintPill';

const meta: Meta<typeof ConstraintPill> = {
  component: ConstraintPill,
  title: 'Originate/ConstraintPill',
  args: {
    label: 'holding period',
    isEditing: false,
    onEditStart: () => {},
    onEditEnd: () => {},
  },
};
export default meta;
type Story = StoryObj<typeof ConstraintPill>;

export const Unset: Story = {
  args: { value: null, children: <div>Edit content here</div> },
};
export const Set: Story = {
  args: {
    value: 'Swing',
    children: <div>Edit content here</div>,
    onClear: () => {},
  },
};
export const Editing: Story = {
  args: {
    value: 'Swing',
    isEditing: true,
    children: (
      <select>
        <option>Swing</option>
        <option>Positional</option>
      </select>
    ),
  },
};
