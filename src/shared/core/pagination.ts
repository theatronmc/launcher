import { isNumber, isRecord } from "launcher/shared/core/guards.ts";

/** Every engine listing answers with this envelope. `total` is the unpaged count. */
export interface PagedResult<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
}

export function isPagedResult<T>(
  value: unknown,
  isItem: (item: unknown) => item is T,
): value is PagedResult<T> {
  return (
    isRecord(value) &&
    Array.isArray(value.data) &&
    (value.data as unknown[]).every(isItem) &&
    isNumber(value.total) &&
    isNumber(value.limit) &&
    isNumber(value.offset)
  );
}
