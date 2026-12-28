import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { NewsCard } from './NewsCard';

const meta: Meta<typeof NewsCard> = {
  component: NewsCard,
  title: 'Originate/widgets/NewsCard',
  args: { ticker: 'PLTR', limit: 5, defaultCollapsed: true },
};
export default meta;

export const Default: StoryObj<typeof NewsCard> = {};

export const Expanded: StoryObj<typeof NewsCard> = {
  args: { defaultCollapsed: false },
};
