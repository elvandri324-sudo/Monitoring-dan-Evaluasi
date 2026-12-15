import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ActivityAttendance, Beneficiary, Language } from '../types';
import { calculateDisaggregations, EnrichedActivityItem } from '../services/meEngine';
import { formatAgeGroup, formatGender, formatIplcStatus } from './bilingual';

interface ExportSingleActivityPdfParams {
  item: EnrichedActivityItem;
  beneficiaries: Beneficiary[];
  attendances: ActivityAttendance[];
  language: Language;
}

function sanitizeFilePart(value: string): string {
  return value
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

function addPageFooters(doc: jsPDF, isId: boolean) {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const dateStr = new Date().toLocaleDateString(isId ? 'id-ID' : 'en-US', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120, 113, 108);
    doc.setDrawColor(229, 231, 235);
    doc.line(14, pageHeight - 13, pageWidth - 14, pageHeight - 13);
    doc.text(
      isId
        ? `Dicetak dari Sistem Monitoring & Evaluasi • ${dateStr}`
        : `Generated from M&E Monitoring System • ${dateStr}`,
      14,
      pageHeight - 8
    );
    doc.text(
      isId ? `Halaman ${i} dari ${totalPages}` : `Page ${i} of ${totalPages}`,
      pageWidth - 14,
      pageHeight - 8,
      { align: 'right' }
    );
  }
}

