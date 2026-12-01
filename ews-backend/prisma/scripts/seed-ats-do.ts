import "dotenv/config";
import { PrismaClient, StudentStatus } from "@prisma/client";
import * as fs from "fs";
import * as path from "path";
import {
  blindIndex,
  decryptSensitive,
  encryptSensitive,
} from "../../src/common/crypto.util";

const prisma = new PrismaClient();

interface AtsDoStudentSeed {
  nisn: string;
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
}

const CHUNK_SIZE = 500;

async function main() {
  console.log("=================================================");
  console.log("📋 Seeding Data Anak Tidak Sekolah (ATS -> DO)");
  console.log("=================================================");

  const jsonPath = path.join(
    __dirname,
    "..",
    "seed-data",
    "students-ats-do.json",
  );
  const records: AtsDoStudentSeed[] = JSON.parse(
    fs.readFileSync(jsonPath, "utf-8"),
  );
  console.log(`📄 Total baris unik dari file ATS: ${records.length}`);

  // 1. Lookup maps untuk sekolah (by NPSN) & faktor risiko (by kode)
  const [schools, riskFactors, existingStudents] = await Promise.all([
    prisma.school.findMany({ select: { id: true, npsn: true } }),
    prisma.riskFactor.findMany({ select: { id: true, kode: true } }),
    prisma.student.findMany({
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

  type ExistingRow = (typeof existingStudents)[number];
  const byNikHash = new Map<string, ExistingRow>();
  const byNisn = new Map<string, ExistingRow>();
  for (const st of existingStudents) {
    if (st.nikHash) {
      byNikHash.set(st.nikHash, st);
    } else if (st.nik) {
      const plain = decryptSensitive(st.nik);
      if (plain) byNikHash.set(blindIndex(plain), st);
    }
    byNisn.set(st.nisn, st);
  }

  const toCreate: Array<{
    nisn: string;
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
    alasanDoKeterangan?: string;
  }> = [];

  const toEnrich: Array<{ id: number; data: Record<string, unknown> }> = [];
  let skippedNonDo = 0;
  let alreadyComplete = 0;
  let matchedSchoolNew = 0;

  for (const rec of records) {
    const nikHash = blindIndex(rec.nik);
    const existing = byNikHash.get(nikHash) ?? byNisn.get(rec.nisn);

    const schoolId = rec.npsn ? schoolIdByNpsn.get(rec.npsn) : undefined;
    const alasanDoRiskFactorId = rec.alasanDoRiskFactorKode
      ? riskFactorIdByKode.get(rec.alasanDoRiskFactorKode)
      : undefined;

    if (existing) {
      if (existing.status !== StudentStatus.PUTUS_SEKOLAH) {
        // Jangan menimpa siswa yang sudah tercatat AKTIF / LULUS / PINDAH
        skippedNonDo++;
        continue;
      }

      // Lengkapi hanya field yang masih kosong pada data DO existing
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
      if (!existing.alasanDoKeterangan && rec.alasanDoKeterangan) {
        patch.alasanDoKeterangan = rec.alasanDoKeterangan;
      }

      if (Object.keys(patch).length > 0) {
        toEnrich.push({ id: existing.id, data: patch });
      } else {
        alreadyComplete++;
      }
      continue;
    }

    if (schoolId) matchedSchoolNew++;

    toCreate.push({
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
      alasanDoKeterangan: rec.alasanDoKeterangan ?? undefined,
    });
  }

  let createdTotal = 0;
  for (let i = 0; i < toCreate.length; i += CHUNK_SIZE) {
    const chunk = toCreate.slice(i, i + CHUNK_SIZE);
    const res = await prisma.student.createMany({
      data: chunk,
      skipDuplicates: true,
    });
    createdTotal += res.count;
  }

  let enrichedTotal = 0;
  for (const item of toEnrich) {
    await prisma.student.update({
      where: { id: item.id },
      data: item.data,
    });
    enrichedTotal++;
  }

  const totalDoAfter = await prisma.student.count({
    where: { status: StudentStatus.PUTUS_SEKOLAH },
  });

  console.log(`✅ Siswa DO baru ditambahkan : ${createdTotal} (terhubung ke master sekolah: ${matchedSchoolNew})`);
  console.log(`🔄 Siswa DO lama diperkaya   : ${enrichedTotal}`);
  console.log(`⏭️  Siswa DO sudah lengkap    : ${alreadyComplete}`);
  console.log(`🛡️  Dilewati (status non-DO)  : ${skippedNonDo}`);
  console.log(`📊 Total Siswa DO di DB kini : ${totalDoAfter}`);
  console.log("=================================================");
}

main()
  .catch((err) => {
    console.error("❌ Gagal seeding data ATS DO:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
