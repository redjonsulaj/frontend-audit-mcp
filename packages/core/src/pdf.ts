import fs from "node:fs";

export function writeTextPdf(file: string, text: string): void {
  const lines = text.replaceAll("\r\n", "\n").split("\n").flatMap((line) => wrap(line, 90));
  const pageSize = 48;
  const pages: string[][] = [];
  for (let index = 0; index < Math.max(lines.length, 1); index += pageSize) pages.push(lines.slice(index, index + pageSize));
  const objects: string[] = [];
  const kids: string[] = [];
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  const pageObjectNumbers: number[] = [];
  let next = 3;
  for (let index = 0; index < pages.length; index += 1) {
    pageObjectNumbers.push(next);
    next += 2;
  }
  objects.push(`<< /Type /Pages /Count ${pages.length} /Kids [${pageObjectNumbers.map((number) => `${number} 0 R`).join(" ")}] >>`);
  pages.forEach((page, index) => {
    const contentNumber = pageObjectNumbers[index] + 1;
    kids.push("");
    const commands = ["BT", "/F1 10 Tf", "50 780 Td", "14 TL", ...page.map((line) => `(${escapePdf(line)}) Tj T*`), "ET"].join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentNumber} 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>`);
    objects.push(`<< /Length ${Buffer.byteLength(commands)} >>\nstream\n${commands}\nendstream`);
  });
  let body = "%PDF-1.4\n";
  const offsets: number[] = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n`;
  body += "0000000000 65535 f \n";
  for (const offset of offsets.slice(1)) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  fs.writeFileSync(file, body);
  void kids;
}

function wrap(line: string, width: number): string[] {
  const clean = ascii(line);
  if (clean.length <= width) return [clean];
  const rows: string[] = [];
  for (let index = 0; index < clean.length; index += width) rows.push(clean.slice(index, index + width));
  return rows;
}

function ascii(value: string): string {
  return value.replace(/[^\x20-\x7e]/g, " ");
}

function escapePdf(value: string): string {
  return ascii(value).replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
}
