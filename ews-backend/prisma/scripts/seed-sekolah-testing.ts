/**
 * Seeder 30 siswa dummy untuk akun "Sekolah Testing":
 * - 20 siswa pertama (NISN 9990000001 - 9990000020): langsung dibuatkan hasil
 *   prediksi risiko (6 TINGGI, 7 SEDANG, 7 RENDAH) dengan format output model
 *   ML `aspd_num` yang konsisten dengan Dashboard & Laporan.
 * - 10 siswa terakhir (NISN 9990000021 - 9990000030): dibuat TANPA hasil
 *   prediksi, siap dipakai untuk percobaan upload batch simulasi prediksi.
 *
 * Idempotent: aman dijalankan berulang kali (upsert siswa berdasarkan NISN,
 * dan melewati pembuatan prediksi jika batch `dummy-sekolah-testing-v1` sudah ada).
 *
 * Cara pakai di server:
 *   cd ~/apps/EWS-ATS/ews-backend
 *   npm run seed:sekolah-testing
 *
 * Opsi (jika nama sekolah/akun berbeda):
 *   npm run seed:sekolah-testing -- --school "Sekolah Testing"
 *   npm run seed:sekolah-testing -- --npsn 99999999
 *   npm run seed:sekolah-testing -- --email sekolah.testing@sleman.go.id
 */
import "dotenv/config";
import {
  PredictionSource,
  PrismaClient,
  RiskCategory,
  StudentStatus,
  UserRole,
} from "@prisma/client";
import { blindIndex, encryptSensitive } from "../../src/common/crypto.util";

const prisma = new PrismaClient();
const DATASET_BATCH = "dummy-sekolah-testing-v1";

interface DummyStudentSpec {
  nisn: string;
  nik: string;
  nama: string;
  jenisKelamin: "L" | "P";
  tanggalLahir: string; // YYYY-MM-DD
  namaAyah: string;
  namaIbu: string;
  kontakOrtu: string;
  alamatJalan: string;
  rt: string;
  rw: string;
  numerasi: number;
  kodePendidikanAyah: number; // 0-8
  kodePendidikanIbu: number; // 0-8
  kodePenghasilanAyah: number; // 0-6
  kodePenghasilanIbu: number; // 0-6
  pekerjaanAyah: string;
  pekerjaanIbu: string;
  prediction?: {
    riskCategory: RiskCategory;
    probDo: number; // 0-1
    risikoDoLabel: "BERISIKO" | "Tidak";
    alasanRisiko: string[];
  };
}

