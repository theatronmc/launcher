import type { LucideIcon } from "lucide-react";

export interface StatItem {
  icon: LucideIcon;
  label: string;
  value: string;
  /** A quieter second line under the value. */
  sub?: string;
  className?: string;
}
