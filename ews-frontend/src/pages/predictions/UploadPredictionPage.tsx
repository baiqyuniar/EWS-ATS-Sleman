import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Upload, Download, CheckCircle2, XCircle, Info } from "lucide-react";
import * as XLSX from "xlsx";

import DashboardLayout from "../../layouts/DashboardLayout";
import { bulkUploadPredictions } from "../../services/prediction.service";
import type { BulkPredictionResponse, BulkPredictionRow, RiskCategory } from "../../types/api";
import { ErrorAlert } from "../../components/ui/Alert";
import { apiErrorMessage } from "../../lib/api";
import { RiskBadge } from "../../components/ui/Badge";
import { useToast } from "../../context/ToastContext";

const TEMPLATE_COLUMNS = [
  "nisn",
  "numerasi",
  "kodePendidikanAyah",
  "kodePendidikanIbu",
  "kodePenghasilanAyah",
  "kodePenghasilanIbu",
  "Iklim Keamanan Satuan Pendidikan",
  "Kualitas Pembelajaran",
  "Iklim Kebinekaan",
  "Iklim Inklusivitas",
] as const;

const HEADER_TO_FIELD: Record<string, keyof BulkPredictionRow> = {
  nisn: "nisn",
  numerasi: "num",
  kodependidikanayah: "kodePendidikanAyah",
  kodependidikanibu: "kodePendidikanIbu",
  kodepenghasilanayah: "kodePenghasilanAyah",
  kodepenghasilanibu: "kodePenghasilanIbu",
  "iklim keamanan satuan pendidikan": "sulingjarD18",
  "kualitas pembelajaran": "sulingjarD1",
  "iklim kebinekaan": "sulingjarD2",
  "iklim inklusivitas": "sulingjarD6",
  // Kompatibilitas mundur jika ada file template lama
  num: "num",
  sulingjard18: "sulingjarD18",
  sulingjard1: "sulingjarD1",
  sulingjard2: "sulingjarD2",
  sulingjard6: "sulingjarD6",
};

const TEMPLATE_HEADER = TEMPLATE_COLUMNS.join(", ");

const KODE_PENDIDIKAN_REF: [number, string][] = [
  [0, "PAUD / Tidak sekolah"],
  [1, "Putus SD"],
  [2, "SD / sederajat"],
  [3, "SMP / sederajat"],
  [4, "SMA / sederajat / Lainnya"],
  [5, "D1 / D2 / D3"],
  [6, "D4 / S1"],
  [7, "S2 / Sp-1"],
  [8, "S3"],
];

const KODE_PENGHASILAN_REF: [number, string][] = [
  [0, "Tidak berpenghasilan"],
  [1, "< Rp500.000"],
  [2, "Rp500.000 – Rp999.999"],
  [3, "Rp1.000.000 – Rp1.999.999"],
  [4, "Rp2.000.000 – Rp4.999.999"],
  [5, "Rp5.000.000 – Rp20.000.000"],
  [6, "> Rp20.000.000"],
];

const KODE_SULINGJAR_REF: [number, string][] = [
  [1, "Kurang"],
  [2, "Sedang"],
  [3, "Baik"],
];

const KOLOM_TEMPLATE_REF: [string, string, string][] = [
  ["nisn", "Wajib (teks)", "Nomor Induk Siswa Nasional (format teks agar angka 0 di depan tidak hilang)"],
  ["numerasi", "Opsional (0–100)", "Nilai numerasi yang didapat dari nilai matematika / nilai tryout numerasi (kosongkan untuk memakai data siswa tersimpan)"],
  ["kodePendidikanAyah", "Opsional (0–8)", "Kode Pendidikan Ayah — lihat tabel Kode Pendidikan di bawah"],
  ["kodePendidikanIbu", "Opsional (0–8)", "Kode Pendidikan Ibu — lihat tabel Kode Pendidikan di bawah"],
  ["kodePenghasilanAyah", "Opsional (0–6)", "Kode Penghasilan Ayah — lihat tabel Kode Penghasilan di bawah"],
  ["kodePenghasilanIbu", "Opsional (0–6)", "Kode Penghasilan Ibu — lihat tabel Kode Penghasilan di bawah"],
  ["Iklim Keamanan Satuan Pendidikan", "Opsional (0–3)", "Mutu Sekolah (Sulingjar) — lihat tabel Skala Sulingjar di bawah"],
  ["Kualitas Pembelajaran", "Opsional (0–3)", "Mutu Sekolah (Sulingjar) — lihat tabel Skala Sulingjar di bawah"],
  ["Iklim Kebinekaan", "Opsional (0–3)", "Mutu Sekolah (Sulingjar) — lihat tabel Skala Sulingjar di bawah"],
  ["Iklim Inklusivitas", "Opsional (0–3)", "Mutu Sekolah (Sulingjar) — lihat tabel Skala Sulingjar di bawah"],
];

