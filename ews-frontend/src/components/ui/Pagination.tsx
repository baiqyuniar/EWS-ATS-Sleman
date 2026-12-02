import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";

interface Props {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
}

type PageItem = number | "ellipsis-left" | "ellipsis-right";

// Hasilkan daftar nomor halaman dengan elipsis, mis. 1 … 4 5 [6] 7 8 … 20
export function buildPageItems(page: number, totalPages: number): PageItem[] {
  const MAX_VISIBLE = 7;
  if (totalPages <= MAX_VISIBLE) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const items: PageItem[] = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(totalPages - 1, page + 1);

  // Pertahankan jumlah item konstan di dekat awal/akhir
  const nearStart = page <= 4;
  const nearEnd = page >= totalPages - 3;

  if (nearStart) {
    for (let i = 2; i <= 5; i++) items.push(i);
    items.push("ellipsis-right");
  } else if (nearEnd) {
    items.push("ellipsis-left");
    for (let i = totalPages - 4; i <= totalPages - 1; i++) items.push(i);
  } else {
    items.push("ellipsis-left");
    for (let i = start; i <= end; i++) items.push(i);
    items.push("ellipsis-right");
  }
  items.push(totalPages);
  return items;
}

const navBtn =
  "inline-flex items-center justify-center w-9 h-9 rounded-xl border border-slate-200 text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50 transition";

export default function Pagination({ page, totalPages, onChange }: Props) {
  const [jumpValue, setJumpValue] = useState("");

  useEffect(() => {
    setJumpValue("");
  }, [page]);

  if (totalPages <= 1) return null;

  const items = buildPageItems(page, totalPages);

  const submitJump = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(jumpValue);
    if (Number.isInteger(n) && n >= 1 && n <= totalPages && n !== page) {
      onChange(n);
    }
    setJumpValue("");
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 border-t border-slate-100">
      <p className="text-sm text-slate-500">
        Halaman <span className="font-semibold text-slate-700">{page}</span> dari{" "}
        <span className="font-semibold text-slate-700">{totalPages}</span>
      </p>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-label="Halaman pertama"
          title="Halaman pertama"
          disabled={page <= 1}
          onClick={() => onChange(1)}
          className={navBtn}
        >
          <ChevronsLeft size={16} />
        </button>
        <button
          type="button"
          aria-label="Halaman sebelumnya"
          title="Sebelumnya"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
          className={navBtn}
        >
          <ChevronLeft size={16} />
        </button>

        {items.map((item, idx) =>
          typeof item === "number" ? (
            <button
              key={item}
              type="button"
              aria-label={`Halaman ${item}`}
              aria-current={item === page ? "page" : undefined}
              onClick={() => item !== page && onChange(item)}
              className={`min-w-9 h-9 px-2.5 rounded-xl text-sm font-medium border transition ${
                item === page
                  ? "bg-blue-600 border-blue-600 text-white shadow-sm"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              {item}
            </button>
          ) : (
            <span
              key={`${item}-${idx}`}
              className="w-6 text-center text-slate-400 select-none"
            >
              …
            </span>
          ),
        )}

        <button
          type="button"
          aria-label="Halaman berikutnya"
          title="Berikutnya"
          disabled={page >= totalPages}
          onClick={() => onChange(page + 1)}
          className={navBtn}
        >
          <ChevronRight size={16} />
        </button>
        <button
          type="button"
          aria-label="Halaman terakhir"
          title="Halaman terakhir"
          disabled={page >= totalPages}
          onClick={() => onChange(totalPages)}
          className={navBtn}
        >
          <ChevronsRight size={16} />
        </button>

        <form onSubmit={submitJump} className="flex items-center gap-1.5 ml-2">
          <label htmlFor="pagination-jump" className="text-xs text-slate-500">
            Ke hal.
          </label>
          <input
            id="pagination-jump"
            type="number"
            inputMode="numeric"
            min={1}
            max={totalPages}
            value={jumpValue}
            onChange={(e) => setJumpValue(e.target.value)}
            placeholder={String(page)}
            className="w-16 h-9 px-2 rounded-xl border border-slate-200 text-sm text-center focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </form>
      </div>
    </div>
  );
}
