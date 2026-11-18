import { cn } from "launcher/renderer/lib/cn.ts";

/**
 * The figure fills about 40% of the artwork's square, so it is drawn this much larger than its
 * layout box; the surplus is transparent and needs no clipping.
 */
const ARTWORK_SCALE = 2.2;

/** The Theatron mark, transparent artwork centred in a box of `size` pixels. */
export function BrandMark({
  className,
  src,
  size = 40,
}: {
  src: string;
  className?: string;
  size?: number;
}) {
  return (
    <span
      className={cn("relative inline-flex shrink-0", className)}
      style={{ width: size, height: size }}
    >
      <img
        src={src}
        alt=""
        draggable={false}
        className="absolute top-1/2 left-1/2 max-w-none -translate-x-1/2 -translate-y-1/2 object-contain select-none"
        style={{ width: size * ARTWORK_SCALE, height: size * ARTWORK_SCALE }}
      />
    </span>
  );
}
