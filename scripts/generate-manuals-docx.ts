import fs from 'node:fs';
import path from 'node:path';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';

const PRIMARY = '064E3B';
const PRIMARY_MID = '047857';
const DARK = '0B1220';
const MUTED = '475569';
const BORDER_COLOR = 'CBD5E1';
const LIGHT_BG = 'F8FAFC';
const CALLOUT_BG = 'ECFDF5';
const CODE_BG = '0F172A';
const CODE_TEXT = 'A7F3D0';

function parseInlineRuns(text: string, opts?: { baseColor?: string; size?: number; boldAll?: boolean; font?: string }): TextRun[] {
  const runs: TextRun[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const baseColor = opts?.baseColor ?? '1E293B';
  const size = opts?.size ?? 21; // 10.5pt
  const font = opts?.font ?? 'Calibri';

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      runs.push(
        new TextRun({
          text: text.slice(lastIndex, match.index),
          color: baseColor,
          size,
          bold: Boolean(opts?.boldAll),
          font,
        })
      );
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      runs.push(
        new TextRun({
          text: token.slice(2, -2),
          bold: true,
          color: DARK,
          size,
          font,
        })
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      runs.push(
        new TextRun({
          text: token.slice(1, -1),
          font: 'Consolas',
          size: Math.max(18, size - 2),
          color: PRIMARY,
          shading: { type: ShadingType.CLEAR, fill: 'F1F5F9', color: 'auto' },
        })
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      runs.push(
        new TextRun({
          text: token.slice(1, -1),
          italics: true,
          color: baseColor,
          size,
          font,
        })
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    runs.push(
      new TextRun({
        text: text.slice(lastIndex),
        color: baseColor,
        size,
        bold: Boolean(opts?.boldAll),
        font,
      })
    );
  }
  return runs;
}

function buildTable(rowsRaw: string[][]): Table {
  const colCount = Math.max(...rowsRaw.map((r) => r.length));
  const colWidthPct = Math.floor(100 / Math.max(1, colCount));

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
      left: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
      right: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: 'E2E8F0' },
      insideVertical: { style: BorderStyle.SINGLE, size: 2, color: 'E2E8F0' },
    },
    rows: rowsRaw.map((cells, rIdx) => {
      const isHeader = rIdx === 0;
      const padded = [...cells];
      while (padded.length < colCount) padded.push('');
      return new TableRow({
        tableHeader: isHeader,
        children: padded.map(
          (cell) =>
            new TableCell({
              width: { size: colWidthPct, type: WidthType.PERCENTAGE },
              shading: isHeader
                ? { type: ShadingType.CLEAR, fill: PRIMARY, color: 'auto' }
                : rIdx % 2 === 0
                  ? { type: ShadingType.CLEAR, fill: LIGHT_BG, color: 'auto' }
                  : undefined,
              margins: { top: 90, bottom: 90, left: 120, right: 120 },
              children: [
                new Paragraph({
                  spacing: { before: 0, after: 0 },
                  children: parseInlineRuns(cell.trim(), {
                    baseColor: isHeader ? 'FFFFFF' : '1E293B',
                    size: 19,
                    boldAll: isHeader,
                  }),
                }),
              ],
            })
        ),
      });
    }),
  });
}

function readPngDimensions(buf: Buffer): { width: number; height: number } {
  // PNG signature (8 bytes) + IHDR length (4 bytes) + "IHDR" (4 bytes) + width (4 bytes BE) + height (4 bytes BE)
  if (buf.length >= 24 && buf.toString('ascii', 12, 16) === 'IHDR') {
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
  }
  return { width: 980, height: 360 };
}

