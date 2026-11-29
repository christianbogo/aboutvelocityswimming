import { forwardRef, type HTMLAttributes } from "react";
import { cn } from "@/lib/classes";

type CardProps = HTMLAttributes<HTMLDivElement>;

export const Card = forwardRef<HTMLDivElement, CardProps>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "rounded-2xl bg-surface border border-border shadow-xs p-5 md:p-6 text-text-primary motion-safe:animate-card-enter",
        className,
      )}
      {...props}
    />
  ),
);
Card.displayName = "Card";
