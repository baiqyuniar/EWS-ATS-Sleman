import { useEffect, useRef, useState } from "react";
import { Paperclip, X, Loader2, Eye, FileText, CheckCircle2 } from "lucide-react";
import { uploadFiles } from "../../services/uploads.service";
import {
  AttachmentViewerModal,
  getDisplayFileName,
  isPdfFile,
  useAuthBlobUrl,
  type PreviewTarget,
} from "./AttachmentViewerModal";

interface Props {
  label: string;
  urls: string[];
  onChange: (urls: string[]) => void;
  accept?: string;
  required?: boolean;
  /** Ukuran maksimal per file dalam MB. Default 10MB, mengikuti batas backend (uploads.controller.ts). */
  maxSizeMB?: number;
}

// SECURITY/UX: batasan jenis & ukuran file diverifikasi backend (uploads.controller.ts,
// whitelist JPG/PNG/WEBP/PDF, maks 10MB) — validasi di sini murni supaya pengguna dapat
// pesan kesalahan langsung tanpa menunggu round-trip ke server untuk kesalahan yang jelas.
const DEFAULT_ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const DEFAULT_ALLOWED_EXT = [".jpg", ".jpeg", ".png", ".webp", ".pdf"];

function StagedUrlChip({
  url,
  onPreview,
  onRemove,
}: {
  url: string;
  onPreview: () => void;
  onRemove: () => void;
}) {
  const displayName = getDisplayFileName(null, url);
  const pdf = isPdfFile(url);
  const { blobUrl, loading } = useAuthBlobUrl(pdf ? null : url, null);

  return (
    <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-1.5 pr-2.5 max-w-[260px]">
      <button
        type="button"
        onClick={onPreview}
        className="w-9 h-9 rounded-lg overflow-hidden border border-slate-200 bg-white flex items-center justify-center shrink-0 hover:opacity-80"
        title="Pratinjau file"
      >
        {pdf ? (
          <FileText size={16} className="text-rose-600" />
        ) : loading ? (
          <Loader2 size={14} className="animate-spin text-slate-400" />
        ) : blobUrl ? (
          <img src={blobUrl} alt={displayName} className="w-full h-full object-cover" />
        ) : (
          <Eye size={14} className="text-slate-400" />
        )}
      </button>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-slate-700 truncate">{displayName}</p>
        <button
          type="button"
          onClick={onPreview}
          className="text-[11px] text-blue-600 hover:underline flex items-center gap-1"
        >
          <Eye size={11} /> Preview
        </button>
      </div>
      <button
        type="button"
        onClick={onRemove}
        className="text-slate-400 hover:text-red-600 p-1 rounded-lg hover:bg-red-50"
        title="Hapus file"
      >
        <X size={14} />
      </button>
    </div>
  );
}

