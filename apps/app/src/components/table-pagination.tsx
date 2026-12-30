import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@stepfield/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

function buildPageSlots(page: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const slots: Array<number | "ellipsis"> = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(totalPages - 1, page + 1);
  if (start > 2) slots.push("ellipsis");
  for (let p = start; p <= end; p++) slots.push(p);
  if (end < totalPages - 1) slots.push("ellipsis");
  slots.push(totalPages);
  return slots;
}

export function TablePagination({
  page,
  pageSize,
  total,
  totalPages,
  onPageChange,
  onPageSizeChange,
  isFetching = false,
  itemLabel = "items",
}: {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
  isFetching?: boolean;
  itemLabel?: string;
}) {
  const safeTotalPages = Math.max(1, totalPages);
  const safePage = Math.min(Math.max(1, page), safeTotalPages);
  const startIdx = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(total, safePage * pageSize);
  const slots = buildPageSlots(safePage, safeTotalPages);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sf-line bg-sf-inset/45 px-4 py-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
        <span className="tabular-nums">
          {total === 0 ? (
            `0 ${itemLabel}`
          ) : (
            <>
              Showing{" "}
              <span className="font-medium text-foreground">
                {startIdx.toLocaleString()}–{endIdx.toLocaleString()}
              </span>{" "}
              of <span className="font-medium text-foreground">{total.toLocaleString()}</span>{" "}
              {itemLabel}
            </>
          )}
        </span>

        {onPageSizeChange ? (
          <div className="flex items-center gap-1.5">
            <span>Rows</span>
            <Select
              value={String(pageSize)}
              onValueChange={(v) => onPageSizeChange(Number(v))}
            >
              <SelectTrigger size="xs" className="w-17 font-mono tabular-nums">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAGE_SIZE_OPTIONS.map((opt) => (
                  <SelectItem key={opt} value={String(opt)}>
                    {opt}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-1">
        <Button
          variant="secondary"
          size="xs"
          disabled={safePage <= 1 || isFetching}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft className="size-3.5" aria-hidden />
          Prev
        </Button>

        <div className="hidden items-center gap-1 sm:flex">
          {slots.map((slot, idx) =>
            slot === "ellipsis" ? (
              <span
                key={`e-${idx}`}
                className="px-1.5 text-xs text-muted-foreground"
                aria-hidden="true"
              >
                …
              </span>
            ) : (
              <Button
                key={slot}
                variant={slot === safePage ? "primary" : "ghost"}
                size="xs"
                disabled={isFetching && slot !== safePage}
                onClick={() => onPageChange(slot)}
                aria-current={slot === safePage ? "page" : undefined}
                className="min-w-7 px-2 font-mono tabular-nums"
              >
                {slot}
              </Button>
            ),
          )}
        </div>

        <span className="px-2 font-mono text-xs tabular-nums text-muted-foreground sm:hidden">
          {safePage}/{safeTotalPages}
        </span>

        <Button
          variant="secondary"
          size="xs"
          disabled={safePage >= safeTotalPages || isFetching}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="Next page"
        >
          Next
          <ChevronRight className="size-3.5" aria-hidden />
        </Button>
      </div>
    </div>
  );
}
