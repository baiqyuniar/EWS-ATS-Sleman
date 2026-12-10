import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import MasterCrudPage from "../../components/master/MasterCrudPage";
import ResetPasswordModal from "../../components/auth/ResetPasswordModal";
import { schoolsApi, opdApi, wilayahApi } from "../../services/master.service";
import {
  getUsers,
  createUser,
  updateUser,
  deleteUser,
} from "../../services/users.service";
import type { AppUser } from "../../types/api";
import { ROLE_LABEL } from "../../types/api";

export default function UsersPage() {
  const qc = useQueryClient();
  const [resetTarget, setResetTarget] = useState<AppUser | null>(null);

  const { data: schoolData } = useQuery({
    queryKey: ["master-school-options"],
    queryFn: () => schoolsApi.list({ limit: 5000 }),
  });
  const { data: opdData } = useQuery({
    queryKey: ["master-opd-options"],
    queryFn: () => opdApi.list({ limit: 100 }),
  });
  const { data: wilayahData } = useQuery({
    queryKey: ["master-wilayah-options"],
    // Ambil seluruh data wilayah (bukan hanya 200 baris pertama) agar kapanewon
    // yang baru ditambahkan di Mastering Wilayah ikut muncul di dropdown.
    queryFn: () => wilayahApi.list({ limit: 10000 }),
    refetchOnMount: "always",
  });

  const schoolOptions = (schoolData?.data ?? []).map((s) => ({
    value: s.id,
    label: s.nama.toUpperCase(),
  }));
  const opdOptions = (opdData?.data ?? []).map((o) => ({
    value: o.id,
    label: o.nama.toUpperCase(),
  }));
  // Tabel wilayah berisi satu baris per kalurahan, sehingga satu kapanewon bisa
  // muncul berkali-kali. Tampilkan satu opsi per kapanewon (id terkecil sebagai
  // perwakilan); baris lain disembunyikan namun tetap dikenali saat mengedit user
  // yang sudah terhubung ke id tersebut. Akses peran Kapanewon di backend memakai
  // nama kapanewon, jadi id mana pun dari kapanewon yang sama setara.
  const wilayahOptions = (() => {
    const rows = [...(wilayahData?.data ?? [])].sort((a, b) => a.id - b.id);
    const seen = new Set<string>();
    const opts = rows.map((w) => {
      const label = (w.kapanewon ?? "").trim();
      const key = label.toLowerCase();
      const hidden = seen.has(key);
      seen.add(key);
      return { value: w.id, label, hidden };
    });
    return opts.sort((a, b) => a.label.localeCompare(b.label, "id"));
  })();
  const roleOptions = Object.entries(ROLE_LABEL).map(([value, label]) => ({
    value,
    label,
  }));

  return (
    <>
      <MasterCrudPage<AppUser>
      queryKey="master-users"
      api={{
        list: getUsers,
        create: createUser,
        update: updateUser,
        remove: deleteUser,
      }}
      searchPlaceholder="Cari nama / email..."
      itemLabel={(r) => r.name}
      emptyValue={{ role: "SEKOLAH" }}
      columns={[
        {
          header: "Nama",
          render: (r) => (
            <span className="font-medium text-slate-800">{r.name}</span>
          ),
        },
        { header: "Email", render: (r) => r.email },
        {
          header: "Peran",
          render: (r) => (
            <span className="text-xs font-semibold bg-blue-50 text-blue-700 px-2.5 py-1 rounded-full">
              {ROLE_LABEL[r.role]}
            </span>
          ),
        },
        {
          header: "Status",
          render: (r) => (
            <span
              className={`text-xs font-semibold ${r.active ? "text-green-600" : "text-slate-400"}`}
            >
              {r.active ? "Aktif" : "Nonaktif"}
            </span>
          ),
        },
      ]}
      fields={[
        { name: "name", label: "Nama Lengkap", required: true },
        {
          name: "email",
          label: "Email",
          required: true,
          placeholder: "nama@sleman.go.id",
        },
        {
          name: "password",
          label: "Password",
          placeholder: "Minimal 10 karakter (huruf besar, kecil, & angka)",
          helpText:
            "Wajib diisi saat membuat user baru (minimal 10 karakter dengan huruf besar, huruf kecil, dan angka). Saat mengubah data, kosongkan jika tidak ingin mengubah password.",
        },
        {
          name: "role",
          label: "Peran",
          type: "select",
          required: true,
          options: roleOptions,
        },
        {
          name: "schoolId",
          label: "Sekolah (untuk peran Sekolah)",
          type: "select",
          searchable: true,
          searchPlaceholder: "Cari nama sekolah...",
          options: schoolOptions,
        },
        {
          name: "opdId",
          label: "OPD (untuk peran OPD)",
          type: "select",
          searchable: true,
          searchPlaceholder: "Cari nama OPD...",
          options: opdOptions,
        },
        {
          name: "wilayahId",
          label: "Wilayah / Kapanewon (untuk peran Kapanewon)",
          type: "select",
          searchable: true,
          searchPlaceholder: "Cari kapanewon...",
          options: wilayahOptions,
        },
        {
          name: "active",
          label: "Status",
          type: "checkbox",
          placeholder: "Akun aktif",
        },
      ]}
      customActions={(row) => (
        <button
          onClick={() => setResetTarget(row)}
          className="w-9 h-9 rounded-xl hover:bg-amber-50 text-amber-600 flex items-center justify-center transition"
          title="Reset Password Akun"
        >
          <KeyRound size={16} />
        </button>
      )}
    />
    <ResetPasswordModal
      open={!!resetTarget}
      onClose={() => setResetTarget(null)}
      user={resetTarget}
      onSuccess={() => qc.invalidateQueries({ queryKey: ["master-users"] })}
    />
    </>
  );
}
