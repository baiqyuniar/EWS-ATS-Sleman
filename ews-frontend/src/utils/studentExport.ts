import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

import { getStudents } from "../services/students.service";
import type { Student } from "../types/api";
import { STUDENT_STATUS_LABEL } from "../types/api";

const EXPORT_BATCH_SIZE = 100;
const EXPORT_CONCURRENCY = 5;

export async function fetchAllStudentsForExport(search?: string): Promise<Student[]> {
  const trimmedSearch = search?.trim() || undefined;
  const firstPage = await getStudents({
    page: 1,
    limit: EXPORT_BATCH_SIZE,
    search: trimmedSearch,
    excludeStatus: "PUTUS_SEKOLAH",
  });

  const allRows: Student[] = [...firstPage.data];
  const totalPages = firstPage.meta?.totalPages ?? 1;

  for (let start = 2; start <= totalPages; start += EXPORT_CONCURRENCY) {
    const pageNumbers: number[] = [];
    for (let p = start; p < start + EXPORT_CONCURRENCY && p <= totalPages; p++) {
      pageNumbers.push(p);
    }
    const results = await Promise.all(
      pageNumbers.map((page) =>
        getStudents({
          page,
          limit: EXPORT_BATCH_SIZE,
          search: trimmedSearch,
          excludeStatus: "PUTUS_SEKOLAH",
        }),
      ),
    );
    results.forEach((res) => {
      allRows.push(...res.data);
    });
  }

  return allRows;
}

function mapStudentExportRow(student: Student, index: number) {
  const latest = student.predictions?.[0];
  return {
    no: index + 1,
    nisn: student.nisn || "-",
    nama: student.nama ? student.nama.toUpperCase() : "-",
    sekolah: student.school?.nama ? student.school.nama.toUpperCase() : "-",
    kelas: student.kelas || "-",
    status: STUDENT_STATUS_LABEL[student.status] ?? student.status,
    riskCategory: latest ? latest.riskCategory : "Belum diprediksi",
    probabilitas: latest ? `${latest.probabilitas.toFixed(1)}%` : "-",
  };
}

function formatDownloadDate() {
  return new Date().toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function isoDateSuffix() {
  return new Date().toISOString().slice(0, 10);
}

export function exportStudentsExcel({
  students,
  search,
  schoolName,
}: {
  students: Student[];
  search?: string;
  schoolName?: string;
}) {
  const wb = XLSX.utils.book_new();
  const trimmedSearch = search?.trim();

  const headerRows: (string | number)[][] = [
    ["PEMERINTAH KABUPATEN SLEMAN - DINAS PENDIDIKAN"],
    ["DAFTAR SISWA AKTIF (EWS-APS)"],
    ...(schoolName ? [[`Sekolah: ${schoolName.toUpperCase()}`]] : []),
    [`Tanggal Unduh: ${formatDownloadDate()}`],
    ...(trimmedSearch ? [[`Filter Pencarian: ${trimmedSearch}`]] : []),
    [`Total Data: ${students.length} siswa`],
    [],
    [
      "No",
      "NISN",
      "Nama Siswa",
      "Sekolah",
      "Kelas",
      "Status",
      "Kategori Risiko",
      "Probabilitas",
    ],
  ];

  const dataRows = students.map((student, idx) => {
    const row = mapStudentExportRow(student, idx);
    return [
      row.no,
      row.nisn,
      row.nama,
      row.sekolah,
      row.kelas,
      row.status,
      row.riskCategory,
      row.probabilitas,
    ];
  });

  const ws = XLSX.utils.aoa_to_sheet([...headerRows, ...dataRows]);
  ws["!cols"] = [
    { wch: 6 },
    { wch: 15 },
    { wch: 32 },
    { wch: 32 },
    { wch: 12 },
    { wch: 16 },
    { wch: 18 },
    { wch: 14 },
  ];

  XLSX.utils.book_append_sheet(wb, ws, "Daftar Siswa");
  XLSX.writeFile(wb, `daftar-siswa-${isoDateSuffix()}.xlsx`);
}

export function exportStudentsPdf({
  students,
  search,
  schoolName,
}: {
  students: Student[];
  search?: string;
  schoolName?: string;
}) {
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
  });

  const trimmedSearch = search?.trim();

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("PEMERINTAH KABUPATEN SLEMAN - DINAS PENDIDIKAN", 14, 15);

  doc.setFontSize(11);
  doc.text("DAFTAR SISWA AKTIF (EWS-APS)", 14, 21);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  let infoY = 27;
  if (schoolName) {
    doc.text(`Sekolah: ${schoolName.toUpperCase()}`, 14, infoY);
    infoY += 5;
  }
  doc.text(
    `Tanggal Unduh: ${formatDownloadDate()}   |   Total Data: ${students.length} siswa${
      trimmedSearch ? `   |   Pencarian: "${trimmedSearch}"` : ""
    }`,
    14,
    infoY,
  );

  const body = students.map((student, idx) => {
    const row = mapStudentExportRow(student, idx);
    return [
      row.no,
      row.nisn,
      row.nama,
      row.sekolah,
      row.kelas,
      row.status,
      row.riskCategory,
      row.probabilitas,
    ];
  });

  autoTable(doc, {
    startY: infoY + 4,
    head: [
      [
        "No",
        "NISN",
        "Nama Siswa",
        "Sekolah",
        "Kelas",
        "Status",
        "Kategori Risiko",
        "Probabilitas",
      ],
    ],
    body,
    theme: "grid",
    styles: {
      fontSize: 8,
      cellPadding: 2.2,
      valign: "middle",
    },
    headStyles: {
      fillColor: [30, 64, 175],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { halign: "center", cellWidth: 11 },
      1: { cellWidth: 26 },
      2: { cellWidth: 58 },
      3: { cellWidth: 58 },
      4: { halign: "center", cellWidth: 20 },
      5: { halign: "center", cellWidth: 24 },
      6: { halign: "center", cellWidth: 30 },
      7: { halign: "right", cellWidth: 24 },
    },
    didDrawPage: (data) => {
      const pageCount = doc.getNumberOfPages();
      const pageSize = doc.internal.pageSize;
      const pageHeight = pageSize.getHeight();
      doc.setFontSize(8);
      doc.setTextColor(100);
      doc.text(
        `Halaman ${data.pageNumber} dari ${pageCount}`,
        pageSize.getWidth() - 14,
        pageHeight - 8,
        { align: "right" },
      );
    },
  });

  doc.save(`daftar-siswa-${isoDateSuffix()}.pdf`);
}
