import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import {
  CreateStudentDto,
  FindStudentsQueryDto,
  UpdateStudentDto,
} from "./dto/student.dto";
import { buildPaginationMeta } from "../common/pagination.dto";
import { CurrentUserPayload } from "../auth/current-user.decorator";
import { blindIndex, decryptSensitive, encryptSensitive } from "../common/crypto.util";

// SECURITY: NIK disimpan terenkripsi (lihat src/common/crypto.util.ts) — helper di
// bawah ini men-decrypt kolom `nik` sebelum data dikembalikan ke client, dan
// dipakai konsisten di findAll/findOne supaya tidak ada jalur yang lupa decrypt.
function withDecryptedNik<
  T extends { nik?: string | null; nikAyah?: string | null; nikIbu?: string | null },
>(student: T): T {
  if (!student) return student;
  return {
    ...student,
    nik: decryptSensitive(student.nik ?? null) ?? student.nik,
    // NIK ayah/ibu juga terenkripsi (data lama plaintext tetap terbaca — lihat decryptSensitive).
    nikAyah: decryptSensitive(student.nikAyah ?? null) ?? student.nikAyah,
    nikIbu: decryptSensitive(student.nikIbu ?? null) ?? student.nikIbu,
  };
}

// Enkripsi NIK ayah/ibu (hanya jika diisi dan belum terenkripsi) sebelum disimpan.
function encryptParentNiks<T extends { nikAyah?: string | null; nikIbu?: string | null }>(
  data: T,
): T {
  const out: any = { ...data };
  for (const k of ["nikAyah", "nikIbu"] as const) {
    const v = out[k];
    if (typeof v === "string" && v && !v.startsWith("v1:")) out[k] = encryptSensitive(v);
  }
  return out;
}

// Relasi mastering data yang ditampilkan di detail/list siswa. Dipisah supaya
// mudah dipakai ulang di findAll/findOne.
const MASTER_INCLUDE = {
  agama: true,
  kebutuhanKhusus: true,
  jenisTinggal: true,
  alatTransportasi: true,
  pendidikanAyah: true,
  pendidikanIbu: true,
  pekerjaanAyah: true,
  pekerjaanIbu: true,
  penghasilanAyah: true,
  penghasilanIbu: true,
  kebutuhanKhususAyah: true,
  kebutuhanKhususIbu: true,
} as const;

@Injectable()
export class StudentsService {
  constructor(private prisma: PrismaService) {}

  private async syncOrdinalCodes<T extends Record<string, any>>(
    dto: T,
  ): Promise<T> {
    const data: any = { ...dto };
    if (data.pendidikanAyahId && data.kodePendidikanAyah === undefined) {
      const m = await this.prisma.pendidikanOrtu.findUnique({
        where: { id: data.pendidikanAyahId },
      });
      if (m) data.kodePendidikanAyah = m.kodeOrdinal;
    }
    if (data.pendidikanIbuId && data.kodePendidikanIbu === undefined) {
      const m = await this.prisma.pendidikanOrtu.findUnique({
        where: { id: data.pendidikanIbuId },
      });
      if (m) data.kodePendidikanIbu = m.kodeOrdinal;
    }
    if (data.penghasilanAyahId && data.kodePenghasilanAyah === undefined) {
      const m = await this.prisma.penghasilanOrtu.findUnique({
        where: { id: data.penghasilanAyahId },
      });
      if (m) data.kodePenghasilanAyah = m.kodeOrdinal;
    }
    if (data.penghasilanIbuId && data.kodePenghasilanIbu === undefined) {
      const m = await this.prisma.penghasilanOrtu.findUnique({
        where: { id: data.penghasilanIbuId },
      });
      if (m) data.kodePenghasilanIbu = m.kodeOrdinal;
    }
    return data as T;
  }

  async create(dto: CreateStudentDto, user: CurrentUserPayload) {
    const nikHash = blindIndex(dto.nik);
    const trimmedNisn = dto.nisn?.trim() || null;
    const orConditions: any[] = [{ nikHash }];
    if (trimmedNisn) orConditions.push({ nisn: trimmedNisn });

    const existing = await this.prisma.student.findFirst({
      where: { OR: orConditions },
    });
    if (existing) throw new ConflictException("NISN/NIK siswa sudah terdaftar");

    const data = await this.syncOrdinalCodes(dto);
    const schoolId =
      user.role === "SEKOLAH" ? (user.schoolId ?? undefined) : data.schoolId;
    const created = await this.prisma.student.create({
      data: {
        ...encryptParentNiks(data),
        nisn: trimmedNisn,
        nik: encryptSensitive(dto.nik),
        nikHash,
        schoolId,
        tanggalLahir: data.tanggalLahir
          ? new Date(data.tanggalLahir)
          : undefined,
      } as any,
    });
    return withDecryptedNik(created);
  }