// 20 siswa dengan prediksi (6 TINGGI, 7 SEDANG, 7 RENDAH) + 10 siswa tanpa prediksi (untuk batch upload)
const DUMMY_STUDENTS: DummyStudentSpec[] = [
  // ==================== 20 SISWA DENGAN PREDIKSI ====================
  // --- 6 Risiko TINGGI ---
  {
    nisn: "9990000001",
    nik: "3404991001000001",
    nama: "Bagas Pratama",
    jenisKelamin: "L",
    tanggalLahir: "2012-03-14",
    namaAyah: "Slamet Riyadi",
    namaIbu: "Siti Aminah",
    kontakOrtu: "081299000001",
    alamatJalan: "Jl. Magelang Km 9",
    rt: "001",
    rw: "004",
    numerasi: 32.5,
    kodePendidikanAyah: 1,
    kodePendidikanIbu: 1,
    kodePenghasilanAyah: 1,
    kodePenghasilanIbu: 0,
    pekerjaanAyah: "Buruh",
    pekerjaanIbu: "Tidak bekerja",
    prediction: {
      riskCategory: RiskCategory.TINGGI,
      probDo: 0.4125,
      risikoDoLabel: "BERISIKO",
      alasanRisiko: [
        "Skor numerasi (asesmen standar)",
        "Tingkat penghasilan ayah",
        "Tingkat pendidikan ibu",
      ],
    },
  },
  {
    nisn: "9990000002",
    nik: "3404991001000002",
    nama: "Dina Kartika Sari",
    jenisKelamin: "P",
    tanggalLahir: "2012-07-22",
    namaAyah: "Supriyanto",
    namaIbu: "Waginah",
    kontakOrtu: "081299000002",
    alamatJalan: "Dusun Karanglo",
    rt: "002",
    rw: "005",
    numerasi: 36.0,
    kodePendidikanAyah: 2,
    kodePendidikanIbu: 1,
    kodePenghasilanAyah: 1,
    kodePenghasilanIbu: 1,
    pekerjaanAyah: "Buruh",
    pekerjaanIbu: "Buruh",
    prediction: {
      riskCategory: RiskCategory.TINGGI,
      probDo: 0.368,
      risikoDoLabel: "BERISIKO",
      alasanRisiko: [
        "Skor numerasi (asesmen standar)",
        "Tingkat pendidikan ibu",
        "Tingkat penghasilan ayah",
      ],
    },
  },
  {
    nisn: "9990000003",
    nik: "3404991001000003",
    nama: "Rizky Ramadhan",
    jenisKelamin: "L",
    tanggalLahir: "2011-11-05",
    namaAyah: "Jumadi",
    namaIbu: "Partini",
    kontakOrtu: "081299000003",
    alamatJalan: "Dusun Jetis",
    rt: "003",
    rw: "002",
    numerasi: 38.5,
    kodePendidikanAyah: 2,
    kodePendidikanIbu: 2,
    kodePenghasilanAyah: 1,
    kodePenghasilanIbu: 0,
    pekerjaanAyah: "Petani",
    pekerjaanIbu: "Tidak bekerja",
    prediction: {
      riskCategory: RiskCategory.TINGGI,
      probDo: 0.324,
      risikoDoLabel: "BERISIKO",
      alasanRisiko: [
        "Skor numerasi (asesmen standar)",
        "Tingkat penghasilan ibu",
        "Tingkat pendidikan ayah",
      ],
    },
  },
  {
    nisn: "9990000004",
    nik: "3404991001000004",
    nama: "Sinta Wulandari",
    jenisKelamin: "P",
    tanggalLahir: "2012-01-19",
    namaAyah: "Mulyono",
    namaIbu: "Ngatini",
    kontakOrtu: "081299000004",
    alamatJalan: "Dusun Plumbon",
    rt: "004",
    rw: "006",
    numerasi: 41.0,
    kodePendidikanAyah: 1,
    kodePendidikanIbu: 2,
    kodePenghasilanAyah: 2,
    kodePenghasilanIbu: 0,
    pekerjaanAyah: "Buruh",
    pekerjaanIbu: "Tidak bekerja",
    prediction: {
      riskCategory: RiskCategory.TINGGI,
      probDo: 0.289,
      risikoDoLabel: "BERISIKO",
      alasanRisiko: [
        "Tingkat pendidikan ayah",
        "Skor numerasi (asesmen standar)",
        "Tingkat penghasilan ibu",
      ],
    },
  },
  {
    nisn: "9990000005",
    nik: "3404991001000005",
    nama: "Fajar Nugroho",
    jenisKelamin: "L",
    tanggalLahir: "2011-09-30",
    namaAyah: "Sutrisno",
    namaIbu: "Sumiyati",
    kontakOrtu: "081299000005",
    alamatJalan: "Dusun Beran Kidul",
    rt: "002",
    rw: "007",
    numerasi: 43.0,
    kodePendidikanAyah: 2,
    kodePendidikanIbu: 2,
    kodePenghasilanAyah: 2,
    kodePenghasilanIbu: 1,
    pekerjaanAyah: "Pedagang Kecil",
    pekerjaanIbu: "Buruh",
    prediction: {
      riskCategory: RiskCategory.TINGGI,
      probDo: 0.245,
      risikoDoLabel: "BERISIKO",
      alasanRisiko: [
        "Skor numerasi (asesmen standar)",
        "Tingkat penghasilan ayah",
        "Jenis kelamin",
      ],
    },
  },
  {
    nisn: "9990000006",
    nik: "3404991001000006",
    nama: "Aldi Saputra",
    jenisKelamin: "L",
    tanggalLahir: "2012-05-11",
    namaAyah: "Tukimin",
    namaIbu: "Lasmini",
    kontakOrtu: "081299000006",
    alamatJalan: "Dusun Pangukan",
    rt: "005",
    rw: "003",
    numerasi: 45.5,
    kodePendidikanAyah: 2,
    kodePendidikanIbu: 3,
    kodePenghasilanAyah: 1,
    kodePenghasilanIbu: 1,
    pekerjaanAyah: "Buruh",
    pekerjaanIbu: "Pedagang Kecil",
    prediction: {
      riskCategory: RiskCategory.TINGGI,
      probDo: 0.214,
      risikoDoLabel: "BERISIKO",
      alasanRisiko: [
        "Tingkat penghasilan ayah",
        "Skor numerasi (asesmen standar)",
        "Tingkat pendidikan ayah",
      ],
    },
  },

  // --- 7 Risiko SEDANG ---
  {
    nisn: "9990000007",
    nik: "3404991001000007",
    nama: "Nadia Putri Lestari",
    jenisKelamin: "P",
    tanggalLahir: "2012-04-08",
    namaAyah: "Bambang Susilo",
    namaIbu: "Endang Lestari",
    kontakOrtu: "081299000007",
    alamatJalan: "Jl. Kaliurang Km 11",
    rt: "001",
    rw: "002",
    numerasi: 54.0,
    kodePendidikanAyah: 3,
    kodePendidikanIbu: 3,
    kodePenghasilanAyah: 2,
    kodePenghasilanIbu: 1,
    pekerjaanAyah: "Karyawan Swasta",
    pekerjaanIbu: "Pedagang Kecil",
    prediction: {
      riskCategory: RiskCategory.SEDANG,
      probDo: 0.132,
      risikoDoLabel: "Tidak",
      alasanRisiko: [
        "Skor numerasi (asesmen standar)",
        "Tingkat penghasilan ayah",
      ],
    },
  },
  {
    nisn: "9990000008",
    nik: "3404991001000008",
    nama: "Dimas Arya Wijaya",
    jenisKelamin: "L",
    tanggalLahir: "2012-08-17",
    namaAyah: "Agus Setiawan",
    namaIbu: "Sri Wahyuni",
    kontakOrtu: "081299000008",
    alamatJalan: "Dusun Nyaen",
    rt: "003",
    rw: "004",
    numerasi: 56.5,
    kodePendidikanAyah: 3,
    kodePendidikanIbu: 3,
    kodePenghasilanAyah: 3,
    kodePenghasilanIbu: 0,
    pekerjaanAyah: "Wiraswasta",
    pekerjaanIbu: "Tidak bekerja",
    prediction: {
      riskCategory: RiskCategory.SEDANG,
      probDo: 0.118,
      risikoDoLabel: "Tidak",
      alasanRisiko: [
        "Tingkat penghasilan ibu",
        "Skor numerasi (asesmen standar)",
      ],
    },
  },
  {
    nisn: "9990000009",
    nik: "3404991001000009",
    nama: "Rina Kusuma Dewi",
    jenisKelamin: "P",
    tanggalLahir: "2012-02-27",
    namaAyah: "Haryanto",
    namaIbu: "Suhartini",
    kontakOrtu: "081299000009",
    alamatJalan: "Dusun Sendangadi",
    rt: "002",
    rw: "008",
    numerasi: 58.0,
    kodePendidikanAyah: 4,
    kodePendidikanIbu: 3,
    kodePenghasilanAyah: 2,
    kodePenghasilanIbu: 2,
    pekerjaanAyah: "Pedagang Kecil",
    pekerjaanIbu: "Pedagang Kecil",
    prediction: {
      riskCategory: RiskCategory.SEDANG,
      probDo: 0.105,
      risikoDoLabel: "Tidak",
      alasanRisiko: [
        "Tingkat penghasilan ayah",
        "Tingkat pendidikan ibu",
      ],
    },
  },
  {
    nisn: "9990000010",
    nik: "3404991001000010",
    nama: "Ilham Mahendra",
    jenisKelamin: "L",
    tanggalLahir: "2011-12-12",
    namaAyah: "Purnomo",
    namaIbu: "Yulianti",
    kontakOrtu: "081299000010",
    alamatJalan: "Dusun Murangan",
    rt: "004",
    rw: "001",
    numerasi: 60.0,
    kodePendidikanAyah: 3,
    kodePendidikanIbu: 4,
    kodePenghasilanAyah: 3,
    kodePenghasilanIbu: 1,
    pekerjaanAyah: "Karyawan Swasta",
    pekerjaanIbu: "Buruh",
    prediction: {
      riskCategory: RiskCategory.SEDANG,
      probDo: 0.094,
      risikoDoLabel: "Tidak",
      alasanRisiko: [
        "Tingkat pendidikan ayah",
        "Jenis kelamin",
      ],
    },
  },
  {
    nisn: "9990000011",
    nik: "3404991001000011",
    nama: "Ayu Rahmawati",
    jenisKelamin: "P",
    tanggalLahir: "2012-06-03",
    namaAyah: "Eko Prasetyo",
    namaIbu: "Tri Wahyuningsih",
    kontakOrtu: "081299000011",
    alamatJalan: "Dusun Tridadi",
    rt: "001",
    rw: "005",
    numerasi: 62.5,
    kodePendidikanAyah: 4,
    kodePendidikanIbu: 3,
    kodePenghasilanAyah: 3,
    kodePenghasilanIbu: 1,
    pekerjaanAyah: "Wiraswasta",
    pekerjaanIbu: "Tidak bekerja",
    prediction: {
      riskCategory: RiskCategory.SEDANG,
      probDo: 0.086,
      risikoDoLabel: "Tidak",
      alasanRisiko: [
        "Tingkat pendidikan ibu",
        "Tingkat penghasilan ibu",
      ],
    },
  },
  {
    nisn: "9990000012",
    nik: "3404991001000012",
    nama: "Bayu Setiawan",
    jenisKelamin: "L",
    tanggalLahir: "2012-10-19",
    namaAyah: "Suharto",
    namaIbu: "Suryani",
    kontakOrtu: "081299000012",
    alamatJalan: "Dusun Caturharjo",
    rt: "006",
    rw: "002",
    numerasi: 64.0,
    kodePendidikanAyah: 4,
    kodePendidikanIbu: 4,
    kodePenghasilanAyah: 2,
    kodePenghasilanIbu: 2,
    pekerjaanAyah: "Petani",
    pekerjaanIbu: "Pedagang Kecil",
    prediction: {
      riskCategory: RiskCategory.SEDANG,
      probDo: 0.079,
      risikoDoLabel: "Tidak",
      alasanRisiko: [
        "Tingkat penghasilan ayah",
        "Skor numerasi (asesmen standar)",
      ],
    },
  },
  {
    nisn: "9990000013",
    nik: "3404991001000013",
    nama: "Citra Amelia",
    jenisKelamin: "P",
    tanggalLahir: "2012-09-09",
    namaAyah: "Widodo",
    namaIbu: "Ratna Sari",
    kontakOrtu: "081299000013",
    alamatJalan: "Dusun Triharjo",
    rt: "002",
    rw: "003",
    numerasi: 66.0,
    kodePendidikanAyah: 4,
    kodePendidikanIbu: 4,
    kodePenghasilanAyah: 3,
    kodePenghasilanIbu: 2,
    pekerjaanAyah: "Karyawan Swasta",
    pekerjaanIbu: "Wiraswasta",
    prediction: {
      riskCategory: RiskCategory.SEDANG,
      probDo: 0.071,
      risikoDoLabel: "Tidak",
      alasanRisiko: ["Skor numerasi (asesmen standar)"],
    },
  },

  // --- 7 Risiko RENDAH ---
  {
    nisn: "9990000014",
    nik: "3404991001000014",
    nama: "Anisa Nurul Hidayah",
    jenisKelamin: "P",
    tanggalLahir: "2012-05-25",
    namaAyah: "Hendro Wibowo",
    namaIbu: "Fitriani",
    kontakOrtu: "081299000014",
    alamatJalan: "Perum Griya Taman Asri",
    rt: "003",
    rw: "009",
    numerasi: 78.5,
    kodePendidikanAyah: 5,
    kodePendidikanIbu: 4,
    kodePenghasilanAyah: 4,
    kodePenghasilanIbu: 3,
    pekerjaanAyah: "Karyawan Swasta",
    pekerjaanIbu: "Karyawan Swasta",
    prediction: {
      riskCategory: RiskCategory.RENDAH,
      probDo: 0.032,
      risikoDoLabel: "Tidak",
      alasanRisiko: [],
    },
  },
  {
    nisn: "9990000015",
    nik: "3404991001000015",
    nama: "Farhan Hakim",
    jenisKelamin: "L",
    tanggalLahir: "2012-03-02",
    namaAyah: "Wahyu Hidayat",
    namaIbu: "Nurhayati",
    kontakOrtu: "081299000015",
    alamatJalan: "Jl. Palagan Tentara Pelajar",
    rt: "001",
    rw: "006",
    numerasi: 81.0,
    kodePendidikanAyah: 6,
    kodePendidikanIbu: 5,
    kodePenghasilanAyah: 4,
    kodePenghasilanIbu: 4,
    pekerjaanAyah: "PNS/TNI/Polri",
    pekerjaanIbu: "Karyawan Swasta",
    prediction: {
      riskCategory: RiskCategory.RENDAH,
      probDo: 0.024,
      risikoDoLabel: "Tidak",
      alasanRisiko: [],
    },
  },
  {
    nisn: "9990000016",
    nik: "3404991001000016",
    nama: "Gita Permata Sari",
    jenisKelamin: "P",
    tanggalLahir: "2012-11-14",
    namaAyah: "Arif Budiman",
    namaIbu: "Dewi Anggraini",
    kontakOrtu: "081299000016",
    alamatJalan: "Perum Minomartani",
    rt: "004",
    rw: "007",
    numerasi: 84.5,
    kodePendidikanAyah: 6,
    kodePendidikanIbu: 6,
    kodePenghasilanAyah: 5,
    kodePenghasilanIbu: 4,
    pekerjaanAyah: "PNS/TNI/Polri",
    pekerjaanIbu: "PNS/TNI/Polri",
    prediction: {
      riskCategory: RiskCategory.RENDAH,
      probDo: 0.016,
      risikoDoLabel: "Tidak",
      alasanRisiko: [],
    },
  },
  {
    nisn: "9990000017",
    nik: "3404991001000017",
    nama: "Hafiz Maulana",
    jenisKelamin: "L",
    tanggalLahir: "2012-01-30",
    namaAyah: "Dwi Santoso",
    namaIbu: "Lina Marlina",
    kontakOrtu: "081299000017",
    alamatJalan: "Jl. Godean Km 7",
    rt: "002",
    rw: "004",
    numerasi: 86.0,
    kodePendidikanAyah: 6,
    kodePendidikanIbu: 5,
    kodePenghasilanAyah: 5,
    kodePenghasilanIbu: 3,
    pekerjaanAyah: "Wiraswasta",
    pekerjaanIbu: "Wiraswasta",
    prediction: {
      riskCategory: RiskCategory.RENDAH,
      probDo: 0.014,
      risikoDoLabel: "Tidak",
      alasanRisiko: [],
    },
  },
  {
    nisn: "9990000018",
    nik: "3404991001000018",
    nama: "Intan Maharani",
    jenisKelamin: "P",
    tanggalLahir: "2012-07-07",
    namaAyah: "Rudi Hartono",
    namaIbu: "Sari Puspita",
    kontakOrtu: "081299000018",
    alamatJalan: "Perum Condongcatur",
    rt: "005",
    rw: "008",
    numerasi: 88.5,
    kodePendidikanAyah: 6,
    kodePendidikanIbu: 6,
    kodePenghasilanAyah: 5,
    kodePenghasilanIbu: 4,
    pekerjaanAyah: "Karyawan Swasta",
    pekerjaanIbu: "Karyawan Swasta",
    prediction: {
      riskCategory: RiskCategory.RENDAH,
      probDo: 0.011,
      risikoDoLabel: "Tidak",
      alasanRisiko: [],
    },
  },
  {
    nisn: "9990000019",
    nik: "3404991001000019",
    nama: "Kevin Pratama Putra",
    jenisKelamin: "L",
    tanggalLahir: "2012-04-21",
    namaAyah: "Teguh Karya",
    namaIbu: "Maya Kusuma",
    kontakOrtu: "081299000019",
    alamatJalan: "Jl. Damai Ngaglik",
    rt: "001",
    rw: "003",
    numerasi: 90.0,
    kodePendidikanAyah: 7,
    kodePendidikanIbu: 6,
    kodePenghasilanAyah: 5,
    kodePenghasilanIbu: 5,
    pekerjaanAyah: "PNS/TNI/Polri",
    pekerjaanIbu: "PNS/TNI/Polri",
    prediction: {
      riskCategory: RiskCategory.RENDAH,
      probDo: 0.008,
      risikoDoLabel: "Tidak",
      alasanRisiko: [],
    },
  },
  {
    nisn: "9990000020",
    nik: "3404991001000020",
    nama: "Laila Azzahra",
    jenisKelamin: "P",
    tanggalLahir: "2012-08-29",
    namaAyah: "Yusuf Mansur",
    namaIbu: "Aisyah Rahma",
    kontakOrtu: "081299000020",
    alamatJalan: "Perum Pogung Baru",
    rt: "002",
    rw: "001",
    numerasi: 93.0,
    kodePendidikanAyah: 7,
    kodePendidikanIbu: 7,
    kodePenghasilanAyah: 6,
    kodePenghasilanIbu: 5,
    pekerjaanAyah: "Wiraswasta",
    pekerjaanIbu: "Karyawan Swasta",
    prediction: {
      riskCategory: RiskCategory.RENDAH,
      probDo: 0.005,
      risikoDoLabel: "Tidak",
      alasanRisiko: [],
    },
  },

  // ==================== 10 SISWA TANPA PREDIKSI (UNTUK BATCH UPLOAD) ====================
  {
    nisn: "9990000021",
    nik: "3404991001000021",
    nama: "Muhammad Rafi Akbar",
    jenisKelamin: "L",
    tanggalLahir: "2012-02-10",
    namaAyah: "Suyono",
    namaIbu: "Painem",
    kontakOrtu: "081299000021",
    alamatJalan: "Dusun Pandowoharjo",
    rt: "001",
    rw: "002",
    numerasi: 35.0,
    kodePendidikanAyah: 1,
    kodePendidikanIbu: 2,
    kodePenghasilanAyah: 1,
    kodePenghasilanIbu: 0,
    pekerjaanAyah: "Buruh",
    pekerjaanIbu: "Tidak bekerja",
  },
  {
    nisn: "9990000022",
    nik: "3404991001000022",
    nama: "Nabila Khairunnisa",
    jenisKelamin: "P",
    tanggalLahir: "2012-06-18",
    namaAyah: "Sudarman",
    namaIbu: "Suminah",
    kontakOrtu: "081299000022",
    alamatJalan: "Dusun Pendowoharjo",
    rt: "003",
    rw: "005",
    numerasi: 42.0,
    kodePendidikanAyah: 2,
    kodePendidikanIbu: 2,
    kodePenghasilanAyah: 2,
    kodePenghasilanIbu: 1,
    pekerjaanAyah: "Petani",
    pekerjaanIbu: "Buruh",
  },
  {
    nisn: "9990000023",
    nik: "3404991001000023",
    nama: "Oktavianus Adi Nugraha",
    jenisKelamin: "L",
    tanggalLahir: "2011-10-24",
    namaAyah: "Yohanes Slamet",
    namaIbu: "Maria Sulastri",
    kontakOrtu: "081299000023",
    alamatJalan: "Dusun Sinduadi",
    rt: "002",
    rw: "006",
    numerasi: 52.5,
    kodePendidikanAyah: 3,
    kodePendidikanIbu: 3,
    kodePenghasilanAyah: 2,
    kodePenghasilanIbu: 2,
    pekerjaanAyah: "Pedagang Kecil",
    pekerjaanIbu: "Pedagang Kecil",
  },
  {
    nisn: "9990000024",
    nik: "3404991001000024",
    nama: "Putri Melati",
    jenisKelamin: "P",
    tanggalLahir: "2012-03-31",
    namaAyah: "Gunawan",
    namaIbu: "Eka Lestari",
    kontakOrtu: "081299000024",
    alamatJalan: "Dusun Sariharjo",
    rt: "004",
    rw: "003",
    numerasi: 58.0,
    kodePendidikanAyah: 3,
    kodePendidikanIbu: 4,
    kodePenghasilanAyah: 3,
    kodePenghasilanIbu: 1,
    pekerjaanAyah: "Karyawan Swasta",
    pekerjaanIbu: "Tidak bekerja",
  },
  {
    nisn: "9990000025",
    nik: "3404991001000025",
    nama: "Qoriatul Hasanah",
    jenisKelamin: "P",
    tanggalLahir: "2012-09-12",
    namaAyah: "Ahmad Syafii",
    namaIbu: "Halimah",
    kontakOrtu: "081299000025",
    alamatJalan: "Dusun Maguwoharjo",
    rt: "005",
    rw: "004",
    numerasi: 63.5,
    kodePendidikanAyah: 4,
    kodePendidikanIbu: 4,
    kodePenghasilanAyah: 3,
    kodePenghasilanIbu: 2,
    pekerjaanAyah: "Wiraswasta",
    pekerjaanIbu: "Pedagang Kecil",
  },
  {
    nisn: "9990000026",
    nik: "3404991001000026",
    nama: "Reza Kurniawan",
    jenisKelamin: "L",
    tanggalLahir: "2012-05-06",
    namaAyah: "Budi Santoso",
    namaIbu: "Sri Mulyani",
    kontakOrtu: "081299000026",
    alamatJalan: "Dusun Wedomartani",
    rt: "001",
    rw: "007",
    numerasi: 70.0,
    kodePendidikanAyah: 4,
    kodePendidikanIbu: 4,
    kodePenghasilanAyah: 4,
    kodePenghasilanIbu: 2,
    pekerjaanAyah: "Karyawan Swasta",
    pekerjaanIbu: "Wiraswasta",
  },
  {
    nisn: "9990000027",
    nik: "3404991001000027",
    nama: "Salma Nadhira",
    jenisKelamin: "P",
    tanggalLahir: "2012-08-01",
    namaAyah: "Ferry Irawan",
    namaIbu: "Indah Permata",
    kontakOrtu: "081299000027",
    alamatJalan: "Perum Jakal Permai",
    rt: "002",
    rw: "009",
    numerasi: 77.0,
    kodePendidikanAyah: 5,
    kodePendidikanIbu: 5,
    kodePenghasilanAyah: 4,
    kodePenghasilanIbu: 3,
    pekerjaanAyah: "Karyawan Swasta",
    pekerjaanIbu: "Karyawan Swasta",
  },
  {
    nisn: "9990000028",
    nik: "3404991001000028",
    nama: "Taufik Hidayatullah",
    jenisKelamin: "L",
    tanggalLahir: "2012-01-15",
    namaAyah: "Imam Ghazali",
    namaIbu: "Umi Kulsum",
    kontakOrtu: "081299000028",
    alamatJalan: "Jl. Tajem Maguwoharjo",
    rt: "003",
    rw: "001",
    numerasi: 82.5,
    kodePendidikanAyah: 6,
    kodePendidikanIbu: 5,
    kodePenghasilanAyah: 5,
    kodePenghasilanIbu: 4,
    pekerjaanAyah: "PNS/TNI/Polri",
    pekerjaanIbu: "Karyawan Swasta",
  },
  {
    nisn: "9990000029",
    nik: "3404991001000029",
    nama: "Uswatun Hasanah",
    jenisKelamin: "P",
    tanggalLahir: "2012-07-19",
    namaAyah: "Hendra Gunawan",
    namaIbu: "Ratih Kumala",
    kontakOrtu: "081299000029",
    alamatJalan: "Perum Seturan Indah",
    rt: "006",
    rw: "005",
    numerasi: 87.0,
    kodePendidikanAyah: 6,
    kodePendidikanIbu: 6,
    kodePenghasilanAyah: 5,
    kodePenghasilanIbu: 4,
    pekerjaanAyah: "Wiraswasta",
    pekerjaanIbu: "PNS/TNI/Polri",
  },
  {
    nisn: "9990000030",
    nik: "3404991001000030",
    nama: "Vino Sebastian",
    jenisKelamin: "L",
    tanggalLahir: "2012-12-03",
    namaAyah: "Andreas Wibisono",
    namaIbu: "Clara Wijaya",
    kontakOrtu: "081299000030",
    alamatJalan: "Jl. Kaliurang Km 8",
    rt: "002",
    rw: "008",
    numerasi: 91.5,
    kodePendidikanAyah: 7,
    kodePendidikanIbu: 6,
    kodePenghasilanAyah: 6,
    kodePenghasilanIbu: 5,
    pekerjaanAyah: "Wiraswasta",
    pekerjaanIbu: "Wiraswasta",
  },
];

function getArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function kelasOptionsForJenjang(jenjang: string | null | undefined): string[] {
  const j = (jenjang ?? "").toUpperCase();
  if (j.includes("SD") || j.includes("MI")) {
    return ["4A", "4B", "5A", "5B", "6A", "6B"];
  }
  if (j.includes("SMA") || j.includes("SMK") || j.includes("MA")) {
    return ["10A", "10B", "11A", "11B", "12A", "12B"];
  }
  return ["7A", "7B", "8A", "8B", "9A", "9B"];
}

async function resolveTargetSchool() {
  const argNpsn = getArgValue("--npsn");
  const argSchool = getArgValue("--school");
  const argEmail = getArgValue("--email");

  if (argNpsn) {
    return prisma.school.findUnique({
      where: { npsn: argNpsn },
      include: { users: { where: { role: UserRole.SEKOLAH }, take: 1 } },
    });
  }

  if (argEmail) {
    const user = await prisma.user.findUnique({
      where: { email: argEmail },
      include: { school: { include: { users: { where: { role: UserRole.SEKOLAH }, take: 1 } } } },
    });
    return user?.school ?? null;
  }

  if (argSchool) {
    return prisma.school.findFirst({
      where: { nama: { contains: argSchool, mode: "insensitive" } },
      include: { users: { where: { role: UserRole.SEKOLAH }, take: 1 } },
    });
  }

  // Default lookup: cari "Sekolah Testing", lalu fallback "Testing" di nama sekolah atau user SEKOLAH
  const byExact = await prisma.school.findFirst({
    where: { nama: { contains: "Sekolah Testing", mode: "insensitive" } },
    include: { users: { where: { role: UserRole.SEKOLAH }, take: 1 } },
  });
  if (byExact) return byExact;

  const byKeyword = await prisma.school.findFirst({
    where: { nama: { contains: "Testing", mode: "insensitive" } },
    include: { users: { where: { role: UserRole.SEKOLAH }, take: 1 } },
  });
  if (byKeyword) return byKeyword;

  const userMatch = await prisma.user.findFirst({
    where: {
      role: UserRole.SEKOLAH,
      schoolId: { not: null },
      OR: [
        { name: { contains: "Testing", mode: "insensitive" } },
        { email: { contains: "testing", mode: "insensitive" } },
      ],
    },
    include: {
      school: { include: { users: { where: { role: UserRole.SEKOLAH }, take: 1 } } },
    },
  });
  return userMatch?.school ?? null;
}

