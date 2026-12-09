import "dotenv/config";
import { KategoriAts, PrismaClient, StudentStatus } from "@prisma/client";
import * as fs from "fs";
import * as path from "path";
import {
  blindIndex,
  decryptSensitive,
  encryptSensitive,
} from "../../src/common/crypto.util";

const prisma = new PrismaClient();

interface AtsProfileSeed {
  atsId: string | null;
  kategoriAts: "BPB" | "LTM" | "DO";
  statusVerifikasi: string | null;
  usiaCutOff: string | null;
  desilDtsen: number | null;
  sumberDataPendidikan: string | null;
  jenjangTerakhir: string | null;
  namaSatuanPendidikan: string | null;
  npsnAsal: string | null;
  kondisiSekarang: string | null;
  keteranganKondisi: string | null;
  arahanJalur: string | null;
  keteranganArahan: string | null;
  terakhirBersekolah: string | null;
  hasilVerifikasiLapangan: string | null;
  riwayatStatusMasalah: string | null;
  riwayatKeterangan: string | null;
  riwayatCatatan: string | null;
  riwayatTanggal: string | null;
  waktuScrape: string | null;
}

interface AtsDoStudentSeed {
  nisn: string | null;
  nik: string;
  nama: string;
  jenisKelamin: string | null;
  tempatLahir: string | null;
  tanggalLahir: string | null;
  kelas: string | null;
  npsn: string | null;
  namaIbu: string | null;
  namaAyah: string | null;
  namaOrtu: string | null;
  alamat: string | null;
  alamatJalan: string | null;
  desaKelurahan: string | null;
  kecamatan: string | null;
  kabupaten: string | null;
  provinsi: string | null;
  alasanDoRiskFactorKode: string | null;
  alasanDoKeterangan: string | null;
  atsProfile: AtsProfileSeed;
}

interface LegacyDoStudentSeed {
  nik: string;
  npsn: string | null;
}

const CHUNK_SIZE = 500;
const TAG_PREFIX_REGEX = /^\[(BPB|LTM|DO)\]\s*/;

async function runInBatches<T>(
  items: T[],
  batchSize: number,
  fn: (item: T) => Promise<void>,
) {
  for (let i = 0; i < items.length; i += batchSize) {
    await Promise.all(items.slice(i, i + batchSize).map(fn));
  }
}

