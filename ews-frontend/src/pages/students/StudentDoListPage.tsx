import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { UserX, Search, Loader2, Send, Eye } from "lucide-react";

import DashboardLayout from "../../layouts/DashboardLayout";
import Modal from "../../components/ui/Modal";
import Pagination from "../../components/ui/Pagination";
import EmptyState from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/Alert";
import { AssignmentStatusBadge, RiskBadge } from "../../components/ui/Badge";
import { apiErrorMessage } from "../../lib/api";
import { useToast } from "../../context/ToastContext";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import { getStudents } from "../../services/students.service";
import { createDoStudentReferral } from "../../services/referral.service";
import { opdApi, riskFactorsApi } from "../../services/master.service";
import type { KategoriAts, RiskCategory, Student } from "../../types/api";
import { KATEGORI_ATS_LABEL, RISK_LABEL } from "../../types/api";

const KATEGORI_BADGE_STYLE: Record<KategoriAts, string> = {
  BPB: "bg-amber-50 text-amber-700 border border-amber-200",
  LTM: "bg-indigo-50 text-indigo-700 border border-indigo-200",
  DO: "bg-rose-50 text-rose-700 border border-rose-200",
};

function formatDateId(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function DetailRow({
  label,
  value,
}: {
  label: string;
  value?: string | number | null;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
        {label}
      </span>
      <span className="text-sm text-slate-800 break-words">
        {value !== undefined && value !== null && String(value).trim() !== ""
          ? String(value)
          : "-"}
      </span>
    </div>
  );
}

export default function StudentDoListPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 300);
  const [kategoriAts, setKategoriAts] = useState<string>("");
  const [desilDtsen, setDesilDtsen] = useState<string>("");
  const [detailTarget, setDetailTarget] = useState<Student | null>(null);
  const [target, setTarget] = useState<Student | null>(null);
  const [form, setForm] = useState<{
    opdId: string;
    riskFactorId: string;
    tingkatRisiko: RiskCategory | "";
    catatan: string;
  }>({
    opdId: "",
    riskFactorId: "",
    tingkatRisiko: "",
    catatan: "",
  });
  const [formError, setFormError] = useState("");

  const { data, isLoading, isError } = useQuery({
    queryKey: ["students-do", page, debouncedSearch, kategoriAts, desilDtsen],
    queryFn: () =>
      getStudents({
        page,
        limit: 10,
        search: debouncedSearch,
        status: "PUTUS_SEKOLAH",
        ...(kategoriAts ? { kategoriAts } : {}),
        ...(desilDtsen ? { desilDtsen } : {}),
      }),
    placeholderData: (prev) => prev,
  });

  const { data: opdData } = useQuery({
    queryKey: ["master-opd-options"],
    queryFn: () => opdApi.list({ limit: 200 }),
  });
  const { data: riskFactorData } = useQuery({
    queryKey: ["master-risk-factor-options"],
    queryFn: () => riskFactorsApi.list({ limit: 200 }),
  });

  const openReferral = (student: Student) => {
    setTarget(student);
    setForm({
      opdId: "",
      riskFactorId: student.alasanDoRiskFactor?.id
        ? String(student.alasanDoRiskFactor.id)
        : "",
      tingkatRisiko: "",
      catatan: "",
    });
    setFormError("");
  };

  const referralMutation = useMutation({
    mutationFn: async () => {
      if (!target) return;
      if (!form.opdId || !form.tingkatRisiko) {
        throw new Error("OPD tujuan dan tingkat risiko wajib diisi");
      }
      return createDoStudentReferral(target.id, {
        opdId: Number(form.opdId),
        tingkatRisiko: form.tingkatRisiko as RiskCategory,
        riskFactorId: form.riskFactorId ? Number(form.riskFactorId) : undefined,
        catatan: form.catatan || undefined,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["students-do"] });
      setTarget(null);
      toast.success("Rujukan siswa DO berhasil dikirim!", "Sukses");
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Gagal membuat rujukan");
      setFormError(msg);
      toast.error(msg, "Gagal");
    },
  });

  const rows = data?.data ?? [];
  const meta = data?.meta;
  const opdOptions = opdData?.data ?? [];
  const riskFactorOptions = riskFactorData?.data ?? [];

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3 justify-between">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search
                  size={16}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Cari nama / NISN / NIK / sekolah..."
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>

              <select
                value={kategoriAts}
                onChange={(e) => {
                  setKategoriAts(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter Kategori ATS"
                className="px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                <option value="">Semua Kategori ATS</option>
                <option value="BPB">BPB (Belum Pernah Bersekolah)</option>
                <option value="LTM">LTM (Lulus Tidak Melanjutkan)</option>
                <option value="DO">DO (Putus Sekolah)</option>
              </select>

              <select
                value={desilDtsen}
                onChange={(e) => {
                  setDesilDtsen(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter Desil DTSEN"
                className="px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                <option value="">Semua Desil DTSEN</option>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((d) => (
                  <option key={d} value={String(d)}>
                    Desil {d}
                  </option>
                ))}
              </select>
            </div>

            {meta && (
              <span className="text-xs font-medium text-slate-500 bg-slate-100 px-3 py-1.5 rounded-full whitespace-nowrap">
                Total: {meta.total.toLocaleString("id-ID")} anak
              </span>
            )}
          </div>

          {isLoading ? (
            <div className="flex items-center justify-center py-16 text-slate-400 gap-2">
              <Loader2 className="animate-spin" size={20} /> Memuat data...
            </div>
          ) : isError ? (
            <div className="p-6">
              <ErrorAlert message="Gagal memuat data dari server. Pastikan backend berjalan." />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              icon={UserX}
              title="Belum ada siswa Putus Sekolah"
              description="Siswa berstatus Putus Sekolah / ATS sesuai filter akan muncul di sini."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-100">
                    <th className="px-5 py-3 font-medium">NISN</th>
                    <th className="px-5 py-3 font-medium">Nama</th>
                    <th className="px-5 py-3 font-medium">Kategori / Desil</th>
                    <th className="px-5 py-3 font-medium">Sekolah Asal</th>
                    <th className="px-5 py-3 font-medium">
                      Alasan / Riwayat Verif
                    </th>
                    <th className="px-5 py-3 font-medium">
                      Rujukan DO Terakhir
                    </th>
                    <th className="px-5 py-3 font-medium text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const latestReferral = r.referrals?.[0];
                    const ats = r.atsProfile;
                    const schoolName =
                      r.school?.nama || ats?.namaSatuanPendidikan || null;
                    const jenjang =
                      r.school?.jenjang || ats?.jenjangTerakhir || null;
                    const lokasi = [r.desaKelurahan, r.kecamatan]
                      .filter(Boolean)
                      .join(", ");
                    const primaryReason =
                      r.alasanDoRiskFactor?.nama ||
                      ats?.riwayatKeterangan ||
                      null;
                    const secondaryReason =
                      r.alasanDoKeterangan || ats?.riwayatCatatan || null;

                    return (
                      <tr
                        key={r.id}
                        className="border-b border-slate-50 hover:bg-slate-50/60"
                      >
                        <td className="px-5 py-3.5 font-mono text-xs text-slate-500 whitespace-nowrap">
                          {r.nisn || "-"}
                        </td>
                        <td className="px-5 py-3.5">
                          <p className="font-medium text-slate-800 uppercase">
                            {r.nama}
                          </p>
                          {lokasi && (
                            <p className="text-xs text-slate-400">{lokasi}</p>
                          )}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {ats?.kategoriAts ? (
                              <span
                                title={KATEGORI_ATS_LABEL[ats.kategoriAts]}
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${KATEGORI_BADGE_STYLE[ats.kategoriAts]}`}
                              >
                                {ats.kategoriAts}
                              </span>
                            ) : (
                              <span className="text-xs text-slate-400">-</span>
                            )}
                            {ats?.desilDtsen != null && (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                  ats.desilDtsen <= 3
                                    ? "bg-red-50 text-red-700 border border-red-200"
                                    : "bg-slate-100 text-slate-600"
                                }`}
                              >
                                Desil {ats.desilDtsen}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-5 py-3.5">
                          {schoolName ? (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="uppercase text-slate-700 text-xs font-medium">
                                {schoolName}
                              </span>
                              {jenjang && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                                  {jenjang}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">-</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 max-w-[240px]">
                          {primaryReason || secondaryReason ? (
                            <div>
                              {primaryReason && (
                                <p className="text-xs font-medium text-slate-700">
                                  {primaryReason}
                                </p>
                              )}
                              {secondaryReason &&
                                secondaryReason !== primaryReason && (
                                  <p className="text-xs text-slate-400 line-clamp-2">
                                    {secondaryReason}
                                  </p>
                                )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">-</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5">
                          {latestReferral ? (
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs text-slate-600 uppercase">
                                {latestReferral.opd?.nama}
                              </span>
                              <RiskBadge value={latestReferral.tingkatRisiko} />
                              <AssignmentStatusBadge
                                value={latestReferral.status}
                              />
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">
                              Belum dirujuk
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailTarget(r)}
                              title="Lihat Detail Profil ATS"
                              className="inline-flex items-center gap-1 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold px-2.5 py-2 rounded-xl transition"
                            >
                              <Eye size={14} />
                              Detail
                            </button>
                            <button
                              type="button"
                              onClick={() => openReferral(r)}
                              className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-3 py-2 rounded-xl transition"
                            >
                              <Send size={14} />
                              Rujuk
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {meta && (
            <Pagination
              page={meta.page}
              totalPages={meta.totalPages}
              onChange={setPage}
            />
          )}
        </div>
      </div>

      {/* Modal Detail Profil ATS */}
      <Modal
        open={!!detailTarget}
        onClose={() => setDetailTarget(null)}
        title={`Detail Data ATS — ${detailTarget?.nama ?? ""}`}
      >
        {detailTarget && (
          <div className="space-y-5 max-h-[75vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-2 gap-3.5 bg-slate-50 rounded-2xl p-4">
              <DetailRow label="NIK" value={detailTarget.nik} />
              <DetailRow label="NISN" value={detailTarget.nisn} />
              <DetailRow
                label="Tempat / Tgl Lahir"
                value={[
                  detailTarget.tempatLahir,
                  detailTarget.tanggalLahir
                    ? formatDateId(detailTarget.tanggalLahir)
                    : null,
                ]
                  .filter(Boolean)
                  .join(", ")}
              />
              <DetailRow
                label="Jenis Kelamin"
                value={
                  detailTarget.jenisKelamin === "L"
                    ? "Laki-laki"
                    : detailTarget.jenisKelamin === "P"
                      ? "Perempuan"
                      : detailTarget.jenisKelamin
                }
              />
              <DetailRow
                label="Nama Ibu Kandung"
                value={detailTarget.namaIbu || detailTarget.namaOrtu}
              />
              <DetailRow label="Nama Ayah" value={detailTarget.namaAyah} />
              <div className="col-span-2">
                <DetailRow
                  label="Alamat / Wilayah"
                  value={
                    [
                      detailTarget.alamatJalan || detailTarget.alamat,
                      detailTarget.desaKelurahan,
                      detailTarget.kecamatan
                        ? `Kec. ${detailTarget.kecamatan}`
                        : null,
                      detailTarget.kabupaten
                        ? `Kab. ${detailTarget.kabupaten}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(", ") || detailTarget.alamat
                  }
                />
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                Profil & Klasifikasi ATS
              </h4>
              <div className="grid grid-cols-2 gap-3.5 border border-slate-200 rounded-2xl p-4">
                <DetailRow
                  label="Kategori ATS"
                  value={
                    detailTarget.atsProfile?.kategoriAts
                      ? KATEGORI_ATS_LABEL[detailTarget.atsProfile.kategoriAts]
                      : null
                  }
                />
                <DetailRow
                  label="Desil DTSEN"
                  value={
                    detailTarget.atsProfile?.desilDtsen != null
                      ? `Desil ${detailTarget.atsProfile.desilDtsen}`
                      : null
                  }
                />
                <DetailRow
                  label="Status Verifikasi"
                  value={detailTarget.atsProfile?.statusVerifikasi}
                />
                <DetailRow
                  label="Usia Cut-Off"
                  value={detailTarget.atsProfile?.usiaCutOff}
                />
                <DetailRow
                  label="Satuan Pendidikan Asal"
                  value={
                    detailTarget.school?.nama ||
                    detailTarget.atsProfile?.namaSatuanPendidikan
                  }
                />
                <DetailRow
                  label="Jenjang / Kelas / NPSN"
                  value={[
                    detailTarget.school?.jenjang ||
                      detailTarget.atsProfile?.jenjangTerakhir,
                    detailTarget.kelas ? `Kelas ${detailTarget.kelas}` : null,
                    detailTarget.school?.npsn ||
                      detailTarget.atsProfile?.npsnAsal,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                />
                <DetailRow
                  label="Sumber Data Pendidikan"
                  value={detailTarget.atsProfile?.sumberDataPendidikan}
                />
                <DetailRow
                  label="Terakhir Bersekolah"
                  value={detailTarget.atsProfile?.terakhirBersekolah}
                />
                <DetailRow
                  label="Kondisi Sekarang"
                  value={detailTarget.atsProfile?.kondisiSekarang}
                />
                <DetailRow
                  label="Arahan Jalur"
                  value={
                    [
                      detailTarget.atsProfile?.arahanJalur,
                      detailTarget.atsProfile?.keteranganArahan,
                    ]
                      .filter(Boolean)
                      .join(" — ")
                  }
                />
                <DetailRow
                  label="Hasil Verifikasi Lapangan"
                  value={detailTarget.atsProfile?.hasilVerifikasiLapangan}
                />
                <DetailRow
                  label="ID ATS"
                  value={detailTarget.atsProfile?.atsId}
                />
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                Riwayat Verifikasi & Alasan
              </h4>
              <div className="grid grid-cols-2 gap-3.5 border border-slate-200 rounded-2xl p-4">
                <DetailRow
                  label="Status Masalah"
                  value={detailTarget.atsProfile?.riwayatStatusMasalah}
                />
                <DetailRow
                  label="Tanggal Verifikasi"
                  value={formatDateId(detailTarget.atsProfile?.riwayatTanggal)}
                />
                <div className="col-span-2">
                  <DetailRow
                    label="Faktor Risiko / Keterangan"
                    value={
                      detailTarget.atsProfile?.riwayatKeterangan ||
                      detailTarget.alasanDoRiskFactor?.nama
                    }
                  />
                </div>
                <div className="col-span-2">
                  <DetailRow
                    label="Catatan"
                    value={
                      detailTarget.atsProfile?.riwayatCatatan ||
                      detailTarget.alasanDoKeterangan
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Rujuk ke OPD */}
      <Modal
        open={!!target}
        onClose={() => setTarget(null)}
        title={`Rujuk ${target?.nama ?? "Siswa"} ke OPD`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            referralMutation.mutate();
          }}
          className="space-y-4"
        >
          <ErrorAlert message={formError} />
          <p className="text-xs text-slate-500 bg-slate-50 rounded-2xl px-4 py-3">
            Rujukan ini berlaku langsung untuk siswa berstatus Putus Sekolah
            (DO) / ATS, tanpa melalui alur Kasus. OPD tujuan akan menerima
            notifikasi dan dapat melakukan verifikasi, intervensi, serta
            mencatat progres penanganan.
          </p>
          <div>
            <label className="text-sm font-medium text-slate-700 mb-1.5 block">
              OPD Tujuan <span className="text-red-500">*</span>
            </label>
            <select
              required
              value={form.opdId}
              onChange={(e) => setForm({ ...form, opdId: e.target.value })}
              className="w-full px-4 py-2.5 rounded-2xl border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <option value="">Pilih OPD</option>
              {opdOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.nama.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm font-medium text-slate-700 mb-1.5 block">
              Tingkat Risiko <span className="text-red-500">*</span>
            </label>
            <select
              required
              value={form.tingkatRisiko}
              onChange={(e) =>
                setForm({
                  ...form,
                  tingkatRisiko: e.target.value as RiskCategory,
                })
              }
              className="w-full px-4 py-2.5 rounded-2xl border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <option value="">Pilih Tingkat Risiko</option>
              {Object.entries(RISK_LABEL).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm font-medium text-slate-700 mb-1.5 block">
              Faktor Risiko
            </label>
            <select
              value={form.riskFactorId}
              onChange={(e) =>
                setForm({ ...form, riskFactorId: e.target.value })
              }
              className="w-full px-4 py-2.5 rounded-2xl border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <option value="">Pilih Faktor Risiko (opsional)</option>
              {riskFactorOptions.map((rf) => (
                <option key={rf.id} value={rf.id}>
                  {rf.nama}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm font-medium text-slate-700 mb-1.5 block">
              Catatan
            </label>
            <textarea
              value={form.catatan}
              onChange={(e) => setForm({ ...form, catatan: e.target.value })}
              rows={3}
              placeholder="Catatan tambahan untuk OPD (opsional)"
              className="w-full px-4 py-2.5 rounded-2xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>
          <button
            type="submit"
            disabled={referralMutation.isPending}
            className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 rounded-2xl transition disabled:opacity-60"
          >
            {referralMutation.isPending ? "Mengirim..." : "Kirim Rujukan"}
          </button>
        </form>
      </Modal>
    </DashboardLayout>
  );
}
