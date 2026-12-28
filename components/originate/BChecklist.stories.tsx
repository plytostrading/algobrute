import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { BChecklist } from './BChecklist';

const meta: Meta<typeof BChecklist> = {
  component: BChecklist,
  title: 'Originate/BChecklist',
};
export default meta;
type Story = StoryObj<typeof BChecklist>;

export const Pending: Story = {
  args: {
    progress: {
      turnId: 't1',
      steps: {
        pre_process: 'pending',
        render_prompt: 'pending',
        guard: 'pending',
        llm_call: 'pending',
        commit_turn: 'pending',
      },
      duration_ms: null,
    },
  },
};

export const ActiveOnPreProcess: Story = {
  args: {
    progress: {
      turnId: 't1',
      steps: {
        pre_process: 'active',
        render_prompt: 'pending',
        guard: 'pending',
        llm_call: 'pending',
        commit_turn: 'pending',
      },
      duration_ms: null,
    },
  },
};

export const HalfDone: Story = {
  args: {
    progress: {
      turnId: 't1',
      steps: {
        pre_process: 'done',
        render_prompt: 'done',
        guard: 'done',
        llm_call: 'active',
        commit_turn: 'pending',
      },
      duration_ms: null,
    },
  },
};

export const Complete: Story = {
  args: {
    progress: {
      turnId: 't1',
      steps: {
        pre_process: 'done',
        render_prompt: 'done',
        guard: 'done',
        llm_call: 'done',
        commit_turn: 'done',
      },
      duration_ms: 1234,
    },
  },
};

export const NoProgress: Story = { args: { progress: null } };