export function exportSingleActivityToPDF({
  item,
  beneficiaries,
  attendances,
  language,
}: ExportSingleActivityPdfParams): void {
  const isId = language === 'id';
  const { activity, projectName, projectCode, outcomeCode, outcomeTitle, outputCode, outputTitle } = item;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;

  // Header Banner
  doc.setFillColor(234, 88, 12); // warm orange-600
  doc.rect(0, 0, pageWidth, 26, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(
    isId ? 'LAPORAN DETAIL KEGIATAN & PRESENSI PARTISIPAN' : 'ACTIVITY REPORT & PARTICIPANT ATTENDANCE ROSTER',
    margin,
    11
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`${projectCode ? `[${projectCode}] ` : ''}${projectName}`, margin, 18, {
    maxWidth: contentWidth,
  });

  let y = 33;

  // Output / Outcome Line
  doc.setFillColor(255, 247, 237); // orange-50
  doc.setDrawColor(253, 186, 116); // orange-300
  doc.roundedRect(margin, y, contentWidth, 16, 2, 2, 'FD');

  doc.setTextColor(154, 52, 18); // orange-800
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(
    `${outcomeCode}: ${outcomeTitle}`,
    margin + 3,
    y + 5.5,
    { maxWidth: contentWidth - 6 }
  );

  doc.setTextColor(51, 65, 85); // slate-700
  doc.setFont('helvetica', 'bold');
  doc.text(
    `${outputCode}: ${outputTitle}`,
    margin + 3,
    y + 11.5,
    { maxWidth: contentWidth - 6 }
  );

  y += 22;

  // Activity Title
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  const titleLines = doc.splitTextToSize(`${activity.code} — ${activity.title}`, contentWidth);
  doc.text(titleLines, margin, y);
  y += titleLines.length * 5.5 + 1;

  if (activity.description) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    const descLines = doc.splitTextToSize(activity.description, contentWidth);
    doc.text(descLines, margin, y);
    y += descLines.length * 4.2 + 3;
  }

  // Metadata Key-Value Table
  const dateDisplay = activity.startDate
    ? activity.endDate && activity.endDate !== activity.startDate
      ? `${activity.startDate} s/d ${activity.endDate}`
      : activity.startDate
    : isId
    ? 'Belum tertera (###)'
    : 'Not specified';
  const locationDisplay = [activity.location, activity.regency, activity.province].filter(Boolean).join(', ');
  const budgetDisplay = `Rp ${(Number(activity.budgetAllocated || 0) / 1000000).toFixed(1)} ${isId ? 'Jt' : 'M'}`;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: {
      fontSize: 8.5,
      cellPadding: 2.5,
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
      textColor: [30, 41, 59],
    },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 36 },
      1: { cellWidth: contentWidth / 2 - 36 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 36 },
      3: { cellWidth: contentWidth / 2 - 36 },
    },
    body: [
      [
        isId ? 'Kode Kegiatan' : 'Activity Code',
        activity.code,
        isId ? 'Status' : 'Status',
        activity.status,
      ],
      [
        isId ? 'Tanggal' : 'Date',
        dateDisplay,
        isId ? 'Penanggung Jawab' : 'PIC / Lead',
        activity.leadPerson || '-',
      ],
      [
        isId ? 'Lokasi' : 'Location',
        locationDisplay || '-',
        isId ? 'Anggaran' : 'Budget',
        budgetDisplay,
      ],
    ],
  });

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;

  // Disaggregation Summary
  const actAttendances = attendances.filter((a) => a.activityId === activity.id);
  const disagg = calculateDisaggregations(beneficiaries, attendances, undefined, activity.id);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    isId
      ? `Ringkasan Disagregasi Peserta (${actAttendances.length} Kehadiran / ${disagg.totalUniqueBeneficiaries} Unik)`
      : `Participant Disaggregation Summary (${actAttendances.length} Attendances / ${disagg.totalUniqueBeneficiaries} Unique)`,
    margin,
    y
  );
  y += 3;

  const ageChild = (disagg.ageGroupBreakdown['0-5'] || 0) + (disagg.ageGroupBreakdown['6-12'] || 0);
  const ageYouth = (disagg.ageGroupBreakdown['13-17'] || 0) + (disagg.ageGroupBreakdown['18-24'] || 0);
  const ageAdult = (disagg.ageGroupBreakdown['25-40'] || 0) + (disagg.ageGroupBreakdown['41-64'] || 0);
  const ageElderly = disagg.ageGroupBreakdown['65+'] || 0;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: {
      fontSize: 8,
      cellPadding: 2.2,
      lineColor: [253, 186, 116],
      lineWidth: 0.2,
      halign: 'center',
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [255, 237, 213],
      textColor: [154, 52, 18],
      fontStyle: 'bold',
    },
    head: [[
      isId ? 'Total Peserta' : 'Total Participants',
      isId ? 'Perempuan' : 'Female',
      isId ? 'Laki-laki' : 'Male',
      isId ? 'Disabilitas' : 'Disability',
      'IPLC',
      isId ? 'Rentang Usia (0-14 / 15-24 / 25-64 / 65+)' : 'Age Ranges (0-14 / 15-24 / 25-64 / 65+)',
    ]],
    body: [[
      String(actAttendances.length),
      `${disagg.genderBreakdown.perempuan} (${disagg.genderBreakdown.percentPerempuan}%)`,
      `${disagg.genderBreakdown.lakiLaki} (${disagg.genderBreakdown.percentLakiLaki}%)`,
      String(disagg.disabilityBreakdown.disabilityCount),
      String(disagg.iplcBreakdown.indigenousPeoples + disagg.iplcBreakdown.localCommunities),
      `${ageChild} / ${ageYouth} / ${ageAdult} / ${ageElderly}`,
    ]],
  });

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;

  // Participant Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    isId
      ? `Daftar Hadir Partisipan (${actAttendances.length} Orang)`
      : `Participant Attendance List (${actAttendances.length} People)`,
    margin,
    y
  );
  y += 3;

  const benMap = new Map<string, Beneficiary>();
  for (const b of beneficiaries) {
    benMap.set(b.id, b);
  }

  const rows = actAttendances.map((att, idx) => {
    const ben = benMap.get(att.beneficiaryId);
    if (!ben) {
      return [
        String(idx + 1),
        att.beneficiaryId,
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        att.roleInActivity || 'Peserta',
        att.attendanceStatus,
      ];
    }

    return [
      String(idx + 1),
      ben.fullName,
      ben.nikOrIdentifier || '-',
      formatGender(ben.gender, language),
      formatAgeGroup(ben.ageGroup, language),
      ben.hasDisability ? ben.disabilityType || (isId ? 'Ya' : 'Yes') : (isId ? 'Tidak' : 'No'),
      formatIplcStatus(ben.iplcStatus, language),
      ben.village || ben.regency || '-',
      att.roleInActivity || 'Peserta',
      att.attendanceStatus || 'Hadir Penuh',
    ];
  });

  if (rows.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin, bottom: 18 },
      theme: 'striped',
      styles: {
        fontSize: 7.5,
        cellPadding: 2,
        textColor: [30, 41, 59],
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [234, 88, 12],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7.5,
      },
      alternateRowStyles: {
        fillColor: [255, 251, 247],
      },
      columnStyles: {
        0: { cellWidth: 8, halign: 'center' },
        1: { cellWidth: 30, fontStyle: 'bold' },
        2: { cellWidth: 22 },
        3: { cellWidth: 16 },
        4: { cellWidth: 24 },
        5: { cellWidth: 16 },
        6: { cellWidth: 22 },
        7: { cellWidth: 18 },
        8: { cellWidth: 14 },
        9: { cellWidth: 12 },
      },
      head: [[
        'No',
        isId ? 'Nama Lengkap' : 'Full Name',
        'NIK / ID',
        'Gender',
        isId ? 'Rentang Usia' : 'Age Range',
        isId ? 'Disabilitas' : 'Disability',
        'IPLC',
        isId ? 'Desa' : 'Village',
        isId ? 'Peran' : 'Role',
        isId ? 'Kehadiran' : 'Status',
      ]],
      body: rows,
    });
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      isId ? 'Belum ada partisipan tercatat untuk kegiatan ini.' : 'No participants recorded for this activity yet.',
      margin,
      y + 4
    );
  }

  addPageFooters(doc, isId);

  const fileCode = sanitizeFilePart(activity.code || 'KEGIATAN');
  const fileDate = sanitizeFilePart(activity.startDate || 'tanpa_tanggal');
  doc.save(`Laporan_Kegiatan_${fileCode}_${fileDate}.pdf`);
}

