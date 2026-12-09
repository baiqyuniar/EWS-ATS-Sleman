/**
 * Menghasilkan file SQL bulk `COPY` dari NDJSON siswa aktif SECARA OFFLINE
 * (tanpa konek ke PostgreSQL / Prisma sama sekali — bebas connection timeout).
 *
 * Hanya membaca `ENCRYPTION_KEY` dari `.env` untuk mengenkripsi `nik`, `nikAyah`,
 * `nikIbu` (AES-256-GCM) dan menghitung `nikHash` (HMAC-SHA256).
 *
 * Opsi:
 *   --replace-aktif    Hapus seluruh siswa berstatus AKTIF yang ada saat ini
 *                      (beserta Prediksi ML & Case yang terikat ke siswa AKTIF tsb)
 *                      di dalam 1 transaksi atomik sebelum memasukkan data baru.
 *                      Siswa PUTUS_SEKOLAH (ATS/DO) tidak disentuh.
 *   --report-dir <dir> Direktori output CSV daftar baris yang dilewati di level file.
 *   --skip-null-nisn   Lewati baris tanpa NISN (hanya untuk DB lama yg belum migrasi).
 *
 * Cara pakai di server (ganti semua siswa aktif lama dengan data baru):
 *   cd ~/apps/EWS-ATS/ews-backend
 *   npm run generate:siswa-aktif-sql -- ~/data/students-aktif-excel.ndjson ~/data/import-siswa-aktif.sql --replace-aktif --report-dir ~/data
 *   PGPASSWORD='PASSWORD' psql -h 127.0.0.1 -U ews -d ews_ats -f ~/data/import-siswa-aktif.sql
 */
import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";
import { encryptSensitive, blindIndex } from "../../src/common/crypto.util";

const args = process.argv.slice(2);
const reportIdx = args.indexOf("--report-dir");
const reportDir = reportIdx !== -1 ? args[reportIdx + 1] : undefined;
const skipNullNisn = args.includes("--skip-null-nisn");
const replaceAktif = args.includes("--replace-aktif");
const positional = args.filter(
  (a, idx) => !a.startsWith("--") && (reportIdx === -1 || idx !== reportIdx + 1),
);
const [inputFile, outputSql] = positional;

function copyCell(v: unknown): string {
  if (v === null || v === undefined) return "\\N";
  if (typeof v === "boolean") return v ? "t" : "f";
  return String(v)
    .replace(/\\/g, "\\\\")
    .replace(/\t/g, "\\t")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n");
}

