import { cn } from "@/lib/cn";
import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "ghost" | "outline" | "danger";
type Size = "default" | "sm" | "lg";

const styles: Record<Variant, string> = {
  primary: "bridge-gradient text-accent-fg shadow-[0_10px_24px_rgba(0,114,188,.28)] hover:brightness-110 hover:shadow-[0_14px_30px_rgba(0,114,188,.34)]",
  ghost: "bg-accent-soft text-fg hover:bg-accent-soft/70",
  outline: "border border-line-strong bg-surface text-fg hover:bg-accent-soft",
  danger: "border border-line-strong bg-surface text-fg hover:bg-fg/5",
};

const sizeStyles: Record<Size, string> = {
  default: "h-11 min-h-11 px-5 text-sm",
  sm: "h-11 min-h-11 px-4 text-xs",
  lg: "h-12 min-h-12 px-6 text-base",
};

export function Button({
  variant = "primary",
  size = "default",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return (
    <button
      className={cn(
        "inline-flex max-w-full items-center justify-center text-center gap-2 rounded-full font-semibold transition-[transform,background-color,filter,box-shadow] duration-200 ease-out hover:-translate-y-px active:translate-y-0 active:scale-[0.98] disabled:opacity-50 disabled:hover:translate-y-0",
        sizeStyles[size],
        styles[variant],
        className,
      )}
      {...props}
    />
  );
}