export interface OutputActivityGroupForPdf {
  outputId: string;
  outputCode: string;
  outputTitle: string;
  outcomeCode: string;
  outcomeTitle: string;
  projectName: string;
  totalParticipants: number;
  uniqueParticipants: number;
  items: {
    item: EnrichedActivityItem;
    participantCount: number;
    femaleCount: number;
    maleCount: number;
  }[];
}

export function exportActivitiesByOutputToPDF(
  groups: OutputActivityGroupForPdf[],
  language: Language
): void {
  const isId = language === 'id';
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;

  // Header
  doc.setFillColor(234, 88, 12);
  doc.rect(0, 0, pageWidth, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(
    isId ? 'REKAPITULASI KEGIATAN BERDASARKAN OUTPUT & JUMLAH PESERTA' : 'ACTIVITIES SUMMARY BY OUTPUT & PARTICIPANT COUNT',
    margin,
    10
  );

  const totalActivities = groups.reduce((sum, g) => sum + g.items.length, 0);
  const totalGross = groups.reduce((sum, g) => sum + g.totalParticipants, 0);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    isId
      ? `Total ${groups.length} Output • ${totalActivities} Kegiatan • ${totalGross.toLocaleString('id-ID')} Total Kehadiran Peserta`
      : `Total ${groups.length} Outputs • ${totalActivities} Activities • ${totalGross.toLocaleString('en-US')} Total Participations`,
    margin,
    17
  );

  const tableRows: (string | { content: string; colSpan?: number; styles?: Record<string, unknown> })[][] = [];

  groups.forEach((group) => {
    tableRows.push([
      {
        content: `${group.outputCode} — ${group.outputTitle}   (${group.items.length} ${isId ? 'Kegiatan' : 'Activities'} · ${group.totalParticipants} ${isId ? 'Peserta' : 'Participants'} · ${group.uniqueParticipants} ${isId ? 'Unik' : 'Unique'})`,
        colSpan: 8,
        styles: {
          fillColor: [255, 237, 213],
          textColor: [154, 52, 18],
          fontStyle: 'bold',
          fontSize: 8.5,
        },
      },
    ]);

    group.items.forEach(({ item, participantCount, femaleCount, maleCount }, idx) => {
      const act = item.activity;
      const actDateDisplay = act.startDate
        ? act.endDate && act.endDate !== act.startDate
          ? `${act.startDate} s/d ${act.endDate}`
          : act.startDate
        : isId
        ? 'Belum tertera'
        : 'Not specified';
      tableRows.push([
        String(idx + 1),
        act.code,
        act.title,
        actDateDisplay,
        [act.location, act.regency].filter(Boolean).join(', ') || '-',
        act.status,
        `${femaleCount} P / ${maleCount} L`,
        String(participantCount),
      ]);
    });
  });

  autoTable(doc, {
    startY: 28,
    margin: { left: margin, right: margin, bottom: 18 },
    theme: 'grid',
    styles: {
      fontSize: 8,
      cellPadding: 2.2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [234, 88, 12],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 24, fontStyle: 'bold' },
      2: { cellWidth: 75 },
      3: { cellWidth: 34 },
      4: { cellWidth: 55 },
      5: { cellWidth: 24 },
      6: { cellWidth: 25, halign: 'center' },
      7: { cellWidth: 22, halign: 'right', fontStyle: 'bold' },
    },
    head: [[
      'No',
      isId ? 'Kode' : 'Code',
      isId ? 'Nama Kegiatan' : 'Activity Name',
      isId ? 'Tanggal' : 'Date',
      isId ? 'Lokasi' : 'Location',
      'Status',
      'Gender',
      isId ? 'Jumlah Peserta' : 'Participants',
    ]],
    body: tableRows,
  });

  addPageFooters(doc, isId);
  doc.save(`Rekap_Kegiatan_Per_Output_${new Date().toISOString().split('T')[0]}.pdf`);
}
