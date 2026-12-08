import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { Prisma, UserRole } from "@prisma/client";
import { CurrentUserPayload } from "../auth/current-user.decorator";
import { PredictionEngineService } from "./prediction-engine.service";
import { MlClientService, MlFeatures } from "./ml-client.service";
import { SimulatePredictionDto } from "./dto/prediction.dto";
import { PaginationDto, buildPaginationMeta } from "../common/pagination.dto";
import { BulkPredictionResultDto } from "./dto/bulk-prediction-result.dto";

@Injectable()
export class PredictionService {
  constructor(
    private prisma: PrismaService,
    private engine: PredictionEngineService,
    private mlClient: MlClientService,
  ) {}

  /**
   * Builds the ML feature payload for a student, using explicit overrides from the
   * request (dto) first, falling back to stored Student/School data
   * (docs/CODEBOOK.md, repo ewsDropOut).
   */
  private buildFeatures(
    student: any,
    dto?: Partial<SimulatePredictionDto>,
  ): MlFeatures {
    const school = student.school;
    return {
      nisn: student.nisn ?? undefined,
      jk_bin:
        student.jenisKelamin === "L" ? 1 : student.jenisKelamin === "P" ? 0 : 1,
      num: dto?.num ?? student.numerasi ?? null,
      kode_pendidikan_ayah:
        dto?.kodePendidikanAyah ?? student.kodePendidikanAyah ?? null,
      kode_pendidikan_ibu:
        dto?.kodePendidikanIbu ?? student.kodePendidikanIbu ?? null,
      kode_penghasilan_ayah:
        dto?.kodePenghasilanAyah ?? student.kodePenghasilanAyah ?? null,
      kode_penghasilan_ibu:
        dto?.kodePenghasilanIbu ?? student.kodePenghasilanIbu ?? null,
      // Hanya 4 indikator sulingjar yang dipakai model ML final (lihat
      // ews-ml-service/models/*_spec.json). Override dari request (simulasi/batch)
      // diprioritaskan, lalu fallback ke data mutu sekolah yang tersimpan.
      sulingjar: {
        kesiapsiagaan_bencana:
          dto?.sulingjarD18 ?? school?.sulingjarKesiapsiagaanBencana ?? null,
        kualitas_pembelajaran:
          dto?.sulingjarD1 ?? school?.sulingjarKualitasPembelajaran ?? null,
        refleksi_guru:
          dto?.sulingjarD2 ?? school?.sulingjarRefleksiGuru ?? null,
        iklim_kesetaraan_gender:
          dto?.sulingjarD6 ?? school?.sulingjarIklimKesetaraanGender ?? null,
      },
    };
  }

  private bandToRiskCategory(
    band: string | null,
  ): "RENDAH" | "SEDANG" | "TINGGI" {
    if (band === "TINGGI" || band === "SEDANG" || band === "RENDAH")
      return band;
    return "RENDAH";
  }

  // "2. Klasifikasi Risiko" — single-student prediction (Simulasi Prediksi).
  // Tries the real ML model (ews-ml-service) first; falls back to the rule-based
  // placeholder engine only if the ML service is not configured/unreachable.
  async simulate(dto: SimulatePredictionDto, user: CurrentUserPayload) {
    // BOLA fix (sama seperti findAll/findByStudent): tanpa scoping ini, akun SEKOLAH
    // mana pun bisa menjalankan prediksi ML untuk siswa sekolah lain hanya dengan
    // menebak/tahu studentId-nya.
    const studentWhere = await this.studentWhereForUser(user);
    const student = await this.prisma.student.findFirst({
      where: { id: dto.studentId, ...studentWhere },
      include: { school: true },
    });
    // 404 (bukan 403): tidak membocorkan keberadaan siswa di luar wewenang requester.
    if (!student) throw new NotFoundException("Siswa tidak ditemukan");

    const features = this.buildFeatures(student, dto);
    const mlResult = await this.mlClient.predict(features);

    let probabilitas: number;
    let riskCategory: "RENDAH" | "SEDANG" | "TINGGI";
    let probDo: number | null = null;
    let risikoDoLabel: string | null = null;
    let alasanRisiko: string[] = [];
    let modelDipakai: string | null = null;

    if (mlResult) {
      if (mlResult.risiko_do === "Data Tidak Lengkap") {
        const missingList = mlResult.alasan_risiko?.length
          ? ` Kolom yang masih kosong: ${mlResult.alasan_risiko.join(", ")}.`
          : "";
        throw new BadRequestException(
          `Data siswa belum lengkap untuk model "${mlResult.model_dipakai}".${missingList} Lengkapi data akademik/keluarga siswa (atau data mutu sekolah) terlebih dahulu, lalu coba lagi.`,
        );
      }
      probDo = mlResult.prob_do;
      risikoDoLabel = mlResult.risiko_do;
      alasanRisiko = mlResult.alasan_risiko;
      modelDipakai = mlResult.model_dipakai;
      riskCategory = this.bandToRiskCategory(mlResult.risk_band);
      probabilitas = Math.round((mlResult.prob_do ?? 0) * 10000) / 100; // 0-100, 2 desimal
    } else {
      // Fallback: ews-ml-service belum dikonfigurasi/tidak bisa diakses.
      const fallback = this.engine.score({
        num: features.num,
        kodePendidikanAyah: features.kode_pendidikan_ayah,
        kodePendidikanIbu: features.kode_pendidikan_ibu,
        kodePenghasilanAyah: features.kode_penghasilan_ayah,
        kodePenghasilanIbu: features.kode_penghasilan_ibu,
      });
      probabilitas = fallback.probabilitas;
      riskCategory = fallback.riskCategory;
      modelDipakai = "fallback-rule-based";
    }

    return this.prisma.prediction.create({
      data: {
        studentId: student.id,
        probabilitas,
        riskCategory: riskCategory as any,
        probDo,
        risikoDoLabel,
        alasanRisiko,
        modelDipakai,
        source: "MANUAL",
        uploadedById: user.userId,
        riskFactors: dto.riskFactorIds
          ? {
              create: dto.riskFactorIds.map((riskFactorId) => ({
                riskFactorId,
              })),
            }
          : undefined,
      },
      include: {
        riskFactors: { include: { riskFactor: true } },
        student: true,
      },
    });
  }

