/**
 * Impor siswa aktif dari Excel Dapodik (hasil convert-siswa-aktif-excel.py).
 *
 *   cd ews-backend
 *   npx ts-node prisma/scripts/import-siswa-aktif-excel.ts <file.ndjson> [--apply] [--report-dir <dir>]
 *
 * - Tanpa --apply = DRY-RUN (hanya baca DB, tidak menulis apa pun).
 * - Hanya MENAMBAH siswa baru. Siswa yang NIK/NISN-nya sudah ada di DB (termasuk
 *   siswa seed lama) DILEWATI — tidak diubah/ditimpa.
 * - Baris dengan NIK kosong / NIK ganda (di dalam file) / NISN ganda dilewati dan
 *   dicatat di report CSV (berisi PII — jangan di-commit).
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";
import { encryptSensitive, blindIndex } from "../../src/common/crypto.util";

const prisma = new PrismaClient();

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--") && a !== args[args.indexOf("--report-dir") + 1]);
const apply = args.includes("--apply");
const reportDir = args.includes("--report-dir")
  ? args[args.indexOf("--report-dir") + 1]
  : process.cwd();

function csvCell(v: unknown) {
  const t = String(v ?? "");
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

async function main() {
  if (!file) throw new Error("Usage: import-siswa-aktif-excel.ts <file.ndjson> [--apply]");
  console.log(apply ? "MODE: APPLY (menulis ke DB)" : "MODE: DRY-RUN (tidak menulis)");
  console.log("DB:", (process.env.DATABASE_URL ?? "").replace(/:\/\/([^:]+):[^@]+@/, "://$1:***@"));

  // ---- master lookups ----
  const byNama = async (rows: Promise<{ id: number; nama: string }[]>) =>
    new Map((await rows).map((x) => [x.nama, x.id]));
  const agama = await byNama(prisma.agama.findMany());
  const jenisTinggal = await byNama(prisma.jenisTinggal.findMany());
  const alat = await byNama(prisma.alatTransportasi.findMany());
  const pekerjaan = await byNama(prisma.pekerjaanOrtu.findMany());
  const kkRows = await prisma.kebutuhanKhusus.findMany();
  const kkByNama = new Map(kkRows.map((x) => [x.nama, x.id]));
  const kkByKode = new Map(kkRows.filter((x) => x.kode).map((x) => [x.kode as string, x.id]));
  const pendidikan = new Map(
    (await prisma.pendidikanOrtu.findMany()).map((x) => [x.nama, x]),
  );
  const schoolIdByNpsn = new Map(
    (await prisma.school.findMany({ select: { id: true, npsn: true } })).map((s) => [s.npsn, s.id]),
  );

  // ---- siswa yang sudah ada (tidak boleh disentuh) ----
  const existing = await prisma.student.findMany({ select: { nisn: true, nikHash: true } });
  const existingNisn = new Set(existing.map((e) => e.nisn).filter(Boolean) as string[]);
  const existingNikHash = new Set(existing.map((e) => e.nikHash).filter(Boolean) as string[]);
  console.log(`Siswa sudah ada di DB: ${existing.length}`);

  // ---- baca file, pass 1: hitung NIK/NISN ganda ----
  const rl = () =>
    readline.createInterface({ input: fs.createReadStream(file!, "utf8"), crlfDelay: Infinity });
  const nikCount = new Map<string, number>();
  for await (const line of rl()) {
    if (!line) continue;
    const r = JSON.parse(line);
    if (r.nik) nikCount.set(r.nik, (nikCount.get(r.nik) ?? 0) + 1);
  }

  const skipped: { alasan: string; r: any }[] = [];
  const seenNisn = new Set<string>();
  const seenNik = new Set<string>();
  let noSchool = 0;
  let inserted = 0;
  let batch: any[] = [];

  const flush = async () => {
    if (!batch.length) return;
    if (apply) {
      const res = await prisma.student.createMany({ data: batch, skipDuplicates: true });
      inserted += res.count;
    } else inserted += batch.length;
    batch = [];
  };

  for await (const line of rl()) {
    if (!line) continue;
    const r = JSON.parse(line);

    if (!r.nik) { skipped.push({ alasan: "NIK kosong", r }); continue; }
    if ((nikCount.get(r.nik) ?? 0) > 1) { skipped.push({ alasan: "NIK ganda di file", r }); continue; }
    // Default: NISN kosong tetap diimpor (kolom nullable setelah migrasi student_ats_profiles).
    // Pakai --skip-null-nisn untuk DB yang belum dimigrasi (nisn NOT NULL).
    if (!r.nisn && args.includes("--skip-null-nisn")) {
      skipped.push({ alasan: "NISN kosong (--skip-null-nisn)", r }); continue;
    }
    const hash = blindIndex(r.nik);
    if (existingNikHash.has(hash) || seenNik.has(hash)) {
      skipped.push({ alasan: "NIK sudah ada di DB (tidak ditimpa)", r }); continue;
    }
    if (r.nisn && (existingNisn.has(r.nisn) || seenNisn.has(r.nisn))) {
      skipped.push({ alasan: "NISN sudah ada di DB/file (tidak ditimpa)", r }); continue;
    }
    seenNik.add(hash);
    if (r.nisn) seenNisn.add(r.nisn);

    const schoolId = schoolIdByNpsn.get(r.npsn);
    if (!schoolId) noSchool++;
    const pendAyah = r.pendidikanAyahNama ? pendidikan.get(r.pendidikanAyahNama) : undefined;
    const pendIbu = r.pendidikanIbuNama ? pendidikan.get(r.pendidikanIbuNama) : undefined;

    let kkId: number | undefined;
    if (r.kebutuhanKhususNama?.startsWith("KODE:"))
      kkId = kkByKode.get(r.kebutuhanKhususNama.slice(5));
    else if (r.kebutuhanKhususNama) kkId = kkByNama.get(r.kebutuhanKhususNama);
    const tdkAda = kkByNama.get("Tidak ada");

    batch.push({
      nisn: r.nisn ?? undefined,
      nik: encryptSensitive(r.nik),
      nikHash: hash,
      nama: r.nama ?? "-",
      jenisKelamin: r.jenisKelamin ?? undefined,
      tanggalLahir: r.tanggalLahir ? new Date(r.tanggalLahir) : undefined,
      tempatLahir: r.tempatLahir ?? undefined,
      kelas: r.kelas ?? undefined,
      alamat: r.alamatJalan ?? undefined,
      namaOrtu: r.namaOrtu ?? undefined,
      status: "AKTIF" as const,
      schoolId,
      agamaId: r.agamaNama ? agama.get(r.agamaNama) : undefined,
      kebutuhanKhususId: kkId,
      kebutuhanKhususKeterangan: r.kebutuhanKhususKeterangan ?? undefined,
      alamatJalan: r.alamatJalan ?? undefined,
      rt: r.rt ?? undefined,
      rw: r.rw ?? undefined,
      namaDusun: r.namaDusun ?? undefined,
      desaKelurahan: r.desaKelurahan ?? undefined,
      kecamatan: r.kecamatan ?? undefined,
      kabupaten: r.kabupaten ?? undefined,
      provinsi: r.provinsi ?? undefined,
      jenisTinggalId: r.jenisTinggalNama ? jenisTinggal.get(r.jenisTinggalNama) : undefined,
      alatTransportasiId: r.alatTransportasiNama ? alat.get(r.alatTransportasiNama) : undefined,
      // NIK ayah/ibu juga terenkripsi (AES-256-GCM)
      nikAyah: r.nikAyah ? encryptSensitive(r.nikAyah) : undefined,
      nikIbu: r.nikIbu ? encryptSensitive(r.nikIbu) : undefined,
      anakKeberapa: r.anakKeberapa ?? undefined,
      penerimaKps: r.penerimaKps ?? undefined,
      noKps: r.noKps ?? undefined,
      layakPip: r.layakPip ?? undefined,
      penerimaKip: r.penerimaKip ?? undefined,
      noKip: r.noKip ?? undefined,
      namaKip: r.namaKip ?? undefined,
      noKks: r.noKks ?? undefined,
      regAktaLahir: r.regAktaLahir ?? undefined,
      namaAyah: r.namaAyah ?? undefined,
      tahunLahirAyah: r.tahunLahirAyah ?? undefined,
      pendidikanAyahId: pendAyah?.id,
      pekerjaanAyahId: r.pekerjaanAyahNama ? pekerjaan.get(r.pekerjaanAyahNama) : undefined,
      kebutuhanKhususAyahId: r.kebutuhanKhususAyahNama ? tdkAda : undefined,
      kodePendidikanAyah: pendAyah?.kodeOrdinal,
      namaIbu: r.namaIbu ?? undefined,
      tahunLahirIbu: r.tahunLahirIbu ?? undefined,
      pendidikanIbuId: pendIbu?.id,
      pekerjaanIbuId: r.pekerjaanIbuNama ? pekerjaan.get(r.pekerjaanIbuNama) : undefined,
      kebutuhanKhususIbuId: r.kebutuhanKhususIbuNama ? tdkAda : undefined,
      kodePendidikanIbu: pendIbu?.kodeOrdinal,
    });
    if (batch.length >= 1000) {
      await flush();
      if (inserted % 10000 < 1000) console.log(`  ...${inserted}`);
    }
  }
  await flush();

  // ---- report ----
  fs.mkdirSync(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, "import-siswa-dilewati.csv");
  const lines = ["alasan,sumber,nik,nisn,nama,npsn,kelas"].concat(
    skipped.map(({ alasan, r }) =>
      [alasan, r._src, r.nik, r.nisn, r.nama, r.npsn, r.kelas].map(csvCell).join(","),
    ),
  );
  fs.writeFileSync(reportPath, "\ufeff" + lines.join("\n"), "utf8");

  const byAlasan = new Map<string, number>();
  for (const s of skipped) byAlasan.set(s.alasan, (byAlasan.get(s.alasan) ?? 0) + 1);
  console.log(`\n${apply ? "DITAMBAHKAN" : "AKAN DITAMBAHKAN"}: ${inserted} siswa (${noSchool} tanpa schoolId)`);
  console.log(`DILEWATI: ${skipped.length}`, Object.fromEntries(byAlasan));
  console.log(`Report: ${reportPath}`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
