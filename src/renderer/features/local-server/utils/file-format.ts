import type { FormatLocale } from "launcher/shared/core/interface-language.ts";

export function formatFileSize(bytes: number | null, locale: FormatLocale) {
  if (bytes === null) return "—";
  const [unit, divisor] =
    bytes >= 1024 * 1024
      ? (["MB", 1024 * 1024] as const)
      : bytes >= 1024
        ? (["KB", 1024] as const)
        : (["B", 1] as const);
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / divisor)} ${unit}`;
}

export function formatModified(value: string, locale: FormatLocale) {
  return new Date(value).toLocaleString(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
