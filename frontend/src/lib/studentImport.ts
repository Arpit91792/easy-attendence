import * as XLSX from 'xlsx';

export interface ImportedStudent {
  enrollmentNo: string;
  name: string;
  email?: string;
  mobileNumber?: string;
}

export interface StudentImportRow extends ImportedStudent {
  id: number;
  sourceRow: number;
}

function normalizeHeader(value: unknown): string {
  return String(value ?? '').toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
}

function readCell(row: unknown[], index: number | undefined): string {
  return index === undefined ? '' : String(row[index] ?? '').trim();
}

function headerIndexes(headerRow: unknown[]) {
  const aliases: Record<keyof ImportedStudent, string[]> = {
    enrollmentNo: ['enrollmentnumber', 'enrollmentno', 'enrollment', 'enrolmentnumber', 'enrolmentno'],
    name: ['studentname', 'name', 'fullname'],
    email: ['email', 'emailaddress'],
    mobileNumber: ['mobilenumber', 'mobile', 'phone', 'phonenumber'],
  };
  const normalizedHeaders = headerRow.map(normalizeHeader);
  return Object.fromEntries(
    Object.entries(aliases).map(([field, names]) => [
      field,
      normalizedHeaders.findIndex((header) => names.includes(header)),
    ])
  ) as Record<keyof ImportedStudent, number>;
}

function recordsFromRows(rows: unknown[][]): ImportedStudent[] {
  if (rows.length === 0) return [];
  const indexes = headerIndexes(rows[0]);
  if (indexes.enrollmentNo < 0 || indexes.name < 0) {
    throw new Error('Include Enrollment Number and Student Name column headers.');
  }

  return rows.slice(1).flatMap((row) => {
    if (row.every((cell) => String(cell ?? '').trim() === '')) return [];
    return [{
      enrollmentNo: readCell(row, indexes.enrollmentNo).toUpperCase(),
      name: readCell(row, indexes.name).toUpperCase(),
      email: readCell(row, indexes.email).toLowerCase(),
      mobileNumber: readCell(row, indexes.mobileNumber),
    }];
  });
}

function parseDelimitedText(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const delimiter = firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === delimiter && !quoted) {
      row.push(cell);
      cell = '';
    } else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell);
      if (row.some((value) => value.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += character;
    }
  }

  row.push(cell);
  if (row.some((value) => value.trim() !== '')) rows.push(row);
  if (quoted) throw new Error('The CSV file contains an unclosed quoted field.');
  return rows;
}

export async function readStudentImportFile(file: File): Promise<ImportedStudent[]> {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'csv') {
    return recordsFromRows(parseDelimitedText(await file.text()));
  }
  if (extension !== 'xlsx' && extension !== 'xls') {
    throw new Error('Choose a CSV, .xlsx, or .xls file.');
  }

  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) throw new Error('The Excel file does not contain a worksheet.');
  const sheet = workbook.Sheets[firstSheetName];
  return recordsFromRows(
    XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: false })
  );
}

export function readStudentImportText(text: string): ImportedStudent[] {
  return recordsFromRows(parseDelimitedText(text));
}

export function downloadStudentImportTemplate() {
  const csv = [
    'Enrollment Number,Student Name,Email,Mobile Number',
    'STU001,Example Student,student@example.com,9876543210',
  ].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'smartattend-students-template.csv';
  link.click();
  URL.revokeObjectURL(url);
}

export function downloadStudentImportExcelTemplate() {
  const worksheet = XLSX.utils.aoa_to_sheet([
    ['Enrollment Number', 'Student Name', 'Email', 'Mobile Number'],
    ['STU001', 'Example Student', 'student@example.com', '9876543210'],
  ]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Students');
  XLSX.writeFile(workbook, 'smartattend-students-template.xlsx');
}
