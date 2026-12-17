"use client"

import { useRender } from "@base-ui/react/use-render"
import { type VariantProps, cva } from "class-variance-authority"

import { cn } from "@/lib/utils"

const TEXTUAL: ("primary" | "secondary" | "danger" | "text")[] = ["primary", "secondary", "danger", "text"]

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium outline-hidden transition-colors disabled:pointer-events-none disabled:opacity-40 aria-disabled:opacity-40 data-disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5",
  {
    variants: {
      variant: {
        primary: "bg-fg text-on-fg hover:bg-fg/90",
        secondary: "bg-fg/10 text-fg hover:bg-fg/15",
        danger: "bg-danger/10 text-danger hover:bg-danger/15",
        text: "text-fg",
        chip: "min-h-8 bg-raised px-3 py-1 text-left text-meta whitespace-normal text-fg hover:bg-fg/15",
        "icon-solid": "size-11 bg-fg text-on-fg",
        "icon-chip": "size-9 bg-scrim/30 text-fg backdrop-blur-sm hover:bg-scrim/50",
        icon: "size-11 text-fg",
        "icon-muted": "size-11 text-fg-muted",
        glass: "size-11 glass text-fg",
        launcher:
          "size-13 glass text-fg max-tablet:[html:has([data-site-bar])_&]:size-14 [&_svg:not([class*='size-'])]:size-6.5",
      },
      size: {
        sm: "",
        md: "",
        lg: "",
        inline: "",
      },
    },
    compoundVariants: [
      { variant: TEXTUAL, size: "sm", className: "h-8 px-3 text-label" },
      { variant: TEXTUAL, size: "md", className: "h-10 px-4 text-meta" },
      { variant: TEXTUAL, size: "lg", className: "h-12 px-5 text-meta" },
      { variant: "text", size: "inline", className: "inline rounded-none text-left font-normal whitespace-normal" },
      { variant: "icon-chip", size: "sm", className: "size-7" },
      { variant: ["glass", "icon-solid", "icon", "icon-muted"], size: "sm", className: "size-9" },
    ],
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
)

export interface ButtonProps extends useRender.ComponentProps<"button">, VariantProps<typeof buttonVariants> {
  /**
   * Render as something other than a `<button>` — a `<Link>`, in every current caller.
   *
   * This is Base UI's `render`, not shadcn's `asChild`, and the difference is where the children go.
   * `asChild` took the replacement element *as* the child and adopted its children; `render` takes it
   * as a prop, so the children stay on `<Button>`:
   *
   *     <Button asChild><Link href="/x">Sign in</Link></Button>       // before
   *     <Button render={<Link href="/x" />}>Sign in</Button>          // now
   *
   * Passing children to the render element instead of to `<Button>` silently drops them — the props
   * are merged, the children are not.
   */
  render?: useRender.RenderProp
}

const Button = ({ className, variant, size, render, ...props }: ButtonProps) =>
  useRender({
    render,
    defaultTagName: "button",
    props: { className: cn(buttonVariants({ variant, size, className })), ...props },
  })

export { Button, buttonVariants }