function markdownToDocxChildren(markdown: string, docSubtitle: string, baseDir: string): (Paragraph | Table)[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const children: (Paragraph | Table)[] = [];
  let i = 0;
  let coverAdded = false;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(trimmed)) {
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 120 },
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 6, color: 'E2E8F0', space: 4 },
          },
          children: [],
        })
      );
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing ```
      children.push(
        new Paragraph({
          shading: { type: ShadingType.CLEAR, fill: CODE_BG, color: 'auto' },
          border: {
            top: { style: BorderStyle.SINGLE, size: 4, color: '1E293B', space: 6 },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: '1E293B', space: 6 },
            left: { style: BorderStyle.SINGLE, size: 12, color: PRIMARY_MID, space: 10 },
            right: { style: BorderStyle.SINGLE, size: 4, color: '1E293B', space: 8 },
          },
          spacing: { before: 100, after: 140, line: 240 },
          children: codeLines.flatMap((cl, idx) => [
            ...(idx > 0 ? [new TextRun({ break: 1, text: '', font: 'Consolas', size: 17 })] : []),
            new TextRun({ text: cl, font: 'Consolas', size: 17, color: CODE_TEXT }),
          ]),
        })
      );
      continue;
    }

    // Markdown image: ![caption](relative/path.png)
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      const caption = imgMatch[1].trim();
      const relPath = imgMatch[2].trim();
      const imgPath = path.resolve(baseDir, relPath);
      if (fs.existsSync(imgPath)) {
        const imgBuffer = fs.readFileSync(imgPath);
        const { width: rawW, height: rawH } = readPngDimensions(imgBuffer);
        const targetW = 610; // fits neatly inside 6.5in US Letter content area (900-twip margins)
        const targetH = Math.max(80, Math.round((targetW * rawH) / Math.max(1, rawW)));
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            keepNext: true,
            spacing: { before: 140, after: 40 },
            children: [
              new ImageRun({
                type: 'png',
                data: imgBuffer,
                transformation: { width: targetW, height: targetH },
                altText: {
                  title: caption || 'Manual visual',
                  description: caption || 'CAPT.DTR documentation diagram',
                  name: path.basename(imgPath),
                },
              }),
            ],
          })
        );
        if (caption) {
          children.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 0, after: 140 },
              children: [
                new TextRun({
                  text: `Figure: ${caption}`,
                  italics: true,
                  size: 17,
                  color: MUTED,
                  font: 'Calibri',
                }),
              ],
            })
          );
        }
      } else {
        console.warn(`Warning: Missing manual image referenced at ${imgPath}`);
      }
      i++;
      continue;
    }

    // Markdown table
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i++;
      }
      const parsedRows = tableLines
        .filter((l) => !/^\|[\s:|-]+\|$/.test(l))
        .map((l) =>
          l
            .slice(1, -1)
            .split('|')
            .map((c) => c.trim())
        );
      if (parsedRows.length > 0) {
        children.push(buildTable(parsedRows));
        children.push(new Paragraph({ spacing: { before: 0, after: 120 }, children: [] }));
      }
      continue;
    }

    // Headings
    if (trimmed.startsWith('# ')) {
      const title = trimmed.slice(2).trim();
      children.push(
        new Paragraph({
          shading: { type: ShadingType.CLEAR, fill: DARK, color: 'auto' },
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 18, color: PRIMARY_MID, space: 8 },
          },
          spacing: { before: 0, after: 120 },
          indent: { left: 160, right: 160 },
          children: [
            new TextRun({ text: 'CAPT.DTR  •  OFFICIAL DOCUMENTATION', size: 16, bold: true, color: '6EE7B7', font: 'Calibri' }),
            new TextRun({ break: 1, text: title, size: 36, bold: true, color: 'FFFFFF', font: 'Calibri' }),
            new TextRun({ break: 1, text: docSubtitle, size: 20, color: 'CBD5E1', font: 'Calibri' }),
          ],
        })
      );
      if (!coverAdded) {
        coverAdded = true;
        children.push(
          new Paragraph({
            spacing: { before: 40, after: 180 },
            children: [
              new TextRun({
                text: `Generated: ${new Date().toISOString().slice(0, 10)}  |  App URL: https://ais-pre-c654qzcc7oi3b6zildzzhs-156754432074.asia-east1.run.app/`,
                size: 18,
                color: MUTED,
                font: 'Calibri',
              }),
            ],
          })
        );
      }
      i++;
      continue;
    }

    if (trimmed.startsWith('## ')) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 260, after: 100 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: PRIMARY_MID, space: 3 } },
          children: [
            new TextRun({
              text: trimmed.slice(3).trim(),
              bold: true,
              size: 27,
              color: PRIMARY,
              font: 'Calibri',
            }),
          ],
        })
      );
      i++;
      continue;
    }

    if (trimmed.startsWith('### ')) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 180, after: 60 },
          children: [
            new TextRun({
              text: trimmed.slice(4).trim(),
              bold: true,
              size: 23,
              color: DARK,
              font: 'Calibri',
            }),
          ],
        })
      );
      i++;
      continue;
    }

    // Callout blockquote
    if (trimmed.startsWith('> ')) {
      const noteText = trimmed.slice(2).trim();
      children.push(
        new Paragraph({
          shading: { type: ShadingType.CLEAR, fill: CALLOUT_BG, color: 'auto' },
          border: {
            left: { style: BorderStyle.SINGLE, size: 18, color: PRIMARY_MID, space: 10 },
          },
          spacing: { before: 100, after: 140 },
          indent: { left: 160, right: 120 },
          children: parseInlineRuns(noteText, { baseColor: PRIMARY, size: 20 }),
        })
      );
      i++;
      continue;
    }

    // Bullet item (with optional indentation)
    const bulletMatch = raw.match(/^(\s*)[-*]\s+(.*)$/);
    if (bulletMatch) {
      const level = Math.min(2, Math.floor(bulletMatch[1].length / 2));
      children.push(
        new Paragraph({
          bullet: { level },
          spacing: { before: 30, after: 45, line: 260 },
          children: parseInlineRuns(bulletMatch[2].trim(), { size: 20 }),
        })
      );
      i++;
      continue;
    }

    // Numbered item
    const numMatch = raw.match(/^(\s*)\d+\.\s+(.*)$/);
    if (numMatch) {
      const indentLevel = Math.floor(numMatch[1].length / 2);
      const numPrefix = raw.trim().match(/^\d+\./)?.[0] || '•';
      children.push(
        new Paragraph({
          indent: { left: 360 + indentLevel * 280, hanging: 240 },
          spacing: { before: 30, after: 45, line: 260 },
          children: [
            new TextRun({ text: `${numPrefix}  `, bold: true, color: PRIMARY, size: 20, font: 'Calibri' }),
            ...parseInlineRuns(numMatch[2].trim(), { size: 20 }),
          ],
        })
      );
      i++;
      continue;
    }

    // Regular paragraph
    children.push(
      new Paragraph({
        spacing: { before: 40, after: 90, line: 270 },
        children: parseInlineRuns(trimmed, { size: 20 }),
      })
    );
    i++;
  }

  return children;
}