async function main() {
  console.log("==========================================================");
  console.log("📋 Sync Data ATS -> students & student_ats_profiles");
  console.log("==========================================================");

  const atsJsonPath = path.join(
    __dirname,
    "..",
    "seed-data",
    "students-ats-do.json",
  );
  const legacyJsonPath = path.join(
    __dirname,
    "..",
    "seed-data",
    "students-do.json",
  );

  const records: AtsDoStudentSeed[] = JSON.parse(
    fs.readFileSync(atsJsonPath, "utf-8"),
  );
  const legacyRecords: LegacyDoStudentSeed[] = fs.existsSync(legacyJsonPath)
    ? JSON.parse(fs.readFileSync(legacyJsonPath, "utf-8"))
    : [];

  const legacyNpsnByNikHash = new Map<string, string>();
  for (const l of legacyRecords) {
    if (l.nik && l.npsn) {
      legacyNpsnByNikHash.set(blindIndex(l.nik), l.npsn.trim());
    }
  }

  console.log(`📄 Total baris unik dari Excel ATS : ${records.length}`);

  // 1. Bersihkan placeholder NISN `BPB-<NIK>` dari impor sebelum kolom nisn nullable
  const clearedPlaceholders = await prisma.student.updateMany({
    where: { nisn: { startsWith: "BPB-" } },
    data: { nisn: null },
  });
  if (clearedPlaceholders.count > 0) {
    console.log(
      `🧹 Membersihkan ${clearedPlaceholders.count} placeholder NISN (BPB-*) -> null`,
    );
  }

  // 2. Muat master sekolah, faktor risiko, dan siswa yang relevan saja
  // (hanya PUTUS_SEKOLAH atau yg cocok nikHash/nisn dengan Excel ATS — hindari load 130rb+ siswa aktif ke RAM)
  const targetNikHashes = records.map((r) => blindIndex(r.nik));
  const targetNisns = records
    .map((r) => r.nisn)
    .filter((n): n is string => Boolean(n));

  const [schools, riskFactors, initialStudents] = await Promise.all([
    prisma.school.findMany({ select: { id: true, npsn: true } }),
    prisma.riskFactor.findMany({ select: { id: true, kode: true } }),
    prisma.student.findMany({
      where: {
        OR: [
          { status: StudentStatus.PUTUS_SEKOLAH },
          { nikHash: { in: targetNikHashes } },
          ...(targetNisns.length > 0 ? [{ nisn: { in: targetNisns } }] : []),
        ],
      },
      select: {
        id: true,
        nisn: true,
        nik: true,
        nikHash: true,
        status: true,
        tempatLahir: true,
        kelas: true,
        schoolId: true,
        namaIbu: true,
        namaAyah: true,
        namaOrtu: true,
        alamat: true,
        alamatJalan: true,
        desaKelurahan: true,
        kecamatan: true,
        kabupaten: true,
        provinsi: true,
        alasanDoRiskFactorId: true,
        alasanDoKeterangan: true,
        atsProfile: { select: { id: true, atsId: true, waktuScrape: true } },
      },
    }),
  ]);

  const schoolIdByNpsn = new Map<string, number>();
  for (const s of schools) {
    if (s.npsn) schoolIdByNpsn.set(s.npsn.trim(), s.id);
  }

  const riskFactorIdByKode = new Map<string, number>();
  for (const rf of riskFactors) {
    riskFactorIdByKode.set(rf.kode, rf.id);
  }

  type ExistingRow = (typeof initialStudents)[number];
  const byNikHash = new Map<string, ExistingRow>();
  const byNisn = new Map<string, ExistingRow>();

  for (const st of initialStudents) {
    if (st.nikHash) {
      byNikHash.set(st.nikHash, st);
    } else if (st.nik) {
      const plain = decryptSensitive(st.nik);
      if (plain) byNikHash.set(blindIndex(plain), st);
    }
    if (st.nisn) byNisn.set(st.nisn, st);
  }

  // 3. Siapkan siswa baru & patch siswa existing (berdasarkan Excel ATS)
  const toCreateStudents: Array<{
    nisn: string | null;
    nik: string;
    nikHash: string;
    nama: string;
    jenisKelamin?: string;
    tempatLahir?: string;
    tanggalLahir?: Date;
    kelas?: string;
    schoolId?: number;
    namaIbu?: string;
    namaAyah?: string;
    namaOrtu?: string;
    alamat?: string;
    alamatJalan?: string;
    desaKelurahan?: string;
    kecamatan?: string;
    kabupaten?: string;
    provinsi?: string;
    status: StudentStatus;
    alasanDoRiskFactorId?: number;
    alasanDoKeterangan?: string | null;
  }> = [];

  const toPatchStudents: Array<{ id: number; data: Record<string, unknown> }> =
    [];
  const recordByNikHash = new Map<string, AtsDoStudentSeed>();
  let skippedNonDo = 0;

  for (const rec of records) {
    const nikHash = blindIndex(rec.nik);
    recordByNikHash.set(nikHash, rec);

    const existing =
      byNikHash.get(nikHash) ?? (rec.nisn ? byNisn.get(rec.nisn) : undefined);

    const schoolId = rec.npsn ? schoolIdByNpsn.get(rec.npsn) : undefined;
    const alasanDoRiskFactorId = rec.alasanDoRiskFactorKode
      ? riskFactorIdByKode.get(rec.alasanDoRiskFactorKode)
      : undefined;

    if (existing) {
      if (existing.status !== StudentStatus.PUTUS_SEKOLAH) {
        skippedNonDo++;
        continue;
      }

      const patch: Record<string, unknown> = {};
      if (!existing.tempatLahir && rec.tempatLahir)
        patch.tempatLahir = rec.tempatLahir;
      if (!existing.kelas && rec.kelas) patch.kelas = rec.kelas;
      if (!existing.schoolId && schoolId) patch.schoolId = schoolId;
      if (!existing.namaIbu && rec.namaIbu) patch.namaIbu = rec.namaIbu;
      if (!existing.namaAyah && rec.namaAyah) patch.namaAyah = rec.namaAyah;
      if (!existing.namaOrtu && rec.namaOrtu) patch.namaOrtu = rec.namaOrtu;
      if (!existing.alamat && rec.alamat) patch.alamat = rec.alamat;
      if (!existing.alamatJalan && rec.alamatJalan)
        patch.alamatJalan = rec.alamatJalan;
      if (!existing.desaKelurahan && rec.desaKelurahan)
        patch.desaKelurahan = rec.desaKelurahan;
      if (!existing.kecamatan && rec.kecamatan)
        patch.kecamatan = rec.kecamatan;
      if (!existing.kabupaten && rec.kabupaten)
        patch.kabupaten = rec.kabupaten;
      if (!existing.provinsi && rec.provinsi) patch.provinsi = rec.provinsi;
      if (!existing.alasanDoRiskFactorId && alasanDoRiskFactorId) {
        patch.alasanDoRiskFactorId = alasanDoRiskFactorId;
      }

      // Bersihkan tag sementara `[BPB]` / `[LTM]` / `[DO]` pada alasanDoKeterangan
      // karena kategoriAts kini tersimpan resmi di student_ats_profiles
      if (
        existing.alasanDoKeterangan &&
        TAG_PREFIX_REGEX.test(existing.alasanDoKeterangan)
      ) {
        patch.alasanDoKeterangan = rec.alasanDoKeterangan ?? null;
      } else if (!existing.alasanDoKeterangan && rec.alasanDoKeterangan) {
        patch.alasanDoKeterangan = rec.alasanDoKeterangan;
      }

      if (Object.keys(patch).length > 0) {
        toPatchStudents.push({ id: existing.id, data: patch });
      }
      continue;
    }

    toCreateStudents.push({
      nisn: rec.nisn,
      nik: encryptSensitive(rec.nik),
      nikHash,
      nama: rec.nama,
      jenisKelamin: rec.jenisKelamin ?? undefined,
      tempatLahir: rec.tempatLahir ?? undefined,
      tanggalLahir: rec.tanggalLahir ? new Date(rec.tanggalLahir) : undefined,
      kelas: rec.kelas ?? undefined,
      schoolId,
      namaIbu: rec.namaIbu ?? undefined,
      namaAyah: rec.namaAyah ?? undefined,
      namaOrtu: rec.namaOrtu ?? undefined,
      alamat: rec.alamat ?? undefined,
      alamatJalan: rec.alamatJalan ?? undefined,
      desaKelurahan: rec.desaKelurahan ?? undefined,
      kecamatan: rec.kecamatan ?? undefined,
      kabupaten: rec.kabupaten ?? undefined,
      provinsi: rec.provinsi ?? undefined,
      status: StudentStatus.PUTUS_SEKOLAH,
      alasanDoRiskFactorId,
      alasanDoKeterangan: rec.alasanDoKeterangan,
    });
  }

  let createdStudents = 0;
  for (let i = 0; i < toCreateStudents.length; i += CHUNK_SIZE) {
    const res = await prisma.student.createMany({
      data: toCreateStudents.slice(i, i + CHUNK_SIZE),
      skipDuplicates: true,
    });
    createdStudents += res.count;
  }

  if (toPatchStudents.length > 0) {
    await runInBatches(toPatchStudents, 25, async (item) => {
      await prisma.student.update({ where: { id: item.id }, data: item.data });
    });
  }

  // 4. Muat seluruh siswa PUTUS_SEKOLAH beserta school, alasanDoRiskFactor, dan atsProfile
  const allDoStudents = await prisma.student.findMany({
    where: { status: StudentStatus.PUTUS_SEKOLAH },
    select: {
      id: true,
      nik: true,
      nikHash: true,
      alasanDoRiskFactorId: true,
      alasanDoKeterangan: true,
      school: { select: { nama: true, jenjang: true, npsn: true } },
      alasanDoRiskFactor: { select: { nama: true } },
      atsProfile: { select: { id: true, atsId: true, waktuScrape: true } },
    },
  });

  const profilesToCreate: Array<{
    studentId: number;
    atsId: string | null;
    kategoriAts: KategoriAts;
    statusVerifikasi: string | null;
    usiaCutOff: string | null;
    desilDtsen: number | null;
    sumberDataPendidikan: string | null;
    jenjangTerakhir: string | null;
    namaSatuanPendidikan: string | null;
    npsnAsal: string | null;
    kondisiSekarang: string | null;
    keteranganKondisi: string | null;
    arahanJalur: string | null;
    keteranganArahan: string | null;
    terakhirBersekolah: string | null;
    hasilVerifikasiLapangan: string | null;
    riwayatStatusMasalah: string | null;
    riwayatKeterangan: string | null;
    riwayatCatatan: string | null;
    riwayatTanggal: Date | null;
    waktuScrape: Date | null;
  }> = [];

  const profilesToUpdate: Array<{
    studentId: number;
    data: Omit<(typeof profilesToCreate)[number], "studentId">;
  }> = [];

  let profilesFromExcelNew = 0;
  let profilesFromLegacyNew = 0;
  let profilesAlreadyUpToDate = 0;

  for (const st of allDoStudents) {
    let hash = st.nikHash;
    if (!hash && st.nik) {
      const plain = decryptSensitive(st.nik);
      if (plain) hash = blindIndex(plain);
    }

    const excelRec = hash ? recordByNikHash.get(hash) : undefined;

    if (excelRec) {
      const p = excelRec.atsProfile;
      const scrapeDate = p.waktuScrape ? new Date(p.waktuScrape) : null;
      const payload = {
        atsId: p.atsId,
        kategoriAts: p.kategoriAts as KategoriAts,
        statusVerifikasi: p.statusVerifikasi,
        usiaCutOff: p.usiaCutOff,
        desilDtsen: p.desilDtsen,
        sumberDataPendidikan: p.sumberDataPendidikan,
        jenjangTerakhir: p.jenjangTerakhir,
        namaSatuanPendidikan: p.namaSatuanPendidikan,
        npsnAsal: p.npsnAsal,
        kondisiSekarang: p.kondisiSekarang,
        keteranganKondisi: p.keteranganKondisi,
        arahanJalur: p.arahanJalur,
        keteranganArahan: p.keteranganArahan,
        terakhirBersekolah: p.terakhirBersekolah,
        hasilVerifikasiLapangan: p.hasilVerifikasiLapangan,
        riwayatStatusMasalah: p.riwayatStatusMasalah,
        riwayatKeterangan: p.riwayatKeterangan,
        riwayatCatatan: p.riwayatCatatan,
        riwayatTanggal: p.riwayatTanggal ? new Date(p.riwayatTanggal) : null,
        waktuScrape: scrapeDate,
      };

      if (!st.atsProfile) {
        profilesToCreate.push({ studentId: st.id, ...payload });
        profilesFromExcelNew++;
      } else {
        const sameAtsId = st.atsProfile.atsId === p.atsId;
        const sameScrape =
          (st.atsProfile.waktuScrape?.getTime() ?? null) ===
          (scrapeDate?.getTime() ?? null);
        if (!sameAtsId || !sameScrape) {
          profilesToUpdate.push({ studentId: st.id, data: payload });
        } else {
          profilesAlreadyUpToDate++;
        }
      }
    } else if (!st.atsProfile) {
      // Backfill profil ATS untuk siswa DO data sebelumnya (students-do.json / input manual)
      const npsnAsal =
        st.school?.npsn ?? (hash ? legacyNpsnByNikHash.get(hash) ?? null : null);
      const hasReason = Boolean(st.alasanDoRiskFactorId || st.alasanDoKeterangan);
      profilesToCreate.push({
        studentId: st.id,
        atsId: null,
        kategoriAts: KategoriAts.DO,
        statusVerifikasi: "ATS",
        usiaCutOff: null,
        desilDtsen: null,
        sumberDataPendidikan: "Dapodik/ATS (Data Sebelumnya)",
        jenjangTerakhir: st.school?.jenjang ?? null,
        namaSatuanPendidikan: st.school?.nama ?? null,
        npsnAsal,
        kondisiSekarang: "Tidak aktif (putus sekolah)",
        keteranganKondisi: null,
        arahanJalur: null,
        keteranganArahan: null,
        terakhirBersekolah: st.school?.nama ?? null,
        hasilVerifikasiLapangan: null,
        riwayatStatusMasalah: hasReason
          ? "Permasalahan dicatat"
          : "Belum ada riwayat",
        riwayatKeterangan: st.alasanDoRiskFactor?.nama ?? null,
        riwayatCatatan: st.alasanDoKeterangan ?? null,
        riwayatTanggal: null,
        waktuScrape: null,
      });
      profilesFromLegacyNew++;
    } else {
      profilesAlreadyUpToDate++;
    }
  }

  let createdProfiles = 0;
  for (let i = 0; i < profilesToCreate.length; i += CHUNK_SIZE) {
    const res = await prisma.studentAtsProfile.createMany({
      data: profilesToCreate.slice(i, i + CHUNK_SIZE),
      skipDuplicates: true,
    });
    createdProfiles += res.count;
  }

  if (profilesToUpdate.length > 0) {
    await runInBatches(profilesToUpdate, 25, async (item) => {
      await prisma.studentAtsProfile.update({
        where: { studentId: item.studentId },
        data: item.data,
      });
    });
  }

  const [totalDoAfter, totalProfilesAfter] = await Promise.all([
    prisma.student.count({ where: { status: StudentStatus.PUTUS_SEKOLAH } }),
    prisma.studentAtsProfile.count(),
  ]);

  console.log(`✅ Siswa DO baru ditambahkan         : ${createdStudents}`);
  console.log(`🔄 Siswa DO diperbarui/dibersihkan   : ${toPatchStudents.length}`);
  console.log(`🛡️  Dilewati (status non-DO)          : ${skippedNonDo}`);
  console.log(
    `🧩 Profil ATS baru dibuat            : ${createdProfiles} (Excel: ${profilesFromExcelNew}, Legacy DO: ${profilesFromLegacyNew})`,
  );
  console.log(`♻️  Profil ATS diperbarui             : ${profilesToUpdate.length}`);
  console.log(`⏭️  Profil ATS sudah mutakhir         : ${profilesAlreadyUpToDate}`);
  console.log(
    `📊 Total di DB -> Siswa DO: ${totalDoAfter} | Profil ATS: ${totalProfilesAfter}`,
  );
  console.log("==========================================================");
}

main()
  .catch((err) => {
    console.error("❌ Gagal sync data ATS DO:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