  // Batch upload: dipakai untuk memproses banyak siswa sekaligus (mis. hasil ASPD tahunan).
  // `rows` minimal berisi { nisn } (bukan studentId internal — sekolah tidak punya ID
  // database kita, tapi selalu punya NISN), boleh menambahkan override fitur per baris.
  async bulkCreate(
    rows: Array<
      { nisn: string } & Partial<Omit<SimulatePredictionDto, "studentId">>
    >,
    user: CurrentUserPayload,
    datasetBatch: string,
  ) {
    // BOLA fix (sama seperti simulate()): tanpa scoping ini, akun SEKOLAH bisa
    // batch-predict siswa sekolah lain hanya dengan tahu NISN-nya.
    const studentWhere = await this.studentWhereForUser(user);
    const results: BulkPredictionResultDto[] = [];
    for (const row of rows) {
      const student = await this.prisma.student.findFirst({
        where: { nisn: row.nisn, ...studentWhere },
        include: { school: true },
      });

      if (!student) {
        results.push({
          nisn: row.nisn,
          success: false,
          error: "Siswa dengan NISN ini tidak ditemukan",
        });
        continue;
      }

      const features = this.buildFeatures(student, row);
      const mlResult = await this.mlClient.predict(features);

      let probabilitas: number;
      let riskCategory: "RENDAH" | "SEDANG" | "TINGGI";
      let probDo: number | null = null;
      let risikoDoLabel: string | null = null;
      let alasanRisiko: string[] = [];
      let modelDipakai: string | null = null;

      if (mlResult) {
        if (mlResult.risiko_do === "Data Tidak Lengkap") {
          const missingList = mlResult.alasan_risiko?.length
            ? `: ${mlResult.alasan_risiko.join(", ")}`
            : "";
          results.push({
            nisn: student.nisn ?? row.nisn,
            studentId: student.id,
            success: false,
            error: `Data Tidak Lengkap untuk model "${mlResult.model_dipakai}"${missingList}`,
          });
          continue;
        }

        probDo = mlResult.prob_do;
        risikoDoLabel = mlResult.risiko_do;
        alasanRisiko = mlResult.alasan_risiko;
        modelDipakai = mlResult.model_dipakai;
        riskCategory = this.bandToRiskCategory(mlResult.risk_band);
        probabilitas = Math.round((mlResult.prob_do ?? 0) * 10000) / 100;
      } else {
        const fallback = this.engine.score({
          num: features.num,
          kodePendidikanAyah: features.kode_pendidikan_ayah,
          kodePendidikanIbu: features.kode_pendidikan_ibu,
          kodePenghasilanAyah: features.kode_penghasilan_ayah,
          kodePenghasilanIbu: features.kode_penghasilan_ibu,
        });

        probabilitas = fallback.probabilitas;
        riskCategory = fallback.riskCategory;
        modelDipakai = "fallback-rule-based";
      }

      const prediction = await this.prisma.prediction.create({
        data: {
          studentId: student.id,
          probabilitas,
          riskCategory: riskCategory as any,
          probDo,
          risikoDoLabel,
          alasanRisiko,
          modelDipakai,
          source: "ML_BATCH",
          datasetBatch,
          uploadedById: user.userId,
        },
      });

      results.push({
        nisn: student.nisn ?? row.nisn,
        studentId: student.id,
        success: true,
        predictionId: prediction.id,
        probabilitas: prediction.probabilitas,
        riskCategory: prediction.riskCategory,
        modelDipakai: prediction.modelDipakai,
      });
    }

    return {
      processed: results.length,
      success: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
      results,
    };
  }

