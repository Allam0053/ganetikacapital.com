import { PDFDocument, PDFPage, StandardFonts, rgb } from 'https://esm.sh/pdf-lib@1.17.1';

export interface PdfSignerRecord {
  id: string;
  email: string;
  full_name: string;
  role: string;
  color_hex?: string | null;
  sign_order: number;
  status: string;
  signed_at: string | null;
  signer_ip: string | null;
  signature_image_path: string | null;
  initials_image_path: string | null;
}

export interface PdfFieldRecord {
  id: string;
  signer_id: string;
  field_type: 'signature' | 'initials' | 'date' | 'name' | 'text';
  label: string | null;
  page_number: number;
  x_pct: number;
  y_pct: number;
  w_pct: number;
  h_pct: number;
  value: string | null;
}

export interface PdfAuditRecord {
  event_type: string;
  actor_email: string;
  ip_address: string | null;
  created_at: string;
  metadata?: Record<string, unknown>;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function sanitizePdfText(input: string): string {
  if (!input) return '';
  const normalized = String(input)
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/\u00A0/g, ' ')
    .replace(/[\r\n\t]+/g, ' ');

  let out = '';
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      out += normalized[i];
    } else {
      out += '?';
    }
  }
  return out;
}

function fitTextToWidth(
  text: string,
  font: { widthOfTextAtSize: (t: string, s: number) => number },
  maxWidth: number,
  fontSize: number
): string {
  const safe = sanitizePdfText(text);
  if (!safe) return '';
  if (font.widthOfTextAtSize(safe, fontSize) <= maxWidth) {
    return safe;
  }
  const ellipsis = '...';
  let trimmed = safe;
  while (trimmed.length > 1 && font.widthOfTextAtSize(trimmed + ellipsis, fontSize) > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed.length > 0 ? trimmed + ellipsis : '';
}

function formatUtcTimestamp(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return sanitizePdfText(iso);
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function hexToRgb(hex: string | null | undefined) {
  const cleaned = String(hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return rgb(
      parseInt(cleaned.slice(0, 2), 16) / 255,
      parseInt(cleaned.slice(2, 4), 16) / 255,
      parseInt(cleaned.slice(4, 6), 16) / 255
    );
  }
  return rgb(14 / 255, 35 / 255, 61 / 255);
}

function formatShortUtcDate(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return sanitizePdfText(iso);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

export async function rebuildEnvelopePdf(
  originalBytes: Uint8Array,
  signers: PdfSignerRecord[],
  fields: PdfFieldRecord[],
  imageBytesMap: Map<string, Uint8Array>
): Promise<PDFDocument> {
  const pdfDoc = await PDFDocument.load(originalBytes);
  const pages = pdfDoc.getPages();
  const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const signedSignersById = new Map<string, PdfSignerRecord>();
  for (const s of signers) {
    if (s.status === 'signed') {
      signedSignersById.set(s.id, s);
    }
  }

  const embeddedImageCache = new Map<string, Awaited<ReturnType<PDFDocument['embedPng']>>>();

  for (const field of fields) {
    const signer = signedSignersById.get(field.signer_id);
    if (!signer) continue;

    const pageIndex = field.page_number - 1;
    if (pageIndex < 0 || pageIndex >= pages.length) continue;

    const page = pages[pageIndex];
    const crop = page.getCropBox();
    const boxX = crop.x + (field.x_pct / 100) * crop.width;
    const boxW = (field.w_pct / 100) * crop.width;
    const boxH = (field.h_pct / 100) * crop.height;
    const boxY = crop.y + crop.height - ((field.y_pct + field.h_pct) / 100) * crop.height;

    if (field.field_type === 'signature' || field.field_type === 'initials') {
      const imgPath =
        field.field_type === 'signature'
          ? signer.signature_image_path
          : signer.initials_image_path || signer.signature_image_path;
      if (!imgPath) continue;

      const rawImg = imageBytesMap.get(imgPath);
      if (!rawImg) continue;

      let embedded = embeddedImageCache.get(imgPath);
      if (!embedded) {
        embedded = await pdfDoc.embedPng(rawImg);
        embeddedImageCache.set(imgPath, embedded);
      }

      if (field.field_type === 'signature') {
        const navy = rgb(14 / 255, 35 / 255, 61 / 255);
        const slate = rgb(85 / 255, 95 / 255, 110 / 255);
        const borderGray = rgb(210 / 255, 205 / 255, 198 / 255);
        const cardBg = rgb(252 / 255, 251 / 255, 248 / 255);

        const accentColor = hexToRgb(signer.color_hex);

        // Adobe Sign-style execution block container + signer-colored left accent bar
        page.drawRectangle({
          x: boxX,
          y: boxY,
          width: boxW,
          height: boxH,
          color: cardBg,
          borderColor: borderGray,
          borderWidth: 0.75,
        });
        page.drawRectangle({
          x: boxX,
          y: boxY,
          width: 3,
          height: boxH,
          color: accentColor,
        });

        const footerH = Math.min(boxH * 0.42, Math.max(16, Math.min(24, boxH * 0.34)));
        const sigZoneY = boxY + footerH;
        const sigZoneH = Math.max(8, boxH - footerH);

        // Subtle hairline rule separating signature and metadata footer
        page.drawLine({
          start: { x: boxX + 2.5, y: sigZoneY },
          end: { x: boxX + boxW - 1, y: sigZoneY },
          thickness: 0.5,
          color: borderGray,
        });

        // Draw signature PNG inside upper area
        const padX = Math.min(6, boxW * 0.04);
        const padY = Math.min(3, sigZoneH * 0.08);
        const availW = Math.max(6, boxW - padX * 2 - 2.5);
        const availH = Math.max(6, sigZoneH - padY * 2);
        const imgRatio = embedded.width / Math.max(1, embedded.height);
        const boxRatio = availW / availH;

        let drawW = availW;
        let drawH = availH;
        if (imgRatio > boxRatio) {
          drawW = availW;
          drawH = availW / imgRatio;
        } else {
          drawH = availH;
          drawW = availH * imgRatio;
        }

        const drawX = boxX + 2.5 + (boxW - 2.5 - drawW) / 2;
        const drawY = sigZoneY + (sigZoneH - drawH) / 2;
        page.drawImage(embedded, { x: drawX, y: drawY, width: drawW, height: drawH });

        // Automatic Full Name + Signed Date / Email metadata footer
        const textMaxW = Math.max(10, boxW - 10);
        const nameSize = Math.max(6, Math.min(7.5, footerH * 0.36));
        const metaSize = Math.max(5.2, Math.min(6.4, footerH * 0.29));
        const nameText = fitTextToWidth(signer.full_name, helveticaBold, textMaxW, nameSize);
        const metaText = fitTextToWidth(
          `Signed ${formatShortUtcDate(signer.signed_at)} · ${signer.email}`,
          helvetica,
          textMaxW,
          metaSize
        );

        page.drawText(nameText, {
          x: boxX + 6,
          y: boxY + footerH * 0.54,
          size: nameSize,
          font: helveticaBold,
          color: navy,
        });
        page.drawText(metaText, {
          x: boxX + 6,
          y: boxY + Math.max(2, footerH * 0.16),
          size: metaSize,
          font: helvetica,
          color: slate,
        });
      } else {
        const padding = Math.min(2, boxW * 0.04, boxH * 0.04);
        const availW = Math.max(4, boxW - padding * 2);
        const availH = Math.max(4, boxH - padding * 2);
        const imgRatio = embedded.width / Math.max(1, embedded.height);
        const boxRatio = availW / availH;

        let drawW = availW;
        let drawH = availH;
        if (imgRatio > boxRatio) {
          drawW = availW;
          drawH = availW / imgRatio;
        } else {
          drawH = availH;
          drawW = availH * imgRatio;
        }

        const drawX = boxX + (boxW - drawW) / 2;
        const drawY = boxY + (boxH - drawH) / 2;
        page.drawImage(embedded, { x: drawX, y: drawY, width: drawW, height: drawH });
      }
    } else {
      const rawValue =
        field.value ??
        (field.field_type === 'date'
          ? formatUtcTimestamp(signer.signed_at).slice(0, 10)
          : field.field_type === 'name'
          ? signer.full_name
          : '');
      const text = sanitizePdfText(rawValue);
      if (!text) continue;

      const font = field.field_type === 'name' ? helveticaBold : helvetica;
      const fontSize = Math.max(7.5, Math.min(12.5, boxH * 0.52));
      const padX = 3;
      const maxTextW = Math.max(8, boxW - padX * 2);
      const fitted = fitTextToWidth(text, font, maxTextW, fontSize);
      const textY = boxY + Math.max(2, (boxH - fontSize) / 2 + fontSize * 0.12);

      page.drawText(fitted, {
        x: boxX + padX,
        y: textY,
        size: fontSize,
        font,
        color: rgb(14 / 255, 35 / 255, 61 / 255),
      });
    }
  }

  return pdfDoc;
}

export async function appendCertificateOfCompletion(
  pdfDoc: PDFDocument,
  envelope: {
    id: string;
    title: string;
    signing_mode: string;
    original_sha256: string;
    created_at: string;
    sent_at: string | null;
    completed_at: string;
  },
  signers: PdfSignerRecord[],
  auditEvents: PdfAuditRecord[]
): Promise<void> {
  const navy = rgb(14 / 255, 35 / 255, 61 / 255);
  const gold = rgb(196 / 255, 152 / 255, 79 / 255);
  const slate = rgb(85 / 255, 95 / 255, 110 / 255);
  const lightPanel = rgb(247 / 255, 245 / 255, 240 / 255);
  const borderColor = rgb(221 / 255, 218 / 255, 213 / 255);

  const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 612;
  const pageHeight = 792;
  const margin = 42;
  const contentWidth = pageWidth - margin * 2;

  function addHeader(p: PDFPage, isContinuation: boolean) {
    p.drawRectangle({
      x: 0,
      y: pageHeight - 76,
      width: pageWidth,
      height: 76,
      color: navy,
    });
    p.drawRectangle({
      x: 0,
      y: pageHeight - 79,
      width: pageWidth,
      height: 3,
      color: gold,
    });
    p.drawText('GANETIKA CAPITAL PARTNERS', {
      x: margin,
      y: pageHeight - 32,
      size: 10,
      font: helveticaBold,
      color: gold,
    });
    p.drawText(
      isContinuation
        ? 'Certificate of Completion (Continued)'
        : 'Certificate of Electronic Execution & Audit Trail',
      {
        x: margin,
        y: pageHeight - 54,
        size: 16,
        font: helveticaBold,
        color: rgb(1, 1, 1),
      }
    );
  }

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  addHeader(page, false);
  let y = pageHeight - 104;

  // Envelope summary box
  page.drawRectangle({
    x: margin,
    y: y - 92,
    width: contentWidth,
    height: 92,
    color: lightPanel,
    borderColor,
    borderWidth: 1,
  });

  const metaRows: Array<[string, string]> = [
    ['Agreement Title', sanitizePdfText(envelope.title)],
    ['Envelope ID', sanitizePdfText(envelope.id)],
    [
      'Signing Order',
      envelope.signing_mode === 'sequential'
        ? 'Sequential (In Order)'
        : 'Parallel (Any Order)',
    ],
    ['Completed At', formatUtcTimestamp(envelope.completed_at)],
    ['Original SHA-256', sanitizePdfText(envelope.original_sha256)],
  ];

  let rowY = y - 18;
  for (const [label, val] of metaRows) {
    page.drawText(label + ':', {
      x: margin + 12,
      y: rowY,
      size: 8.5,
      font: helveticaBold,
      color: slate,
    });
    const fittedVal = fitTextToWidth(val, helvetica, contentWidth - 135, 8.5);
    page.drawText(fittedVal, {
      x: margin + 118,
      y: rowY,
      size: 8.5,
      font: helvetica,
      color: navy,
    });
    rowY -= 16;
  }

  y -= 114;

  // Signers Section
  page.drawText('SIGNER EXECUTION SUMMARY', {
    x: margin,
    y,
    size: 10,
    font: helveticaBold,
    color: navy,
  });
  y -= 8;
  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 1,
    color: gold,
  });
  y -= 16;

  const sortedSigners = [...signers].sort((a, b) => a.sign_order - b.sign_order);
  for (const s of sortedSigners) {
    if (y < 90) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      addHeader(page, true);
      y = pageHeight - 104;
    }

    page.drawRectangle({
      x: margin,
      y: y - 34,
      width: contentWidth,
      height: 36,
      color: lightPanel,
      borderColor,
      borderWidth: 0.75,
    });

    const titleLine = fitTextToWidth(
      `#${s.sign_order}  ${s.full_name} (${s.role.toUpperCase()})  -  ${s.email}`,
      helveticaBold,
      contentWidth - 20,
      9
    );
    page.drawText(titleLine, {
      x: margin + 10,
      y: y - 14,
      size: 9,
      font: helveticaBold,
      color: navy,
    });

    const detailLine = fitTextToWidth(
      `Status: ${s.status.toUpperCase()}   |   Signed: ${formatUtcTimestamp(s.signed_at)}   |   IP: ${s.signer_ip || 'N/A'}`,
      helvetica,
      contentWidth - 20,
      8
    );
    page.drawText(detailLine, {
      x: margin + 10,
      y: y - 27,
      size: 8,
      font: helvetica,
      color: slate,
    });

    y -= 42;
  }

  y -= 10;
  if (y < 110) {
    page = pdfDoc.addPage([pageWidth, pageHeight]);
    addHeader(page, true);
    y = pageHeight - 104;
  }

  // Audit Trail Section
  page.drawText('CHRONOLOGICAL AUDIT LOG', {
    x: margin,
    y,
    size: 10,
    font: helveticaBold,
    color: navy,
  });
  y -= 8;
  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 1,
    color: gold,
  });
  y -= 16;

  for (const ev of auditEvents) {
    if (y < 60) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      addHeader(page, true);
      y = pageHeight - 104;
    }

    const line = fitTextToWidth(
      `${formatUtcTimestamp(ev.created_at)}  |  ${ev.event_type}  |  ${ev.actor_email}  |  IP: ${ev.ip_address || '-'}`,
      helvetica,
      contentWidth,
      8
    );
    page.drawText(line, {
      x: margin,
      y,
      size: 8,
      font: helvetica,
      color: slate,
    });
    y -= 13;
  }

  // Footer note on final page
  page.drawText(
    'Verified electronic record sealed by Ganetika Capital Partners Portal.',
    {
      x: margin,
      y: 26,
      size: 7.5,
      font: helvetica,
      color: slate,
    }
  );
}
