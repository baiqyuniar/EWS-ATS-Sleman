import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";

export interface SelectOption {
  value: string | number;
  label: string;
  /**
   * Opsi tersembunyi tidak ditampilkan di daftar pilihan, tetapi tetap dipakai
   * untuk menampilkan label nilai yang sedang terpilih (mis. data lama/duplikat).
   */
  hidden?: boolean;
}

interface SearchableSelectProps {
  options: SelectOption[];
  value: string | number | undefined | null;
  onChange: (value: string | number) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  required?: boolean;
  emptyText?: string;
  maxVisibleOptions?: number;
}

export default function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = "Pilih...",
  searchPlaceholder = "Ketik untuk mencari...",
  required = false,
  emptyText = "Data tidak ditemukan",
  maxVisibleOptions = 150,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedOption = useMemo(
    () =>
      options.find(
        (o) => value !== undefined && value !== null && value !== "" && String(o.value) === String(value)
      ),
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const selectable = options.filter((o) => !o.hidden);
    if (!q) return selectable;
    return selectable.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, query]);

  const visibleOptions = useMemo(
    () => filtered.slice(0, maxVisibleOptions),
    [filtered, maxVisibleOptions]
  );

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  useEffect(() => {
    if (open) {
      setQuery("");
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        panelRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    }
  }, [open]);

  const handleSelect = (optValue: string | number) => {
    onChange(optValue);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative">
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={selectedOption ? String(selectedOption.value) : ""}
          onChange={() => {}}
          className="opacity-0 pointer-events-none absolute inset-0 h-full w-full"
        />
      )}

      <div
        role="combobox"
        aria-expanded={open}
        tabIndex={0}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((prev) => !prev);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        className={`w-full px-4 py-2.5 rounded-2xl border text-sm bg-white flex items-center justify-between gap-2 cursor-pointer transition select-none ${
          open
            ? "border-blue-500 ring-2 ring-blue-500/30"
            : "border-slate-200 hover:border-slate-300"
        }`}
      >
        <span
          className={`truncate ${
            selectedOption ? "text-slate-800" : "text-slate-400"
          }`}
        >
          {selectedOption ? selectedOption.label : placeholder}
        </span>

        <div className="flex items-center gap-1 shrink-0">
          {!required && selectedOption && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChange("");
              }}
              className="p-0.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
              title="Hapus pilihan"
            >
              <X size={14} />
            </button>
          )}
          <ChevronDown
            size={16}
            className={`text-slate-400 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </div>
      </div>

      {open && (
        <div
          ref={panelRef}
          className="absolute left-0 right-0 z-30 mt-1.5 rounded-2xl border border-slate-200 bg-white shadow-lg overflow-hidden"
        >
          <div className="p-2 border-b border-slate-100 bg-slate-50/70">
            <div className="relative">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setOpen(false);
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    if (visibleOptions.length > 0) {
                      handleSelect(visibleOptions[0].value);
                    }
                  }
                }}
                placeholder={searchPlaceholder}
                className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    inputRef.current?.focus();
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto py-1">
            {!required && (
              <button
                type="button"
                onClick={() => handleSelect("")}
                className={`w-full text-left px-3.5 py-2 text-sm transition flex items-center justify-between ${
                  !selectedOption
                    ? "bg-blue-50 text-blue-700 font-medium"
                    : "text-slate-400 hover:bg-slate-50"
                }`}
              >
                <span className="truncate">{placeholder}</span>
                {!selectedOption && <Check size={14} className="shrink-0" />}
              </button>
            )}

            {visibleOptions.length === 0 ? (
              <div className="px-4 py-6 text-center text-sm text-slate-400">
                {emptyText}
              </div>
            ) : (
              visibleOptions.map((opt) => {
                const isSelected =
                  selectedOption && String(selectedOption.value) === String(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleSelect(opt.value)}
                    className={`w-full text-left px-3.5 py-2 text-sm transition flex items-center justify-between gap-2 ${
                      isSelected
                        ? "bg-blue-50 text-blue-700 font-medium"
                        : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {isSelected && <Check size={14} className="shrink-0 text-blue-600" />}
                  </button>
                );
              })
            )}

            {filtered.length > maxVisibleOptions && (
              <div className="px-3.5 py-2 text-xs text-slate-400 border-t border-slate-100 bg-slate-50/50 text-center">
                Menampilkan {maxVisibleOptions} dari {filtered.length} data — ketik untuk mempersempit pencarian
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