function parseExcelRows(data: ArrayBuffer): BulkPredictionRow[] {
  const workbook = XLSX.read(data, { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) return [];
  const raw: unknown[][] = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null });
  if (raw.length < 2) return [];

  const headers: string[] = raw[0].map((h: unknown) => String(h ?? "").trim().toLowerCase());
  return raw
    .slice(1)
    .filter((line: unknown[]) => line.some((cell) => cell !== null && String(cell).trim() !== ""))
    .map((line: unknown[]) => {
      const values = line;
      const row: Record<string, string | number> = {};
      headers.forEach((h: string, i: number) => {
        const field = HEADER_TO_FIELD[h];
        if (!field) return;
        const cell = values[i];
        if (cell === null || cell === undefined || String(cell).trim() === "") return;
        // nisn tetap string (bisa berawalan angka 0) — kolom lain numerik.
        row[field] = field === "nisn" ? String(cell).trim() : Number(cell);
      });
      return row as unknown as BulkPredictionRow;
    });
}

export default function UploadPredictionPage() {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<BulkPredictionRow[]>([]);
  const [datasetBatch, setDatasetBatch] = useState(`BATCH-${new Date().toISOString().slice(0, 10)}`);
  const [parseError, setParseError] = useState("");
  const [showKodeLegend, setShowKodeLegend] = useState(false);
  const [showSulingjarLegend, setShowSulingjarLegend] = useState(false);

  const mutation = useMutation<BulkPredictionResponse, unknown, void>({
    mutationFn: () => bulkUploadPredictions(datasetBatch, rows),
    onSuccess: (data) => {
      toast.success(
        `Prediksi selesai! ${data.success} berhasil, ${data.failed} gagal.`,
        "Prediksi Batch Selesai"
      );
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Gagal memproses prediksi"), "Gagal");
    },
  });

  const handleFile = async (file: File) => {
    setFileName(file.name);
    setParseError("");
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseExcelRows(buffer);
      if (parsed.length === 0) throw new Error("File kosong atau format tidak sesuai");
      setRows(parsed);
    } catch (err: unknown) {
      setParseError(err instanceof Error ? err.message : "Gagal membaca file");
      setRows([]);
    }
  };

  const downloadTemplate = () => {
    // NISN contoh sengaja berupa string (bukan number) supaya SheetJS menyimpannya
    // sebagai sel teks — angka nol di depan NISN tidak hilang saat dibuka di Excel.
    const exampleRow: (string | number)[] = ["0012345678", 75, 4, 4, 2, 2, 3, 3, 2, 3];
    const templateSheet = XLSX.utils.aoa_to_sheet([[...TEMPLATE_COLUMNS], exampleRow]);
    templateSheet["!cols"] = TEMPLATE_COLUMNS.map((c) => ({ wch: Math.max(c.length + 2, 14) }));

    // Sheet kedua: Referensi Kode Pendidikan, Penghasilan, dan Skala Sulingjar
    // (ditempatkan di sheet terpisah agar sheet pertama tetap bersih saat di-upload ulang).
    const refRows: (string | number)[][] = [
      ["REFERENSI PENGISIAN TEMPLATE PREDIKSI BATCH"],
      ["Catatan: Isi data siswa hanya pada sheet 'Template'. Kolom selain 'nisn' bersifat opsional (jika dikosongkan, sistem otomatis memakai data siswa/sekolah tersimpan)."],
      [],
      ["1. KETERANGAN KOLOM TEMPLATE"],
      ["Nama Kolom", "Sifat / Rentang", "Keterangan"],
      ...KOLOM_TEMPLATE_REF,
      [],
      ["2. KODE PENDIDIKAN ORANG TUA (0–8)"],
      ["Kode", "Keterangan"],
      ...KODE_PENDIDIKAN_REF,
      [
        "Sumber",
        "Menu Master Data -> Pendidikan Orang Tua. Jika daftar di sana pernah diubah, angka mengikuti data terbaru.",
      ],
      [],
      ["3. KODE PENGHASILAN ORANG TUA (0–6)"],
      ["Kode", "Keterangan"],
      ...KODE_PENGHASILAN_REF,
      [
        "Sumber",
        "Menu Master Data -> Penghasilan Orang Tua. Jika daftar di sana pernah diubah, angka mengikuti data terbaru.",
      ],
      [],
      ["4. SKALA MUTU SEKOLAH / SULINGJAR (0–3)"],
      ["Kode", "Kategori"],
      ...KODE_SULINGJAR_REF,
      [
        "Keterangan",
        "Mengikuti kategori Rapor Pendidikan Kemendikbud (Asesmen Nasional), semakin tinggi angka semakin baik.",
      ],
      [
        "Catatan",
        "Skor resmi Rapor Pendidikan berbentuk desimal 1,00–3,00; di sistem ini disederhanakan menjadi bilangan bulat 0–3 untuk kebutuhan model ML. Jika data sekolah untuk indikator ini belum ada atau tidak ingin di-override, biarkan kolom kosong (bukan otomatis terisi 0).",
      ],
    ];
    const refSheet = XLSX.utils.aoa_to_sheet(refRows);
    refSheet["!cols"] = [{ wch: 36 }, { wch: 22 }, { wch: 76 }];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, templateSheet, "Template");
    XLSX.utils.book_append_sheet(workbook, refSheet, "Referensi Kode");
    XLSX.writeFile(workbook, "template-prediksi-batch.xlsx");
  };

