import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"

import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-sm border border-transparent px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-mint/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-colors overflow-hidden",
  {
    variants: {
      variant: {
        default: "bg-mint text-bg [a&]:hover:bg-mint/90",
        secondary:
          "bg-surface-2 text-text [a&]:hover:bg-surface-2/90",
        destructive:
          "bg-alert text-white [a&]:hover:bg-alert/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-alert/60",
        outline:
          "border-hairline text-text-2 [a&]:hover:bg-surface [a&]:hover:text-text",
        ghost: "text-text-2 [a&]:hover:bg-surface [a&]:hover:text-text",
        link: "text-primary underline-offset-4 [a&]:hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
