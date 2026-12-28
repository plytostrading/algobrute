import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { OHLCVChart } from './OHLCVChart';

const meta: Meta<typeof OHLCVChart> = {
  component: OHLCVChart,
  title: 'Originate/widgets/OHLCVChart',
  args: { ticker: 'PLTR', period: '18m' },
};
export default meta;
type Story = StoryObj<typeof OHLCVChart>;

/**
 * Default story renders against whatever ``/api/market/ohlcv/:ticker``
 * resolves to in the Storybook runtime.  Without an MSW Storybook addon
 * configured the widget will exercise its loading → error path, which
 * is itself a useful visual baseline for the failure surface.  A
 * populated-data story requires story-level MSW handlers and is
 * deferred to a follow-up commit alongside the wire-up task.
 */
export const Default: Story = {};
