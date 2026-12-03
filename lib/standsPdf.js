// Cartelli A4 "dietroporta" per gli stand, generati dalla rotazione impostata in dashboard.
// Ogni pagina: nome dello stand in grande + quali squadre arrivano a ogni turno.
const path = require('path');
const PDFDocument = require('pdfkit');
const { TEAMS } = require('./teams');

const BLU = '#0b3a8c';
const BLU_SCURO = '#072660';
const BLU_CHIARO = '#1f5fc4';
const GIALLO = '#ffd200';
const GIALLO_SCURO = '#e6b800';
const TESTO = '#0b1b3a';
const GRIGIO = '#6b7a99';

const FONT_DIR = path.join(path.dirname(require.resolve('@fontsource/montserrat/package.json')), 'files');
const font = (w) => path.join(FONT_DIR, `montserrat-latin-${w}-normal.woff`);

const key = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Elenco degli stand (in ordine alfabetico) con, per ogni turno, le squadre che ci vanno. */
function standsFromRotation(rotation) {
  const turns = rotation[0].length;
  const map = new Map();
  rotation.forEach((row, team) =>
    row.forEach((where, t) => {
      if (!where) return;
      const k = key(where);
      if (!map.has(k)) map.set(k, { name: where.trim(), turns: Array.from({ length: turns }, () => []) });
      map.get(k).turns[t].push(team);
    })
  );
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'it', { numeric: true }));
}

// "Stand A1" -> { label: 'STAND', code: 'A1' } ; "Cappella" -> { label: '', code: 'Cappella' }
function splitName(name) {
  const m = name.match(/^stand\s+(.+)$/i);
  return m ? { label: 'STAND', code: m[1].toUpperCase() } : { label: '', code: name };
}

