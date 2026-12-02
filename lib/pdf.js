// PDF A4 con i bigliettini da ritagliare: nome, codice grande, QR e indirizzo.
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');

const MM = 72 / 25.4;
const COLS = 3;
const ROWS = 8;
const MARGIN = 10 * MM;

async function codesPdf(res, people, joinUrl) {
  const qr = await QRCode.toBuffer(joinUrl, { margin: 0, width: 300, color: { dark: '#0b2d6b', light: '#ffffff' } });
  const shortUrl = joinUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');

  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: "ACR Sant'Achille - codici ragazzi" } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="codici-ragazzi.pdf"');
  doc.pipe(res);

  const W = doc.page.width;
  const H = doc.page.height;
  const header = 12 * MM;
  const cellW = (W - 2 * MARGIN) / COLS;
  const cellH = (H - 2 * MARGIN - header) / ROWS;
  const perPage = COLS * ROWS;
  const pages = Math.max(1, Math.ceil(people.length / perPage));

  for (let page = 0; page < pages; page++) {
    if (page > 0) doc.addPage();
    doc.fillColor('#0b3a8c').font('Helvetica-Bold').fontSize(12)
      .text("ACR Sant'Achille  ·  codici di accesso", MARGIN, MARGIN, { lineBreak: false });
    doc.fillColor('#6b7a99').font('Helvetica').fontSize(9)
      .text(`Ritaglia lungo le linee tratteggiate  ·  pagina ${page + 1}/${pages}`, MARGIN, MARGIN + 2, {
        width: W - 2 * MARGIN, align: 'right', lineBreak: false,
      });

    const slice = people.slice(page * perPage, (page + 1) * perPage);
    slice.forEach((p, i) => {
      const x = MARGIN + (i % COLS) * cellW;
      const y = MARGIN + header + Math.floor(i / COLS) * cellH;
      // bordo tratteggiato per il taglio
      doc.save().lineWidth(0.6).dash(3, { space: 3 }).strokeColor('#9aa5bb').rect(x, y, cellW, cellH).stroke().restore();
      // striscia gialla AC
      doc.rect(x + 0.6, y + 0.6, 2.2 * MM, cellH - 1.2).fill('#ffd200');

      const pad = 3.5 * MM;
      const qrSize = 19 * MM;
      doc.image(qr, x + pad + 1.5 * MM, y + (cellH - qrSize) / 2, { width: qrSize, height: qrSize });

      const tx = x + pad + 1.5 * MM + qrSize + 3 * MM;
      const tw = x + cellW - tx - 2 * MM;
      // nome su massimo due righe (nomi doppi e cognomi lunghi)
      doc.fillColor('#0b1b3a').font('Helvetica-Bold').fontSize(8.5)
        .text(p.name, tx, y + pad, { width: tw, height: 21, ellipsis: true, lineGap: 0 });
      doc.fillColor('#0b3a8c').font('Helvetica-Bold').fontSize(24)
        .text(p.code, tx, y + pad + 23, { width: tw, characterSpacing: 2, lineBreak: false });
      doc.fillColor('#6b7a99').font('Helvetica').fontSize(6.5)
        .text(shortUrl, tx, y + cellH - pad - 7, { width: tw, ellipsis: true, lineBreak: false });
    });
  }
  doc.end();
}

module.exports = { codesPdf };