  private buildListWhere(query: FindStudentsQueryDto, user: CurrentUserPayload) {
    const trimmedSearch = query.search?.trim() || "";
    const isDoQuery = query.status === "PUTUS_SEKOLAH";
    const isNonDoQuery =
      query.excludeStatus === "PUTUS_SEKOLAH" || query.status === "AKTIF";

    // NIK sekarang terenkripsi (ciphertext acak per baris) — tidak bisa dicari
    // dengan `contains` di database. Kalau teks pencarian persis 16 digit angka,
    // dianggap pencarian NIK exact-match lewat blind index (nikHash); selain itu
    // NIK dilewati dari pencarian (nama & NISN tetap bisa dicari sebagian/contains).
    const searchIsExactNik = trimmedSearch ? /^\d{16}$/.test(trimmedSearch) : false;
    const where: any = trimmedSearch
      ? {
          OR: searchIsExactNik
            ? [{ nikHash: blindIndex(trimmedSearch) }, { nisn: trimmedSearch }]
            : [
                { nama: { contains: trimmedSearch, mode: "insensitive" as const } },
                { nisn: { contains: trimmedSearch, mode: "insensitive" as const } },
                // Hanya sertakan subquery student_ats_profiles ketika mencari data ATS/DO
                ...(!isNonDoQuery
                  ? [
                      {
                        atsProfile: {
                          namaSatuanPendidikan: {
                            contains: trimmedSearch,
                            mode: "insensitive" as const,
                          },
                        },
                      },
                    ]
                  : []),
              ],
        }
      : {};

    if (query.status) {
      where.status = query.status;
    } else if (query.excludeStatus) {
      where.status = { not: query.excludeStatus };
    }

    const atsFilter: Record<string, any> = {};
    if (query.kategoriAts && ["BPB", "LTM", "DO"].includes(query.kategoriAts)) {
      atsFilter.kategoriAts = query.kategoriAts;
    }
    if (query.desilDtsen) {
      const parsedDesil = Number(query.desilDtsen);
      if (Number.isInteger(parsedDesil) && parsedDesil >= 1 && parsedDesil <= 10) {
        atsFilter.desilDtsen = parsedDesil;
      }
    }
    if (Object.keys(atsFilter).length > 0) {
      where.atsProfile = { is: atsFilter };
    }

    if (user.role === "SEKOLAH" && user.schoolId) {
      where.schoolId = user.schoolId;
    }

    return { where, isDoQuery, isNonDoQuery };
  }

  async findAll(query: FindStudentsQueryDto, user: CurrentUserPayload) {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 100);
    const { where, isDoQuery, isNonDoQuery } = this.buildListWhere(query, user);

