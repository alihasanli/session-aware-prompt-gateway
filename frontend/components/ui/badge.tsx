import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground shadow hover:bg-primary/80",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground shadow hover:bg-destructive/80",
        outline: "text-foreground",
        // Gateway actions and ledger states
        pseudonymize: "border-pseudo/30 bg-pseudo/10 text-pseudo font-medium",
        generalize: "border-gen/30 bg-gen/10 text-gen font-medium",
        block: "border-block/30 bg-block/10 text-block font-medium",
        ledger: "border-qi/30 bg-qi/10 text-qi font-medium",
        allow: "border-border bg-muted text-muted-foreground font-medium",
        ok: "border-ok/30 bg-ok/10 text-ok font-medium",
        warn: "border-qi/30 bg-qi/10 text-qi font-medium",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  )
}

export { Badge, badgeVariants }
