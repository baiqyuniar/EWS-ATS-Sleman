import { useEffect, useState } from "react";
import axios from "axios";
import { Download, Eye, FileText, Loader2, X, ExternalLink } from "lucide-react";
import { fileUrl } from "../../lib/api";

export interface PreviewTarget {
  url?: string;
  file?: File;
  fileName?: string | null;
  mimeType?: string | null;
}

export function isPdfFile(nameOrUrl?: string | null, mimeType?: string | null): boolean {
  if (mimeType && mimeType.toLowerCase().includes("pdf")) return true;
  if (!nameOrUrl) return false;
  return nameOrUrl.split("?")[0].toLowerCase().endsWith(".pdf");
}

export function getDisplayFileName(
  fileName?: string | null,
  url?: string | null,
  fallback = "Bukti Dukung",
): string {
  if (fileName) return fileName;
  if (url) {
    const clean = url.split("?")[0].split("/").pop();
    if (clean) return clean;
  }
  return fallback;
}

/**
 * Fetches an authenticated attachment URL as a Blob URL (or wraps a local File)
 * so images and PDFs protected by httpOnly JWT cookies render reliably in
 * <img>, <iframe>, and print views.
 */
export function useAuthBlobUrl(url?: string | null, file?: File | null) {
  const [blobUrl, setBlobUrl] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    let objectUrl = "";

    if (file) {
      objectUrl = URL.createObjectURL(file);
      setBlobUrl(objectUrl);
      setLoading(false);
      setError(false);
      return () => {
        URL.revokeObjectURL(objectUrl);
      };
    }

    if (!url) {
      setBlobUrl("");
      setLoading(false);
      setError(false);
      return;
    }

    setLoading(true);
    setError(false);
    axios
      .get(fileUrl(url), { responseType: "blob", withCredentials: true })
      .then((res) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(res.data);
        setBlobUrl(objectUrl);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError(true);
        setLoading(false);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, file]);

  return { blobUrl, loading, error };
}

export function AttachmentViewerModal({
  target,
  onClose,
}: {
  target: PreviewTarget | null;
  onClose: () => void;
}) {
  const { blobUrl, loading, error } = useAuthBlobUrl(target?.url, target?.file);

  if (!target) return null;

  const displayName = target.file
    ? target.file.name
    : getDisplayFileName(target.fileName, target.url);
  const pdf = isPdfFile(displayName, target.mimeType || target.file?.type);

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-4xl bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2.5 min-w-0">
            {pdf ? (
              <FileText size={18} className="text-rose-600 shrink-0" />
            ) : (
              <Eye size={18} className="text-blue-600 shrink-0" />
            )}
            <span className="text-sm font-semibold text-slate-800 truncate">
              Pratinjau Bukti Dukung: {displayName}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {blobUrl && (
              <>
                <a
                  href={blobUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-white border border-slate-200 px-3 py-1.5 rounded-xl"
                >
                  <ExternalLink size={14} /> Buka
                </a>
                <a
                  href={blobUrl}
                  download={displayName}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 bg-blue-50 border border-blue-200 px-3 py-1.5 rounded-xl"
                >
                  <Download size={14} /> Unduh
                </a>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="p-4 bg-slate-100 flex-1 overflow-auto flex items-center justify-center min-h-[300px]">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-slate-500 py-12">
              <Loader2 size={18} className="animate-spin" /> Memuat pratinjau...
            </div>
          ) : error || !blobUrl ? (
            <div className="text-center py-12 space-y-2">
              <p className="text-sm text-red-600 font-medium">
                Gagal memuat pratinjau berkas.
              </p>
              {target.url && (
                <a
                  href={fileUrl(target.url)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block text-xs text-blue-600 underline"
                >
                  Coba buka langsung di tab baru
                </a>
              )}
            </div>
          ) : pdf ? (
            <iframe
              src={blobUrl}
              title={displayName}
              className="w-full h-[74vh] rounded-xl border border-slate-200 bg-white"
            />
          ) : (
            <img
              src={blobUrl}
              alt={displayName}
              className="max-w-full max-h-[74vh] object-contain rounded-xl shadow-sm bg-white"
            />
          )}
        </div>
      </div>
    </div>
  );
}

export interface AttachmentItem {
  id?: number;
  fileUrl: string;
  fileName?: string | null;
  mimeType?: string | null;
}

function AttachmentThumbCard({
  item,
  onPreview,
}: {
  item: AttachmentItem;
  onPreview: (target: PreviewTarget) => void;
}) {
  const displayName = getDisplayFileName(item.fileName, item.fileUrl);
  const pdf = isPdfFile(item.fileUrl, item.mimeType);
  const { blobUrl, loading } = useAuthBlobUrl(pdf ? null : item.fileUrl, null);

  return (
    <button
      type="button"
      onClick={() =>
        onPreview({
          url: item.fileUrl,
          fileName: item.fileName,
          mimeType: item.mimeType,
        })
      }
      className="group relative flex items-center gap-2.5 p-2 rounded-xl border border-slate-200 bg-white hover:border-blue-300 hover:bg-blue-50/40 transition text-left max-w-[230px]"
      title={`Lihat pratinjau ${displayName}`}
    >
      {pdf ? (
        <div className="w-11 h-11 rounded-lg bg-rose-50 border border-rose-200 text-rose-600 flex flex-col items-center justify-center shrink-0">
          <FileText size={18} />
          <span className="text-[9px] font-bold leading-none mt-0.5">PDF</span>
        </div>
      ) : (
        <div className="w-11 h-11 rounded-lg bg-slate-100 border border-slate-200 overflow-hidden flex items-center justify-center shrink-0">
          {loading ? (
            <Loader2 size={14} className="animate-spin text-slate-400" />
          ) : blobUrl ? (
            <img
              src={blobUrl}
              alt={displayName}
              className="w-full h-full object-cover"
            />
          ) : (
            <Eye size={14} className="text-slate-400" />
          )}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-slate-700 truncate group-hover:text-blue-700">
          {displayName}
        </p>
        <p className="text-[11px] text-blue-600 font-medium flex items-center gap-1 mt-0.5">
          <Eye size={11} /> Pratinjau
        </p>
      </div>
    </button>
  );
}

export function AttachmentThumbGrid({
  items,
  label,
}: {
  items?: AttachmentItem[] | null;
  label?: string;
}) {
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);

  if (!items || items.length === 0) return null;

  return (
    <div className="mt-2.5">
      {label && (
        <p className="text-xs font-semibold text-slate-500 mb-1.5">{label}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {items.map((item, idx) => (
          <AttachmentThumbCard
            key={item.id ?? `${item.fileUrl}-${idx}`}
            item={item}
            onPreview={setPreviewTarget}
          />
        ))}
      </div>
      <AttachmentViewerModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
}
