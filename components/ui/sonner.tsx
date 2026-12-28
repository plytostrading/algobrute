"use client"

import { Toaster as Sonner } from "sonner"

type ToasterProps = React.ComponentProps<typeof Sonner>

function Toaster({ ...props }: ToasterProps) {
  return (
    <Sonner
      theme="light"
      className="toaster group"
      style={
        {
          "--normal-bg": "var(--bg)",
          "--normal-border": "var(--hairline)",
          "--normal-text": "var(--text)",
          "--success-bg": "var(--bg)",
          "--success-border": "var(--hairline)",
          "--success-text": "var(--text)",
          "--error-bg": "var(--bg)",
          "--error-border": "var(--hairline)",
          "--error-text": "var(--text)",
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