function csvCell(v: unknown): string {
  const t = String(v ?? "");
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

async function writeChunk(ws: fs.WriteStream, text: string): Promise<void> {
  if (!ws.write(text)) {
    await new Promise<void>((resolve) => ws.once("drain", resolve));
  }
}

const REPLACE_AKTIF_SQL = `
-- =====================================================================
-- HAPUS BERSIH SELURUH SISWA AKTIF LAMA (+ PREDIKSI & CASE TERKAIT)
-- Siswa berstatus selain AKTIF (mis. PUTUS_SEKOLAH / ATS / DO) TIDAK disentuh.
-- =====================================================================
CREATE TEMP TABLE _old_aktif_students ON COMMIT DROP AS
SELECT "id" FROM "students" WHERE "status" = 'AKTIF';

CREATE TEMP TABLE _old_aktif_cases ON COMMIT DROP AS
SELECT "id" FROM "cases" WHERE "studentId" IN (SELECT "id" FROM _old_aktif_students);

CREATE TEMP TABLE _old_aktif_referrals ON COMMIT DROP AS
SELECT "id" FROM "referrals"
WHERE "caseId" IN (SELECT "id" FROM _old_aktif_cases)
   OR "studentId" IN (SELECT "id" FROM _old_aktif_students);

DELETE FROM "attachments"
WHERE "caseId" IN (SELECT "id" FROM _old_aktif_cases)
   OR "homeVisitId" IN (SELECT "id" FROM "home_visits" WHERE "caseId" IN (SELECT "id" FROM _old_aktif_cases))
   OR "interventionId" IN (SELECT "id" FROM "interventions" WHERE "referralId" IN (SELECT "id" FROM _old_aktif_referrals));

DELETE FROM "reviews" WHERE "referralId" IN (SELECT "id" FROM _old_aktif_referrals);
DELETE FROM "interventions" WHERE "referralId" IN (SELECT "id" FROM _old_aktif_referrals);
DELETE FROM "referrals" WHERE "id" IN (SELECT "id" FROM _old_aktif_referrals);
DELETE FROM "home_visits" WHERE "caseId" IN (SELECT "id" FROM _old_aktif_cases);
DELETE FROM "case_reports" WHERE "caseId" IN (SELECT "id" FROM _old_aktif_cases);
DELETE FROM "monitorings" WHERE "caseId" IN (SELECT "id" FROM _old_aktif_cases);
DELETE FROM "case_timeline" WHERE "caseId" IN (SELECT "id" FROM _old_aktif_cases);
DELETE FROM "cases" WHERE "id" IN (SELECT "id" FROM _old_aktif_cases);
DELETE FROM "predictions" WHERE "studentId" IN (SELECT "id" FROM _old_aktif_students);
DELETE FROM "students" WHERE "id" IN (SELECT "id" FROM _old_aktif_students);
`;

async function main() {
  if (!inputFile || !outputSql) {
    throw new Error(
      "Usage: generate-siswa-aktif-sql.ts <input.ndjson> <output.sql> [--replace-aktif] [--report-dir <dir>] [--skip-null-nisn]",
    );
  }

  console.log(`Membaca: ${inputFile}`);
  console.log(
    replaceAktif
      ? "Mode SQL: REPLACE AKTIF (hapus semua siswa AKTIF lama + prediksi/case terkait, lalu isi data baru)"
      : "Mode SQL: APPEND (tambah siswa baru tanpa menghapus siswa AKTIF lama)",
  );

  const rl = () =>
    readline.createInterface({
      input: fs.createReadStream(inputFile, "utf8"),
      crlfDelay: Infinity,
    });

  // Pass 1: hitung frekuensi NIK di dalam file untuk mendeteksi NIK ganda
  const nikCount = new Map<string, number>();
  for await (const line of rl()) {
    if (!line) continue;
    const r = JSON.parse(line);
    if (r.nik) nikCount.set(r.nik, (nikCount.get(r.nik) ?? 0) + 1);
  }

  fs.mkdirSync(path.dirname(path.resolve(outputSql)), { recursive: true });
  const ws = fs.createWriteStream(outputSql, { encoding: "utf8" });

  await writeChunk(
    ws,
    `\\set ON_ERROR_STOP on
BEGIN;
${replaceAktif ? REPLACE_AKTIF_SQL : ""}
CREATE TEMP TABLE _stg_students (
  "nisn" TEXT,
  "nik" TEXT NOT NULL,
  "nikHash" TEXT NOT NULL,
  "nama" TEXT NOT NULL,
  "jenisKelamin" TEXT,
  "tanggalLahir" TIMESTAMP(3),
  "tempatLahir" TEXT,
  "kelas" TEXT,
  "alamat" TEXT,
  "namaOrtu" TEXT,
  "npsn" TEXT,
  "agamaNama" TEXT,
  "kkNama" TEXT,
  "kkKeterangan" TEXT,
  "alamatJalan" TEXT,
  "rt" TEXT,
  "rw" TEXT,
  "namaDusun" TEXT,
  "desaKelurahan" TEXT,
  "kecamatan" TEXT,
  "kabupaten" TEXT,
  "provinsi" TEXT,
  "jenisTinggalNama" TEXT,
  "alatTransportasiNama" TEXT,
  "nikAyah" TEXT,
  "nikIbu" TEXT,
  "anakKeberapa" INTEGER,
  "penerimaKps" BOOLEAN,
  "noKps" TEXT,
  "layakPip" BOOLEAN,
  "penerimaKip" BOOLEAN,
  "noKip" TEXT,
  "namaKip" TEXT,
  "noKks" TEXT,
  "regAktaLahir" TEXT,
  "namaAyah" TEXT,
  "tahunLahirAyah" INTEGER,
  "pendidikanAyahNama" TEXT,
  "pekerjaanAyahNama" TEXT,
  "kkAyahNama" TEXT,
  "namaIbu" TEXT,
  "tahunLahirIbu" INTEGER,
  "pendidikanIbuNama" TEXT,
  "pekerjaanIbuNama" TEXT,
  "kkIbuNama" TEXT
) ON COMMIT DROP;

COPY _stg_students FROM STDIN;
`,
  );

  const skipped: { alasan: string; r: any }[] = [];
  const seenNik = new Set<string>();
  const seenNisn = new Set<string>();
  let written = 0;
  let buffer = "";

  for await (const line of rl()) {
    if (!line) continue;
    const r = JSON.parse(line);

    if (!r.nik) {
      skipped.push({ alasan: "NIK kosong", r });
      continue;
    }
    if ((nikCount.get(r.nik) ?? 0) > 1) {
      skipped.push({ alasan: "NIK ganda di file", r });
      continue;
    }
    if (!r.nisn && skipNullNisn) {
      skipped.push({ alasan: "NISN kosong (--skip-null-nisn)", r });
      continue;
    }

    const hash = blindIndex(r.nik);
    if (seenNik.has(hash)) {
      skipped.push({ alasan: "NIK ganda di file", r });
      continue;
    }
    if (r.nisn && seenNisn.has(r.nisn)) {
      skipped.push({ alasan: "NISN ganda di file", r });
      continue;
    }
    seenNik.add(hash);
    if (r.nisn) seenNisn.add(r.nisn);

    const row = [
      r.nisn ?? null,
      encryptSensitive(r.nik),
      hash,
      r.nama ?? "-",
      r.jenisKelamin ?? null,
      r.tanggalLahir ? `${r.tanggalLahir} 00:00:00` : null,
      r.tempatLahir ?? null,
      r.kelas ?? null,
      r.alamatJalan ?? null,
      r.namaOrtu ?? null,
      r.npsn ?? null,
      r.agamaNama ?? null,
      r.kebutuhanKhususNama ?? null,
      r.kebutuhanKhususKeterangan ?? null,
      r.alamatJalan ?? null,
      r.rt ?? null,
      r.rw ?? null,
      r.namaDusun ?? null,
      r.desaKelurahan ?? null,
      r.kecamatan ?? null,
      r.kabupaten ?? null,
      r.provinsi ?? null,
      r.jenisTinggalNama ?? null,
      r.alatTransportasiNama ?? null,
      r.nikAyah ? encryptSensitive(r.nikAyah) : null,
      r.nikIbu ? encryptSensitive(r.nikIbu) : null,
      r.anakKeberapa ?? null,
      r.penerimaKps ?? null,
      r.noKps ?? null,
      r.layakPip ?? null,
      r.penerimaKip ?? null,
      r.noKip ?? null,
      r.namaKip ?? null,
      r.noKks ?? null,
      r.regAktaLahir ?? null,
      r.namaAyah ?? null,
      r.tahunLahirAyah ?? null,
      r.pendidikanAyahNama ?? null,
      r.pekerjaanAyahNama ?? null,
      r.kebutuhanKhususAyahNama ?? null,
      r.namaIbu ?? null,
      r.tahunLahirIbu ?? null,
      r.pendidikanIbuNama ?? null,
      r.pekerjaanIbuNama ?? null,
      r.kebutuhanKhususIbuNama ?? null,
    ]
      .map(copyCell)
      .join("\t");

    buffer += row + "\n";
    written++;
    if (written % 2000 === 0) {
      await writeChunk(ws, buffer);
      buffer = "";
      if (written % 20000 === 0) console.log(`  ...${written} baris dienkripsi`);
    }
  }

  if (buffer) await writeChunk(ws, buffer);

  await writeChunk(
    ws,
    `\\.

WITH kk_by_kode AS (
  SELECT DISTINCT ON ("kode") "kode", "id"
  FROM "kebutuhan_khusus"
  WHERE "kode" IS NOT NULL
  ORDER BY "kode", "id"
),
kk_tidak_ada AS (
  SELECT "id" FROM "kebutuhan_khusus" WHERE "nama" = 'Tidak ada' LIMIT 1
),
inserted AS (
  INSERT INTO "students" (
    "nisn", "nik", "nikHash", "nama", "jenisKelamin", "tanggalLahir", "tempatLahir",
    "kelas", "alamat", "namaOrtu", "status", "schoolId",
    "agamaId", "kebutuhanKhususId", "kebutuhanKhususKeterangan",
    "alamatJalan", "rt", "rw", "namaDusun", "desaKelurahan", "kecamatan", "kabupaten", "provinsi",
    "jenisTinggalId", "alatTransportasiId",
    "nikAyah", "nikIbu", "anakKeberapa", "penerimaKps", "noKps", "layakPip", "penerimaKip",
    "noKip", "namaKip", "noKks", "regAktaLahir",
    "namaAyah", "tahunLahirAyah", "pendidikanAyahId", "pekerjaanAyahId", "kebutuhanKhususAyahId", "kodePendidikanAyah",
    "namaIbu", "tahunLahirIbu", "pendidikanIbuId", "pekerjaanIbuId", "kebutuhanKhususIbuId", "kodePendidikanIbu",
    "createdAt", "updatedAt"
  )
  SELECT
    s."nisn", s."nik", s."nikHash", s."nama", s."jenisKelamin", s."tanggalLahir", s."tempatLahir",
    s."kelas", s."alamat", s."namaOrtu", 'AKTIF'::"StudentStatus", sch."id",
    ag."id",
    CASE
      WHEN s."kkNama" LIKE 'KODE:%' THEN kkode."id"
      ELSE kknama."id"
    END,
    s."kkKeterangan",
    s."alamatJalan", s."rt", s."rw", s."namaDusun", s."desaKelurahan", s."kecamatan", s."kabupaten", s."provinsi",
    jt."id", tr."id",
    s."nikAyah", s."nikIbu", s."anakKeberapa", s."penerimaKps", s."noKps", s."layakPip", s."penerimaKip",
    s."noKip", s."namaKip", s."noKks", s."regAktaLahir",
    s."namaAyah", s."tahunLahirAyah", pda."id", pka."id",
    CASE WHEN s."kkAyahNama" IS NOT NULL THEN (SELECT "id" FROM kk_tidak_ada) ELSE NULL END,
    pda."kodeOrdinal",
    s."namaIbu", s."tahunLahirIbu", pdi."id", pki."id",
    CASE WHEN s."kkIbuNama" IS NOT NULL THEN (SELECT "id" FROM kk_tidak_ada) ELSE NULL END,
    pdi."kodeOrdinal",
    NOW(), NOW()
  FROM _stg_students s
  LEFT JOIN "schools" sch ON sch."npsn" = s."npsn"
  LEFT JOIN "agama" ag ON ag."nama" = s."agamaNama"
  LEFT JOIN kk_by_kode kkode ON s."kkNama" LIKE 'KODE:%' AND kkode."kode" = SUBSTRING(s."kkNama" FROM 6)
  LEFT JOIN "kebutuhan_khusus" kknama ON s."kkNama" NOT LIKE 'KODE:%' AND kknama."nama" = s."kkNama"
  LEFT JOIN "jenis_tinggal" jt ON jt."nama" = s."jenisTinggalNama"
  LEFT JOIN "alat_transportasi" tr ON tr."nama" = s."alatTransportasiNama"
  LEFT JOIN "pendidikan_ortu" pda ON pda."nama" = s."pendidikanAyahNama"
  LEFT JOIN "pekerjaan_ortu" pka ON pka."nama" = s."pekerjaanAyahNama"
  LEFT JOIN "pendidikan_ortu" pdi ON pdi."nama" = s."pendidikanIbuNama"
  LEFT JOIN "pekerjaan_ortu" pki ON pki."nama" = s."pekerjaanIbuNama"
  WHERE NOT EXISTS (
    SELECT 1 FROM "students" ex WHERE ex."nikHash" = s."nikHash"
  )
  AND (
    s."nisn" IS NULL OR NOT EXISTS (
      SELECT 1 FROM "students" ex2 WHERE ex2."nisn" = s."nisn"
    )
  )
  ON CONFLICT DO NOTHING
  RETURNING 1
)
SELECT
  ${replaceAktif ? "(SELECT COUNT(*) FROM _old_aktif_students)" : "0"} AS siswa_aktif_lama_dihapus,
  (SELECT COUNT(*) FROM _stg_students) AS kandidat_di_sql,
  (SELECT COUNT(*) FROM inserted) AS siswa_baru_ditambahkan,
  (SELECT COUNT(*) FROM "students" WHERE "status" = 'AKTIF') AS total_siswa_aktif_sekarang;

COMMIT;
`,
  );

  await new Promise<void>((resolve, reject) => {
    ws.end(() => resolve());
    ws.on("error", reject);
  });

  if (reportDir) {
    fs.mkdirSync(reportDir, { recursive: true });
    const reportPath = path.join(reportDir, "import-siswa-dilewati-file.csv");
    const lines = ["alasan,sumber,nik,nisn,nama,npsn,kelas"].concat(
      skipped.map(({ alasan, r }) =>
        [alasan, r._src, r.nik, r.nisn, r.nama, r.npsn, r.kelas].map(csvCell).join(","),
      ),
    );
    fs.writeFileSync(reportPath, "\ufeff" + lines.join("\n"), "utf8");
    console.log(`Report dilewati (level file): ${reportPath}`);
  }

  const byAlasan = new Map<string, number>();
  for (const s of skipped) byAlasan.set(s.alasan, (byAlasan.get(s.alasan) ?? 0) + 1);
  console.log(`\nSQL berhasil dibuat: ${outputSql}`);
  console.log(`Baris siap COPY: ${written}`);
  console.log(`Dilewati di level file: ${skipped.length}`, Object.fromEntries(byAlasan));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