return (
  <DashboardLayout>
    <div className="space-y-6">
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6">

        <div className="mb-5 space-y-2">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <button
              onClick={downloadTemplate}
              className="inline-flex w-fit items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-medium text-blue-600 transition-all hover:bg-blue-100 hover:border-blue-300"
            >
              <Download size={16} />
              Unduh Template Excel
            </button>

            <div className="text-xs text-slate-500">
              <span className="font-medium text-slate-600">
                Format Kolom:
              </span>{" "}
              {TEMPLATE_HEADER}
            </div>
          </div>
          <p className="px-0 pb-1 text-xs text-slate-400">
            Template Excel sudah menyertakan sheet <code className="font-mono">Referensi Kode</code>{" "}
            untuk <code className="font-mono">kodePendidikanAyah/Ibu</code> (0–8),{" "}
            <code className="font-mono">kodePenghasilanAyah/Ibu</code> (0–6), dan 4 parameter Sulingjar{" "}
            (Iklim Keamanan Satuan Pendidikan, Kualitas Pembelajaran, Iklim Kebinekaan, Iklim Inklusivitas; skala 0–3).
          </p>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
            <div className="rounded-2xl border border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={() => setShowKodeLegend((v) => !v)}
                className="w-full flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-600"
              >
                <Info size={14} className="text-blue-500" />
                {showKodeLegend ? "Sembunyikan" : "Lihat"} keterangan kode pendidikan &amp; penghasilan
              </button>
              {showKodeLegend && (
                <div className="px-4 pb-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-slate-600">
                  <div>
                    <p className="font-semibold text-slate-700 mb-1.5">Kode Pendidikan (0-8)</p>
                    <ul className="space-y-0.5">
                      {KODE_PENDIDIKAN_REF.map(([kode, label]) => (
                        <li key={kode}>
                          {kode} = {label}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="font-semibold text-slate-700 mb-1.5">Kode Penghasilan (0-6)</p>
                    <ul className="space-y-0.5">
                      {KODE_PENGHASILAN_REF.map(([kode, label]) => (
                        <li key={kode}>
                          {kode} = {label}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <p className="sm:col-span-2 text-slate-400">
                    Sumber: menu Master Data &rarr; Pendidikan Orang Tua / Penghasilan Orang Tua.
                    Kalau daftar di sana pernah diubah, angka di atas mengikuti data terbaru —
                    cek menu Master Data untuk kepastian.
                  </p>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={() => setShowSulingjarLegend((v) => !v)}
                className="w-full flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-600"
              >
                <Info size={14} className="text-blue-500" />
                {showSulingjarLegend ? "Sembunyikan" : "Lihat"} keterangan parameter &amp; skala sulingjar (0–3)
              </button>
              {showSulingjarLegend && (
                <div className="px-4 pb-4 text-xs text-slate-600 space-y-2">
                  <div>
                    <p className="font-semibold text-slate-700 mb-1">Kolom Sulingjar di Template:</p>
                    <ul className="space-y-0.5 pl-1">
                      <li>Iklim Keamanan Satuan Pendidikan (0–3)</li>
                      <li>Kualitas Pembelajaran (0–3)</li>
                      <li>Iklim Kebinekaan (0–3)</li>
                      <li>Iklim Inklusivitas (0–3)</li>
                    </ul>
                  </div>
                  <div>
                    <p className="mb-1">
                      Mengikuti kategori Rapor Pendidikan Kemendikbud (Asesmen Nasional),
                      semakin tinggi angka semakin baik:
                    </p>
                    <ul className="space-y-0.5 pl-1">
                      {KODE_SULINGJAR_REF.map(([kode, label]) => (
                        <li key={kode}>
                          <span className="font-semibold">{kode}</span> = {label}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <p className="text-slate-400">
                    Skor resmi Rapor Pendidikan berbentuk desimal 1,00–3,00; di sistem ini
                    disederhanakan menjadi bilangan bulat 0–3 untuk kebutuhan model ML.
                    Kalau data sekolah untuk indikator ini belum ada, biarkan kolom kosong
                    (bukan otomatis terisi 0).
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

          <div>
            <label className="text-sm font-medium text-slate-700 mb-1.5 block">
              Nama Batch Dataset
            </label>
            <input
              value={datasetBatch}
              onChange={(e) => setDatasetBatch(e.target.value)}
              className="w-full max-w-sm px-4 py-2.5 rounded-2xl border border-slate-200 text-sm mb-5"
            />
          </div>

          <div
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
            }}
            className="border-2 border-dashed border-slate-200 rounded-2xl p-10 text-center cursor-pointer hover:border-blue-400 hover:bg-blue-50/30 transition"
          >
            <Upload size={28} className="mx-auto text-slate-400 mb-3" />
            <p className="text-sm font-medium text-slate-600">
              {fileName || "Klik atau seret file Excel ke sini"}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              {rows.length > 0 ? `${rows.length} baris terbaca` : "Format: .xlsx, .xls"}
            </p>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
            />
          </div>

          <ErrorAlert message={parseError} />
          <ErrorAlert message={mutation.isError ? apiErrorMessage(mutation.error) : null} />

          <button
            onClick={() => mutation.mutate()}
            disabled={rows.length === 0 || mutation.isPending}
            className="mt-5 w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 rounded-2xl transition disabled:opacity-50"
          >
            {mutation.isPending ? "Memproses..." : `Jalankan Prediksi untuk ${rows.length} Siswa`}
          </button>
        </div>

        {mutation.data && (
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6">
            <div className="grid grid-cols-3 gap-4 mb-5">
              <div className="bg-slate-50 rounded-2xl p-4 text-center">
                <p className="text-2xl font-bold text-slate-800">{mutation.data.processed}</p>
                <p className="text-xs text-slate-500">Diproses</p>
              </div>
              <div className="bg-green-50 rounded-2xl p-4 text-center">
                <p className="text-2xl font-bold text-green-600">{mutation.data.success}</p>
                <p className="text-xs text-slate-500">Berhasil</p>
              </div>
              <div className="bg-red-50 rounded-2xl p-4 text-center">
                <p className="text-2xl font-bold text-red-600">{mutation.data.failed}</p>
                <p className="text-xs text-slate-500">Gagal</p>
              </div>
            </div>

            <div className="divide-y divide-slate-50 max-h-96 overflow-y-auto">
              {mutation.data.results.map((r, i) => (
                <div key={i} className="flex items-center justify-between py-2.5 text-sm">
                  <div className="flex items-center gap-2">
                    {r.success ? (
                      <CheckCircle2 size={16} className="text-green-500" />
                    ) : (
                      <XCircle size={16} className="text-red-500" />
                    )}
                    <span className="text-slate-600">NISN {r.nisn}</span>
                  </div>
                  {r.success && r.riskCategory ? (
                    <RiskBadge value={r.riskCategory as RiskCategory} />
                  ) : (
                    <span className="text-xs text-red-500">{r.error}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}