async function generateDocx(inputMd: string, outPaths: string[], headerTitle: string, subtitle: string) {
  const md = fs.readFileSync(inputMd, 'utf8');
  const bodyChildren = markdownToDocxChildren(md, subtitle, path.dirname(path.resolve(inputMd)));

  const doc = new Document({
    title: headerTitle,
    creator: 'CAPT.DTR Documentation',
    description: subtitle,
    sections: [
      {
        properties: {
          page: {
            margin: { top: 900, right: 900, bottom: 900, left: 900 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0', space: 4 } },
                children: [
                  new TextRun({ text: headerTitle, size: 17, color: MUTED, font: 'Calibri' }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0', space: 4 } },
                children: [
                  new TextRun({ text: 'CAPT.DTR  •  Page ', size: 17, color: MUTED, font: 'Calibri' }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 17, color: PRIMARY, bold: true, font: 'Calibri' }),
                  new TextRun({ text: ' of ', size: 17, color: MUTED, font: 'Calibri' }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 17, color: PRIMARY, bold: true, font: 'Calibri' }),
                ],
              }),
            ],
          }),
        },
        children: bodyChildren,
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  for (const out of outPaths) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, buffer);
    console.log(`Generated ${out} (${buffer.byteLength} bytes)`);
  }
}

async function main() {
  await generateDocx(
    'docs/USER_MANUAL.md',
    ['docs/CAPT_DTR_User_Manual.docx', 'public/docs/CAPT_DTR_User_Manual.docx'],
    'CAPT.DTR — User Manual (Non-Technical Guide)',
    'Step-by-step guide for Employees, Lobby Kiosks, Managers, HR, and System Admins'
  );
  await generateDocx(
    'docs/TECHNICAL_MANUAL.md',
    ['docs/CAPT_DTR_Technical_Manual.docx', 'public/docs/CAPT_DTR_Technical_Manual.docx'],
    'CAPT.DTR — Technical & Operations Manual',
    'Architecture, security controls, Supabase sync, DTR engine, API reference, and deployment'
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