function PendingFilesPreviewModal({
  files,
  uploading,
  onRemoveFile,
  onCancel,
  onConfirmUpload,
}: {
  files: File[];
  uploading: boolean;
  onRemoveFile: (index: number) => void;
  onCancel: () => void;
  onConfirmUpload: () => void;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [objectUrl, setObjectUrl] = useState("");

  const safeIndex = Math.min(activeIndex, Math.max(0, files.length - 1));
  const currentFile = files[safeIndex];

  useEffect(() => {
    if (!currentFile) {
      setObjectUrl("");
      return;
    }
    const url = URL.createObjectURL(currentFile);
    setObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [currentFile]);

  if (files.length === 0 || !currentFile) return null;

  const pdf = isPdfFile(currentFile.name, currentFile.type);

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/70 p-4"
      onClick={() => !uploading && onCancel()}
    >
      <div
        className="relative w-full max-w-4xl bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <div>
            <h3 className="text-sm font-bold text-slate-800">
              Pratinjau Bukti Dukung Sebelum Digunakan
            </h3>
            <p className="text-xs text-slate-500">
              Periksa file terlebih dahulu. Jika sudah sesuai, klik &ldquo;Sesuai, Gunakan File Ini&rdquo;.
            </p>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onCancel}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        {files.length > 1 && (
          <div className="flex items-center gap-2 px-5 py-2.5 border-b border-slate-200 bg-white overflow-x-auto">
            {files.map((f, idx) => (
              <div
                key={`${f.name}-${idx}`}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border cursor-pointer shrink-0 ${
                  idx === safeIndex
                    ? "bg-blue-50 border-blue-300 text-blue-700"
                    : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                }`}
                onClick={() => setActiveIndex(idx)}
              >
                <span className="max-w-[160px] truncate">{f.name}</span>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveFile(idx);
                  }}
                  className="text-slate-400 hover:text-red-600"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="p-4 bg-slate-100 flex-1 overflow-auto flex items-center justify-center min-h-[300px]">
          {objectUrl ? (
            pdf ? (
              <iframe
                src={objectUrl}
                title={currentFile.name}
                className="w-full h-[65vh] rounded-xl border border-slate-200 bg-white"
              />
            ) : (
              <img
                src={objectUrl}
                alt={currentFile.name}
                className="max-w-full max-h-[65vh] object-contain rounded-xl shadow-sm bg-white"
              />
            )
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-200 bg-white">
          <span className="text-xs text-slate-500 truncate">
            {currentFile.name} ({(currentFile.size / 1024 / 1024).toFixed(2)} MB)
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={uploading}
              onClick={onCancel}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={onConfirmUpload}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {uploading ? (
                <>
                  <Loader2 size={14} className="animate-spin" /> Mengunggah...
                </>
              ) : (
                <>
                  <CheckCircle2 size={14} /> Sesuai, Gunakan File Ini
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function FileUploadField({
  label,
  urls,
  onChange,
  accept,
  required,
  maxSizeMB = 10,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);

  const validateFiles = (files: File[]): string => {
    for (const file of files) {
      const ext = file.name.includes(".") ? `.${file.name.split(".").pop()!.toLowerCase()}` : "";
      const typeOk = DEFAULT_ALLOWED_TYPES.includes(file.type) && DEFAULT_ALLOWED_EXT.includes(ext);
      if (!typeOk) {
        return `Jenis file "${file.name}" tidak diizinkan. Hanya JPG, PNG, WEBP, atau PDF.`;
      }
      if (file.size > maxSizeMB * 1024 * 1024) {
        return `Ukuran file "${file.name}" melebihi ${maxSizeMB}MB.`;
      }
    }
    return "";
  };

  const handleFiles = (files: FileList) => {
    setError("");
    const fileArr = Array.from(files);
    if (fileArr.length === 0) return;

    const validationError = validateFiles(fileArr);
    if (validationError) {
      setError(validationError);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }

    // Stage files for preview before uploading & attaching to the form.
    setPendingFiles(fileArr);
    if (inputRef.current) inputRef.current.value = "";
  };

  const handleConfirmUpload = async () => {
    if (pendingFiles.length === 0) return;
    setUploading(true);
    setError("");
    try {
      const uploaded = await uploadFiles(pendingFiles);
      onChange([...urls, ...uploaded.map((u) => u.url)]);
      setPendingFiles([]);
    } catch {
      setError("Gagal mengunggah file");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div>
      <label className="text-sm font-medium text-slate-700 mb-1.5 block">
        {label}
        {required && <span className="text-red-500"> *</span>}
      </label>
      {urls.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-2.5">
          {urls.map((u, i) => (
            <StagedUrlChip
              key={`${u}-${i}`}
              url={u}
              onPreview={() => setPreviewTarget({ url: u })}
              onRemove={() => onChange(urls.filter((_, idx) => idx !== i))}
            />
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
        className="flex items-center gap-2 text-sm font-medium text-blue-600 border border-blue-200 rounded-xl px-4 py-2 hover:bg-blue-50 disabled:opacity-50"
      >
        {uploading ? <Loader2 size={16} className="animate-spin" /> : <Paperclip size={16} />}
        {uploading ? "Mengunggah..." : "Pilih & Pratinjau File"}
      </button>
      {error && <p className="text-xs text-red-500 mt-1">{error}</p>}
      <p className="text-xs text-slate-400 mt-1">
        Format: JPG, PNG, WEBP, atau PDF. Maksimal {maxSizeMB}MB per file.
      </p>
      <input
        ref={inputRef}
        type="file"
        accept={accept ?? DEFAULT_ALLOWED_EXT.join(",")}
        multiple
        className="hidden"
        onChange={(e) => e.target.files && handleFiles(e.target.files)}
      />

      <PendingFilesPreviewModal
        files={pendingFiles}
        uploading={uploading}
        onRemoveFile={(idx) =>
          setPendingFiles((prev) => prev.filter((_, i) => i !== idx))
        }
        onCancel={() => setPendingFiles([])}
        onConfirmUpload={handleConfirmUpload}
      />

      <AttachmentViewerModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
}
