import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { TimesheetSummaryRow } from '../types/dtr.ts';

export function exportTimesheetToCsv(rows: TimesheetSummaryRow[], startDate: string, endDate: string) {
  const headers = [
    'Employee No',
    'Employee Name',
    'Department',
    'Branch',
    'Schedule',
    'Regular Hours',
    'Late (min)',
    'Undertime (min)',
    'Overtime Hours',
    'Night Diff Hours',
    'Absences (days)',
    'Holidays',
    'Leave Days',
  ];

  const lines = [
    headers.join(','),
    ...rows.map((r) =>
      [
        `"${r.employeeNumber}"`,
        `"${r.fullName}"`,
        `"${r.departmentName}"`,
        `"${r.branchName}"`,
        `"${r.scheduleName}"`,
        r.regularHours.toFixed(2),
        r.lateMinutes,
        r.undertimeMinutes,
        r.overtimeHours.toFixed(2),
        r.nightDiffHours.toFixed(2),
        r.absencesCount,
        r.holidaysCount,
        r.leaveDaysCount,
      ].join(',')
    ),
  ];

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `CAPT_DTR_Timesheet_${startDate}_to_${endDate}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportTimesheetToExcel(rows: TimesheetSummaryRow[], startDate: string, endDate: string) {
  const summarySheetData = rows.map((r) => ({
    'Employee No': r.employeeNumber,
    'Employee Name': r.fullName,
    Department: r.departmentName,
    Branch: r.branchName,
    Schedule: r.scheduleName,
    'Regular Hours': r.regularHours,
    'Late (mins)': r.lateMinutes,
    'Undertime (mins)': r.undertimeMinutes,
    'Overtime (hrs)': r.overtimeHours,
    'Night Diff (hrs)': r.nightDiffHours,
    'Absences (days)': r.absencesCount,
    Holidays: r.holidaysCount,
    'Leave Days': r.leaveDaysCount,
  }));

  const dailyDetailData = rows.flatMap((r) =>
    r.days.map((d) => ({
      'Employee No': r.employeeNumber,
      'Employee Name': r.fullName,
      Date: d.date,
      Day: d.dayOfWeek,
      Status: d.statusLabel,
      'AM Arrival': d.amArrival || '',
      'AM Departure': d.amDeparture || '',
      'PM Arrival': d.pmArrival || '',
      'PM Departure': d.pmDeparture || '',
      'Reg Hours': d.regularHours,
      'Late (m)': d.lateMinutes,
      'UT (m)': d.undertimeMinutes,
      'Approved OT (m)': d.approvedOvertimeMinutes,
      'Night Diff (m)': d.nightDiffMinutes,
      Holiday: d.holidayName || '',
    }))
  );

  const wb = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.json_to_sheet(summarySheetData);
  const wsDaily = XLSX.utils.json_to_sheet(dailyDetailData);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Payroll Summary');
  XLSX.utils.book_append_sheet(wb, wsDaily, 'Daily DTR Logs');
  XLSX.writeFile(wb, `CAPT_DTR_Payroll_${startDate}_to_${endDate}.xlsx`);
}

export function exportTimesheetToPdf(rows: TimesheetSummaryRow[], startDate: string, endDate: string, companyName: string) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFontSize(14);
  doc.text(`${companyName} — Payroll Cutoff Timesheet`, 40, 40);
  doc.setFontSize(10);
  doc.setTextColor(90);
  doc.text(`Period: ${startDate} to ${endDate} · Generated ${new Date().toLocaleString()}`, 40, 58);

  autoTable(doc, {
    startY: 74,
    head: [['Emp #', 'Employee', 'Department', 'Branch', 'Reg h', 'Late m', 'UT m', 'OT h', 'ND h', 'Abs', 'Hol']],
    body: rows.map((r) => [
      r.employeeNumber,
      r.fullName,
      r.departmentName,
      r.branchName,
      r.regularHours.toFixed(2),
      String(r.lateMinutes),
      String(r.undertimeMinutes),
      r.overtimeHours.toFixed(2),
      r.nightDiffHours.toFixed(2),
      String(r.absencesCount),
      String(r.holidaysCount),
    ]),
    styles: { fontSize: 8.5, cellPadding: 5 },
    headStyles: { fillColor: [6, 78, 59], textColor: 255 },
  });

  doc.save(`CAPT_DTR_Timesheet_${startDate}_to_${endDate}.pdf`);
}

export function exportEmployeeDtrPdf(row: TimesheetSummaryRow, startDate: string, endDate: string, companyName: string) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  doc.setFontSize(10);
  doc.text('Civil Service Form No. 48 (Daily Time Record)', 40, 38);
  doc.setFontSize(14);
  doc.text(row.fullName, 40, 58);
  doc.setFontSize(9.5);
  doc.setTextColor(80);
  doc.text(`${companyName} · ID #${row.employeeNumber} · ${row.branchName}`, 40, 74);
  doc.text(`Period: ${startDate} to ${endDate} · Schedule: ${row.scheduleName}`, 40, 88);

  autoTable(doc, {
    startY: 102,
    head: [['Day', 'AM In', 'AM Out', 'PM In', 'PM Out', 'Reg h', 'Late m', 'UT m', 'Status / Notes']],
    body: row.days.map((d) => [
      `${d.dayNumber} ${d.dayOfWeek}`,
      d.amArrival || '-',
      d.amDeparture || '-',
      d.pmArrival || '-',
      d.pmDeparture || '-',
      d.regularHours.toFixed(2),
      String(d.lateMinutes),
      String(d.undertimeMinutes),
      d.missingEntries && d.missingEntries.length > 0
        ? `${d.holidayName || d.statusLabel} (Missing: ${d.missingEntries.join(', ')})`
        : d.holidayName || d.statusLabel,
    ]),
    styles: { fontSize: 8, cellPadding: 3.5 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    didParseCell: (data) => {
      if (data.section !== 'body') return;
      const day = row.days[data.row.index];
      if (!day) return;
      if (data.column.index === 1 && day.amInLate) {
        data.cell.styles.textColor = [220, 38, 38];
        data.cell.styles.fontStyle = 'bold';
      }
      if (data.column.index === 3 && day.pmInLate) {
        data.cell.styles.textColor = [220, 38, 38];
        data.cell.styles.fontStyle = 'bold';
      }
    },
  });

  doc.save(`DTR_${row.employeeNumber}_${startDate}_${endDate}.pdf`);
}