  // BOLA fix: findAll/findActionable/findByStudent sebelumnya sama sekali tidak
  // menerima `user` — siapa pun yang login (mis. akun SEKOLAH lain) bisa melihat
  // skor & alasan risiko ML seluruh siswa se-kabupaten. Helper ini dipakai ketiganya
  // agar konsisten dengan scoping di modul lain (students/cases).
  private async studentWhereForUser(user: CurrentUserPayload): Promise<any> {
    if (user.role === UserRole.SEKOLAH) {
      return user.schoolId ? { schoolId: user.schoolId } : { id: -1 };
    }
    if (user.role === UserRole.KAPANEWON) {
      if (!user.wilayahId) return { id: -1 };
      const wilayah = await this.prisma.wilayah.findUnique({
        where: { id: user.wilayahId },
      });
      if (!wilayah) return { id: -1 };
      const schools = await this.prisma.school.findMany({
        where: { kapanewon: wilayah.kapanewon },
        select: { id: true },
      });
      return { schoolId: { in: schools.map((s) => s.id) } };
    }
    // ADMIN & DINAS_PENDIDIKAN: akses penuh (oversight lintas-wilayah).
    return {};
  }

  async findAll(
    query: PaginationDto & { riskCategory?: string },
    user: CurrentUserPayload,
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: any = { student: await this.studentWhereForUser(user) };
    if (query.riskCategory) where.riskCategory = query.riskCategory;

    const [data, total] = await Promise.all([
      this.prisma.prediction.findMany({
        where,
        include: {
          student: { include: { school: true } },
          riskFactors: { include: { riskFactor: true } },
        },
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.prediction.count({ where }),
    ]);
    return { data, meta: buildPaginationMeta(total, page, limit) };
  }

  async findByStudent(studentId: number, user: CurrentUserPayload) {
    const studentWhere = await this.studentWhereForUser(user);
    const student = await this.prisma.student.findFirst({
      where: { id: studentId, ...studentWhere },
      select: { id: true },
    });
    // 404 (bukan 403): tidak membocorkan keberadaan siswa di luar wewenang requester.
    if (!student) throw new NotFoundException("Siswa tidak ditemukan");

    return this.prisma.prediction.findMany({
      where: { studentId },
      orderBy: { createdAt: "desc" },
      include: { riskFactors: { include: { riskFactor: true } } },
    });
  }

  // Latest prediction per student that is SEDANG/TINGGI and does not yet have a Case —
  // this is what a Sekolah dashboard would show as "perlu ditindaklanjuti".
  // Dioptimasi dengan SQL DISTINCT ON + LIMIT 50 agar tidak memuat puluhan ribu baris ke memori.
  async findActionableRisks(user: CurrentUserPayload) {
    let scopeCondition = Prisma.sql`TRUE`;
    if (user.role === UserRole.SEKOLAH) {
      if (!user.schoolId) return [];
      scopeCondition = Prisma.sql`s."schoolId" = ${user.schoolId}`;
    } else if (user.role === UserRole.KAPANEWON) {
      if (!user.wilayahId) return [];
      const wilayah = await this.prisma.wilayah.findUnique({
        where: { id: user.wilayahId },
      });
      if (!wilayah) return [];
      scopeCondition = Prisma.sql`s."schoolId" IN (SELECT "id" FROM "schools" WHERE "kapanewon" = ${wilayah.kapanewon})`;
    }

    const topIds = await this.prisma.$queryRaw<{ id: number }[]>`
      WITH latest AS (
        SELECT DISTINCT ON (p."studentId")
          p."id", p."studentId", p."probabilitas", p."riskCategory"
        FROM "predictions" p
        JOIN "students" s ON s."id" = p."studentId"
        WHERE s."status" = 'AKTIF' AND ${scopeCondition}
        ORDER BY p."studentId", p."createdAt" DESC
      )
      SELECT l."id"
      FROM latest l
      WHERE l."riskCategory" IN ('SEDANG', 'TINGGI')
        AND NOT EXISTS (
          SELECT 1 FROM "cases" c
          WHERE c."studentId" = l."studentId"
            AND c."status" NOT IN ('SELESAI_PENCEGAHAN', 'CLOSED_CASE')
        )
      ORDER BY l."probabilitas" DESC
      LIMIT 50
    `;
    if (!topIds.length) return [];

    return this.prisma.prediction.findMany({
      where: { id: { in: topIds.map((r) => r.id) } },
      orderBy: { probabilitas: "desc" },
      include: {
        student: {
          select: {
            id: true,
            nama: true,
            nisn: true,
            kelas: true,
            schoolId: true,
            school: { select: { id: true, nama: true, npsn: true, kapanewon: true } },
          },
        },
      },
    });
  }
}
