import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { PipelineCheck } from './_PipelineCheck'

const meta: Meta<typeof PipelineCheck> = {
  component: PipelineCheck,
  title: 'Originate/_PipelineCheck',
}
export default meta

export const Default: StoryObj<typeof PipelineCheck> = {}