async function main() {
  console.log("==============================================================");
  console.log("Seeding 30 Siswa Dummy + 20 Prediksi untuk Sekolah Testing");
  console.log("==============================================================");

  const school = await resolveTargetSchool();
  if (!school) {
    console.error(
      "Sekolah Testing tidak ditemukan di database.\n" +
        "Jalankan ulang dengan salah satu opsi:\n" +
        '  npm run seed:sekolah-testing -- --school "<Nama Sekolah>"\n' +
        "  npm run seed:sekolah-testing -- --npsn <NPSN>\n" +
        "  npm run seed:sekolah-testing -- --email <email-akun-sekolah>",
    );
    process.exit(1);
  }

  const operatorUser = school.users[0] ?? null;
  console.log(`Target Sekolah : ${school.nama} (ID=${school.id}, NPSN=${school.npsn}, Jenjang=${school.jenjang})`);
  console.log(`Akun Operator  : ${operatorUser ? `${operatorUser.name} <${operatorUser.email}>` : "(belum ada user SEKOLAH)"}`);

  // Pastikan 4 indikator Sulingjar sekolah terisi agar simulasi batch upload tidak gagal "Data Tidak Lengkap"
  if (
    school.sulingjarKesiapsiagaanBencana === null ||
    school.sulingjarKualitasPembelajaran === null ||
    school.sulingjarRefleksiGuru === null ||
    school.sulingjarIklimKesetaraanGender === null
  ) {
    await prisma.school.update({
      where: { id: school.id },
      data: {
        sulingjarKesiapsiagaanBencana: school.sulingjarKesiapsiagaanBencana ?? 3,
        sulingjarKualitasPembelajaran: school.sulingjarKualitasPembelajaran ?? 3,
        sulingjarRefleksiGuru: school.sulingjarRefleksiGuru ?? 3,
        sulingjarIklimKesetaraanGender: school.sulingjarIklimKesetaraanGender ?? 3,
      },
    });
    console.log("Indikator Sulingjar sekolah yang kosong telah dilengkapi ke default 3.");
  }

  // Muat master data untuk FK siswa (opsional — tidak gagal jika master tertentu belum ada)
  const [
    agamaList,
    jenisTinggalList,
    transportList,
    kebutuhanList,
    pendidikanList,
    penghasilanList,
    pekerjaanList,
  ] = await Promise.all([
    prisma.agama.findMany(),
    prisma.jenisTinggal.findMany(),
    prisma.alatTransportasi.findMany(),
    prisma.kebutuhanKhusus.findMany(),
    prisma.pendidikanOrtu.findMany({ orderBy: { id: "asc" } }),
    prisma.penghasilanOrtu.findMany({ orderBy: { id: "asc" } }),
    prisma.pekerjaanOrtu.findMany(),
  ]);

  const agamaIslam = agamaList.find((a) => a.nama.toLowerCase() === "islam") ?? agamaList[0];
  const tinggalOrtu = jenisTinggalList.find((j) => j.nama.toLowerCase().includes("orang tua")) ?? jenisTinggalList[0];
  const transportMotor = transportList.find((t) => t.nama.toLowerCase().includes("motor")) ?? transportList[0];
  const kkTidakAda = kebutuhanList.find((k) => k.nama.toLowerCase() === "tidak ada") ?? kebutuhanList[0];

  const pendByOrd = new Map<number, number>();
  for (const p of pendidikanList) {
    if (!pendByOrd.has(p.kodeOrdinal)) pendByOrd.set(p.kodeOrdinal, p.id);
  }
  const pengByOrd = new Map<number, number>();
  for (const p of penghasilanList) {
    if (!pengByOrd.has(p.kodeOrdinal)) pengByOrd.set(p.kodeOrdinal, p.id);
  }
  const kerjaByNama = new Map<string, number>();
  for (const k of pekerjaanList) {
    kerjaByNama.set(k.nama.toLowerCase(), k.id);
  }

  const kelasPool = kelasOptionsForJenjang(school.jenjang);
  let studentsCreated = 0;
  let studentsUpdated = 0;
  let predictionsCreated = 0;
  let predictionsSkipped = 0;

  for (let i = 0; i < DUMMY_STUDENTS.length; i++) {
    const spec = DUMMY_STUDENTS[i];
    const kelas = kelasPool[i % kelasPool.length];
    const encryptedNik = encryptSensitive(spec.nik);
    const nikHash = blindIndex(spec.nik);

    const existingStudent = await prisma.student.findUnique({
      where: { nisn: spec.nisn },
      select: { id: true },
    });

    const studentData = {
      nisn: spec.nisn,
      nik: encryptedNik,
      nikHash,
      nama: spec.nama,
      tempatLahir: "Sleman",
      tanggalLahir: new Date(`${spec.tanggalLahir}T00:00:00.000Z`),
      jenisKelamin: spec.jenisKelamin,
      kelas,
      alamat: `${spec.alamatJalan}, RT ${spec.rt}/RW ${spec.rw}, ${school.kalurahan ?? "Tridadi"}, ${school.kapanewon ?? "Sleman"}, Kab. Sleman`,
      alamatJalan: spec.alamatJalan,
      rt: spec.rt,
      rw: spec.rw,
      desaKelurahan: school.kalurahan ?? "Tridadi",
      kecamatan: school.kapanewon ?? "Sleman",
      kabupaten: "Kab. Sleman",
      provinsi: "D.I. Yogyakarta",
      namaOrtu: spec.namaAyah,
      kontakOrtu: spec.kontakOrtu,
      namaAyah: spec.namaAyah,
      tahunLahirAyah: 1980 + (i % 10),
      namaIbu: spec.namaIbu,
      tahunLahirIbu: 1983 + (i % 10),
      status: StudentStatus.AKTIF,
      schoolId: school.id,
      numerasi: spec.numerasi,
      kodePendidikanAyah: spec.kodePendidikanAyah,
      kodePendidikanIbu: spec.kodePendidikanIbu,
      kodePenghasilanAyah: spec.kodePenghasilanAyah,
      kodePenghasilanIbu: spec.kodePenghasilanIbu,
      agamaId: agamaIslam?.id,
      jenisTinggalId: tinggalOrtu?.id,
      alatTransportasiId: transportMotor?.id,
      kebutuhanKhususId: kkTidakAda?.id,
      kebutuhanKhususAyahId: kkTidakAda?.id,
      kebutuhanKhususIbuId: kkTidakAda?.id,
      pendidikanAyahId: pendByOrd.get(spec.kodePendidikanAyah),
      pendidikanIbuId: pendByOrd.get(spec.kodePendidikanIbu),
      penghasilanAyahId: pengByOrd.get(spec.kodePenghasilanAyah),
      penghasilanIbuId: pengByOrd.get(spec.kodePenghasilanIbu),
      pekerjaanAyahId: kerjaByNama.get(spec.pekerjaanAyah.toLowerCase()),
      pekerjaanIbuId: kerjaByNama.get(spec.pekerjaanIbu.toLowerCase()),
    };

    const student = existingStudent
      ? await prisma.student.update({
          where: { id: existingStudent.id },
          data: studentData,
        })
      : await prisma.student.create({
          data: studentData,
        });

    if (existingStudent) studentsUpdated++;
    else studentsCreated++;

    if (spec.prediction) {
      const existingPred = await prisma.prediction.findFirst({
        where: {
          studentId: student.id,
          datasetBatch: DATASET_BATCH,
        },
        select: { id: true },
      });

      if (existingPred) {
        predictionsSkipped++;
      } else {
        const probabilitas = Math.round(spec.prediction.probDo * 10000) / 100;
        await prisma.prediction.create({
          data: {
            studentId: student.id,
            probabilitas,
            riskCategory: spec.prediction.riskCategory,
            probDo: spec.prediction.probDo,
            risikoDoLabel: spec.prediction.risikoDoLabel,
            alasanRisiko: spec.prediction.alasanRisiko,
            modelDipakai: "aspd_num",
            source: PredictionSource.ML_BATCH,
            datasetBatch: DATASET_BATCH,
            uploadedById: operatorUser?.id ?? null,
          },
        });
        predictionsCreated++;
      }
    }
  }

  console.log("");
  console.log(`Siswa     : ${studentsCreated} dibuat baru, ${studentsUpdated} diperbarui (total 30).`);
  console.log(`Prediksi  : ${predictionsCreated} dibuat baru, ${predictionsSkipped} sudah ada (target 20).`);
  console.log("");
  console.log("Daftar 10 NISN siswa TANPA prediksi (siap untuk uji batch upload simulasi prediksi):");
  for (const s of DUMMY_STUDENTS.filter((x) => !x.prediction)) {
    console.log(`  - ${s.nisn} | ${s.nama} (numerasi=${s.numerasi})`);
  }
  console.log("==============================================================");
}

main()
  .catch((err) => {
    console.error("Gagal seeding data Sekolah Testing:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