function standsPdf(res, rotation) {
  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: "ACR Sant'Achille - cartelli stand" } });
  doc.registerFont('M600', font(600));
  doc.registerFont('M700', font(700));
  doc.registerFont('M800', font(800));
  doc.registerFont('M900', font(900));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="cartelli-stand.pdf"');
  doc.pipe(res);

  const W = doc.page.width; // 595
  const H = doc.page.height; // 842
  const stands = standsFromRotation(rotation);
  if (!stands.length) {
    doc.font('M700').fontSize(18).fillColor(TESTO).text('Nessuno stand nella rotazione.', 60, 100);
    doc.end();
    return;
  }

  stands.forEach((st, idx) => {
    if (idx > 0) doc.addPage();
    const { label, code } = splitName(st.name);
    const shared = st.turns.some((t) => t.length > 1);

    // ---- Fascia blu in alto con decorazioni ----
    const bandH = 150;
    doc.rect(0, 0, W, bandH).fill(BLU);
    doc.save();
    doc.rect(0, 0, W, bandH).clip(); // le decorazioni restano dentro la fascia
    doc.circle(W - 40, -10, 150).fillOpacity(0.25).fill(BLU_CHIARO);
    doc.circle(W - 190, bandH + 20, 70).fillOpacity(0.18).fill(BLU_CHIARO);
    doc.circle(30, 20, 60).fillOpacity(0.12).fill('#ffffff');
    doc.restore();
    doc.rect(0, bandH, W, 10).fill(GIALLO);

    // logo
    doc.roundedRect(44, 46, 64, 64, 14).fill(GIALLO_SCURO);
    doc.roundedRect(44, 42, 64, 64, 14).fill(GIALLO);
    doc.font('M900').fontSize(22).fillColor(BLU).text('ACR', 44, 63, { width: 64, align: 'center', lineBreak: false });
    doc.font('M900').fontSize(26).fillColor('#ffffff').text("ACR Sant'Achille", 126, 52, { lineBreak: false });
    doc.font('M700').fontSize(11).fillColor('#ffffff').fillOpacity(0.85)
      .text('AZIONE CATTOLICA RAGAZZI', 127, 86, { characterSpacing: 2, lineBreak: false });
    doc.fillOpacity(1);

    // ---- Misure, per centrare il contenuto in verticale ----
    let size = code.length <= 2 ? 250 : code.length <= 4 ? 170 : 110;
    doc.font('M900');
    while (size > 40 && doc.fontSize(size).widthOfString(code) > W - 80) size -= 6;
    // altezza reale delle maiuscole e spazio vuoto che il PDF lascia sopra il testo
    const f = doc._font;
    const capH = ((f.capHeight || 700) / 1000) * size;
    const above = (((f.ascender || 968) - (f.capHeight || 700)) / 1000) * size;
    const textH = capH;
    const top = bandH + 10;
    const bottom = H - 80; // sopra i pallini colorati
    const head = (label ? 58 : 0) + textH + 34 + (shared ? 46 : 10);
    // righe dei turni: grandi se c'è spazio, altrimenti si stringono per stare nella pagina
    const rowH = Math.max(40, Math.min(78, (bottom - top - 40 - head - 64) / st.turns.length));
    const boxH = 64 + rowH * st.turns.length;
    const total = head + boxH;
    let y = top + Math.max(20, (bottom - top - total) / 2);

    // ---- Nome dello stand ----
    if (label) {
      doc.font('M800').fontSize(30).fillColor(GRIGIO)
        .text(label, 0, y, { width: W, align: 'center', characterSpacing: 14, lineBreak: false });
      y += 58;
    }
    // ombra gialla + testo blu (posizionati in base all'altezza reale delle lettere)
    const sh = Math.max(4, size / 32);
    doc.fontSize(size).fillColor(GIALLO).text(code, sh, y - above + sh, { width: W, align: 'center', lineBreak: false });
    doc.fontSize(size).fillColor(BLU).text(code, 0, y - above, { width: W, align: 'center', lineBreak: false });
    y += textH + 34;

    if (shared) {
      const tag = 'STAND A DUE SQUADRE';
      doc.font('M800').fontSize(13);
      const tw = doc.widthOfString(tag, { characterSpacing: 2 }) + 36;
      doc.roundedRect((W - tw) / 2, y, tw, 30, 15).fill(GIALLO);
      doc.fillColor(BLU_SCURO).text(tag, (W - tw) / 2, y + 8.5, { width: tw, align: 'center', characterSpacing: 2, lineBreak: false });
      y += 46;
    } else {
      y += 10;
    }

    // ---- Riquadro turni ----
    const boxX = 50;
    const boxW = W - 100;
    doc.roundedRect(boxX, y, boxW, boxH, 22).fill('#eef2fa');
    doc.font('M800').fontSize(14).fillColor(BLU)
      .text('CHI ARRIVA A OGNI TURNO', boxX + 26, y + 24, { characterSpacing: 1.5, lineBreak: false });
    let ry = y + 56;
    st.turns.forEach((teams, t) => {
      if (t > 0) doc.moveTo(boxX + 24, ry).lineTo(boxX + boxW - 24, ry).lineWidth(1).strokeColor('#d5ddec').stroke();
      const cy = ry + rowH / 2;
      // numero del turno
      doc.circle(boxX + 48, cy, 20).fill(BLU);
      doc.font('M900').fontSize(19).fillColor('#ffffff').text(String(t + 1), boxX + 28, cy - 12, { width: 40, align: 'center', lineBreak: false });
      doc.font('M700').fontSize(14).fillColor(GRIGIO).text(`Turno ${t + 1}`, boxX + 80, cy - 9, { lineBreak: false });
      // squadre
      let px = boxX + 160;
      if (!teams.length) {
        doc.font('M600').fontSize(14).fillColor(GRIGIO).text('— nessuna squadra —', px, cy - 9, { lineBreak: false });
      }
      teams.forEach((ti, k) => {
        const tm = TEAMS[ti];
        if (k > 0) {
          doc.font('M900').fontSize(18).fillColor(BLU).text('+', px - 2, cy - 12, { lineBreak: false });
          px += 18;
        }
        doc.font('M800').fontSize(teams.length > 1 ? 14 : 18);
        const pw = doc.widthOfString(tm.name) + (teams.length > 1 ? 24 : 34);
        const ph = teams.length > 1 ? 34 : 42;
        doc.roundedRect(px, cy - ph / 2, pw, ph, ph / 2).fill(tm.color);
        doc.fillColor(ti === 1 ? TESTO : '#ffffff') // testo scuro sul giallo
          .text(tm.name, px, cy - (teams.length > 1 ? 9 : 11.5), { width: pw, align: 'center', lineBreak: false });
        px += pw + 10;
      });
      ry += rowH;
    });

    // ---- Piè di pagina: pallini con i colori delle squadre ----
    const fy = H - 52;
    doc.rect(0, H - 22, W, 22).fill(BLU);
    const dots = TEAMS.length;
    const gap = 26;
    const start = W / 2 - ((dots - 1) * gap) / 2;
    TEAMS.forEach((tm, i) => doc.circle(start + i * gap, fy, 8).fill(tm.color));
  });

  doc.end();
}

module.exports = { standsPdf, standsFromRotation };
