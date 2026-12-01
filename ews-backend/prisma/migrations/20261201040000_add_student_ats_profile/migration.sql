-- CreateEnum
CREATE TYPE "KategoriAts" AS ENUM ('BPB', 'LTM', 'DO');

-- AlterTable: izinkan NISN kosong (NULL) untuk anak BPB (Belum Pernah Bersekolah)
ALTER TABLE "students" ALTER COLUMN "nisn" DROP NOT NULL;

-- CreateTable: profil ekstensi 1-ke-1 khusus data Anak Tidak Sekolah (ATS)
CREATE TABLE "student_ats_profiles" (
    "id" SERIAL NOT NULL,
    "studentId" INTEGER NOT NULL,
    "atsId" TEXT,
    "kategoriAts" "KategoriAts",
    "statusVerifikasi" TEXT,
    "usiaCutOff" TEXT,
    "desilDtsen" INTEGER,
    "sumberDataPendidikan" TEXT,
    "jenjangTerakhir" TEXT,
    "namaSatuanPendidikan" TEXT,
    "npsnAsal" TEXT,
    "kondisiSekarang" TEXT,
    "keteranganKondisi" TEXT,
    "arahanJalur" TEXT,
    "keteranganArahan" TEXT,
    "terakhirBersekolah" TEXT,
    "hasilVerifikasiLapangan" TEXT,
    "riwayatStatusMasalah" TEXT,
    "riwayatKeterangan" TEXT,
    "riwayatCatatan" TEXT,
    "riwayatTanggal" TIMESTAMP(3),
    "waktuScrape" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "student_ats_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "student_ats_profiles_studentId_key" ON "student_ats_profiles"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "student_ats_profiles_atsId_key" ON "student_ats_profiles"("atsId");

-- CreateIndex
CREATE INDEX "student_ats_profiles_kategoriAts_idx" ON "student_ats_profiles"("kategoriAts");

-- CreateIndex
CREATE INDEX "student_ats_profiles_desilDtsen_idx" ON "student_ats_profiles"("desilDtsen");

-- AddForeignKey
ALTER TABLE "student_ats_profiles" ADD CONSTRAINT "student_ats_profiles_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