    // Hindari memuat 12 relasi MASTER_INCLUDE di endpoint list (Prisma mengeksekusi
    // 1 query terpisah per relasi include, sehingga memicu ~18 query ke pool per halaman).
    // Seluruh ID master skalar (agamaId, pendidikanAyahId, dst.) tetap otomatis ikut di row Student.
    const listInclude: Record<string, any> = {
      school: { select: { id: true, nama: true, jenjang: true, npsn: true } },
    };
    if (!isNonDoQuery) {
      listInclude.atsProfile = true;
      listInclude.alasanDoRiskFactor = {
        select: { id: true, kode: true, nama: true, kategori: true },
      };
      listInclude.referrals = {
        where: { origin: "DO_STUDENT" },
        orderBy: { createdAt: "desc" },
        take: 1,
        include: { opd: { select: { id: true, nama: true } } },
      };
    }
    if (!isDoQuery) {
      listInclude.predictions = {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          probabilitas: true,
          riskCategory: true,
          probDo: true,
          risikoDoLabel: true,
          alasanRisiko: true,
          modelDipakai: true,
          createdAt: true,
        },
      };
    }

    const [data, total] = await Promise.all([
      this.prisma.student.findMany({
        where,
        include: listInclude,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { nama: "asc" },
      }),
      this.prisma.student.count({ where }),
    ]);
    return { data: data.map(withDecryptedNik), meta: buildPaginationMeta(total, page, limit) };
  }

  async exportAll(query: FindStudentsQueryDto, user: CurrentUserPayload) {
    const { where, isDoQuery } = this.buildListWhere(query, user);
    // Ambil per batch 2.000 baris memakai keyset cursor (id) agar tidak melebihi
    // batas bind parameter PostgreSQL (32.767) saat Prisma memuat relasi school/predictions.
    const BATCH_SIZE = 2000;
    const rows: any[] = [];
    let lastId: number | undefined;

    while (true) {
      const batch = await this.prisma.student.findMany({
        where,
        ...(lastId !== undefined ? { cursor: { id: lastId }, skip: 1 } : {}),
        take: BATCH_SIZE,
        orderBy: { id: "asc" },
        select: {
          id: true,
          nisn: true,
          nama: true,
          kelas: true,
          status: true,
          school: { select: { id: true, nama: true } },
          ...(!isDoQuery
            ? {
                predictions: {
                  orderBy: { createdAt: "desc" },
                  take: 1,
                  select: {
                    probabilitas: true,
                    riskCategory: true,
                  },
                },
              }
            : {}),
        },
      });

      rows.push(...batch);
      if (batch.length < BATCH_SIZE) break;
      lastId = batch[batch.length - 1].id;
    }

    rows.sort((a, b) => (a.nama ?? "").localeCompare(b.nama ?? "", "id"));
    return rows;
  }

  // BOLA fix: sebelumnya findOne tidak menerima `user` sama sekali, sehingga siswa
  // manapun bisa diakses lewat ID meski bukan siswa sekolah sendiri (IDOR). Sekarang
  // user SEKOLAH hanya bisa mengakses siswa dari sekolahnya sendiri; role lain (yang
  // memang berwenang lintas-sekolah menurut Authorization Matrix) tetap bebas.
  async findOne(id: number, user: CurrentUserPayload) {
    const student = await this.prisma.student.findUnique({
      where: { id },
      include: {
        school: true,
        atsProfile: true,
        predictions: { orderBy: { createdAt: "desc" }, take: 5 },
        cases: { orderBy: { createdAt: "desc" } },
        ...MASTER_INCLUDE,
      },
    });
    if (!student) throw new NotFoundException("Siswa tidak ditemukan");
    if (
      user.role === "SEKOLAH" &&
      user.schoolId &&
      student.schoolId !== user.schoolId
    ) {
      // 404 (bukan 403) supaya tidak membocorkan keberadaan data siswa sekolah lain.
      throw new NotFoundException("Siswa tidak ditemukan");
    }
    return withDecryptedNik(student);
  }

  async update(id: number, dto: UpdateStudentDto, user: CurrentUserPayload) {
    const existingStudent = await this.findOne(id, user);
    const data = await this.syncOrdinalCodes(dto);
    // Cegah user SEKOLAH memindahkan siswa keluar dari sekolahnya sendiri via update.
    if (user.role === "SEKOLAH") delete (data as any).schoolId;

    if (!data.nisn) {
      delete (data as any).nisn;
    } else if (data.nisn !== existingStudent.nisn) {
      const conflict = await this.prisma.student.findFirst({
        where: { nisn: data.nisn, id: { not: id } },
      });
      if (conflict) {
        throw new ConflictException("NISN siswa sudah terdaftar");
      }
    }

    let nikUpdate: { nik?: string; nikHash?: string } = {};
    if (data.nik) {
      const nikHash = blindIndex(data.nik);
      if (data.nik !== existingStudent.nik) {
        const conflict = await this.prisma.student.findFirst({
          where: { nikHash, id: { not: id } },
        });
        if (conflict) {
          throw new ConflictException("NIK siswa sudah terdaftar");
        }
      }
      nikUpdate = {
        nik: encryptSensitive(data.nik),
        nikHash,
      };
    }
    delete (data as any).nik;
    if (user.role === "SEKOLAH") {
      delete (data as any).schoolId;
    }

    const updated = await this.prisma.student.update({
      where: { id },
      data: {
        ...encryptParentNiks(data),
        ...nikUpdate,
        tanggalLahir: data.tanggalLahir
          ? new Date(data.tanggalLahir)
          : data.tanggalLahir === null
          ? null
          : undefined,
      } as any,
    });
    return withDecryptedNik(updated);
  }

  async remove(id: number, user: CurrentUserPayload) {
    await this.findOne(id, user);

    const caseCount = await this.prisma.case.count({
      where: { studentId: id },
    });
    if (caseCount > 0) {
      throw new BadRequestException(
        "Siswa tidak dapat dihapus karena memiliki riwayat penanganan kasus (Case). Anda dapat mengubah statusnya menjadi PINDAH atau LULUS.",
      );
    }

    return this.prisma.$transaction(async (tx) => {
      // Hapus referral langsung siswa jika ada (origin=DO_STUDENT)
      await tx.referral.deleteMany({ where: { studentId: id } });

      // Ambil & hapus prediction milik siswa beserta faktor risikonya
      const predictions = await tx.prediction.findMany({
        where: { studentId: id },
        select: { id: true },
      });
      const predictionIds = predictions.map((p) => p.id);
      if (predictionIds.length > 0) {
        await tx.predictionRiskFactor.deleteMany({
          where: { predictionId: { in: predictionIds } },
        });
        await tx.prediction.deleteMany({
          where: { id: { in: predictionIds } },
        });
      }

      // Hapus data siswa secara permanen
      return tx.student.delete({
        where: { id },
      });
    });
  }
}
