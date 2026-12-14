import type { ComponentProps } from "react";

export function Button({
  className = "",
  tone,
  type = "button",
  ...props
}: ComponentProps<"button"> & {
  tone?: "primary" | "danger" | "ghost" | undefined;
}) {
  return <button type={type} className={`bbui-button ${className}`.trim()} data-tone={tone} {...props} />;
}
