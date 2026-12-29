/**
 * Synthetic example files for "Try an example": a photo with location and camera details,
 * a Word file with an author, comments and tracked changes, and a PDF with an author,
 * a sticky note and an attached file. All names and places are made up.
 */
import { strToU8, zipSync } from 'fflate';

/** Big-endian TIFF/EXIF with IFD0, Exif IFD, GPS IFD and an IFD1 thumbnail pointer. */
export function buildExif(o: { make: string; model: string; artist: string; software: string; date: string; lat: number; lon: number; orientation: number; serial: string; thumb?: Uint8Array }): Uint8Array {
  type Tag = { tag: number; type: number; count: number; data: number[] };
  const ascii = (tag: number, s: string): Tag => { const d = [...strToU8(s), 0]; return { tag, type: 2, count: d.length, data: d }; };
  const short = (tag: number, v: number): Tag => ({ tag, type: 3, count: 1, data: [v >> 8, v & 255, 0, 0] });
  const long = (tag: number, v: number): Tag => ({ tag, type: 4, count: 1, data: [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255] });
  const rat = (tag: number, vals: number[]): Tag => {
    const d: number[] = [];
    for (const v of vals) { const den = 10000, num = Math.round(v * den); d.push(num >>> 24, (num >> 16) & 255, (num >> 8) & 255, num & 255, 0, 0, den >> 8, den & 255); }
    return { tag, type: 5, count: vals.length, data: d };
  };
  const dms = (v: number) => { const a = Math.abs(v); const d = Math.floor(a); const m = Math.floor((a - d) * 60); return [d, m, (a - d - m / 60) * 3600]; };
  const out: number[] = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8];
  const put32 = (at: number, v: number) => { out[at] = v >>> 24; out[at + 1] = (v >> 16) & 255; out[at + 2] = (v >> 8) & 255; out[at + 3] = v & 255; };
  /** Writes an IFD at the current end; returns offsets of each entry's value field so pointers can be patched. */
  const writeIfd = (tags: Tag[]) => {
    const start = out.length;
    const n = tags.length;
    out.push(n >> 8, n & 255);
    const valueFields: number[] = [];
    let extra = start + 2 + n * 12 + 4;
    const blobs: number[][] = [];
    for (const t of tags) {
      out.push(t.tag >> 8, t.tag & 255, 0, t.type, t.count >>> 24, (t.count >> 16) & 255, (t.count >> 8) & 255, t.count & 255);
      valueFields.push(out.length);
      if (t.data.length <= 4) out.push(...t.data, ...Array(4 - t.data.length).fill(0));
      else { out.push(extra >>> 24, (extra >> 16) & 255, (extra >> 8) & 255, extra & 255); blobs.push(t.data); extra += t.data.length + (t.data.length & 1); }
    }
    const nextAt = out.length;
    out.push(0, 0, 0, 0);
    for (const bl of blobs) { out.push(...bl); if (bl.length & 1) out.push(0); }
    return { start, valueFields, nextAt };
  };
  const ifd0 = writeIfd([ascii(0x010f, o.make), ascii(0x0110, o.model), short(0x0112, o.orientation), ascii(0x0131, o.software), ascii(0x0132, o.date), ascii(0x013b, o.artist), long(0x8769, 0), long(0x8825, 0)]);
  const exifAt = out.length;
  writeIfd([ascii(0x9003, o.date), ascii(0xa431, o.serial)]);
  const gpsAt = out.length;
  writeIfd([ascii(1, o.lat < 0 ? 'S' : 'N'), rat(2, dms(o.lat)), ascii(3, o.lon < 0 ? 'W' : 'E'), rat(4, dms(o.lon)), { tag: 5, type: 1, count: 1, data: [0, 0, 0, 0] }, rat(6, [14])]);
  put32(ifd0.valueFields[6], exifAt);
  put32(ifd0.valueFields[7], gpsAt);
  if (o.thumb) {
    put32(ifd0.nextAt, out.length);
    const ifd1 = writeIfd([long(0x0201, 0), long(0x0202, o.thumb.length)]);
    put32(ifd1.valueFields[0], out.length);
    out.push(...o.thumb);
  }
  return Uint8Array.from(out);
}

/** Inserts EXIF, XMP and a comment right after the JPEG's SOI/JFIF. */
export function addJpegDetails(jpeg: Uint8Array, exif: Uint8Array, xmp: string, comment: string): Uint8Array {
  const seg = (marker: number, body: Uint8Array) => { const len = body.length + 2; return Uint8Array.from([0xff, marker, len >> 8, len & 255, ...body]); };
  const exifSeg = seg(0xe1, Uint8Array.from([...strToU8('Exif'), 0, 0, ...exif]));
  const xmpSeg = seg(0xe1, Uint8Array.from([...strToU8('http://ns.adobe.com/xap/1.0/'), 0, ...strToU8(xmp)]));
  const com = seg(0xfe, strToU8(comment));
  let at = 2;
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) at = 4 + ((jpeg[4] << 8) | jpeg[5]);
  const out = new Uint8Array(jpeg.length + exifSeg.length + xmpSeg.length + com.length);
  out.set(jpeg.subarray(0, at)); let o = at;
  for (const s of [exifSeg, xmpSeg, com]) { out.set(s, o); o += s.length; }
  out.set(jpeg.subarray(at), o);
  return out;
}

export const EXAMPLE_XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" xmp:CreatorTool="Example Photo Editor 3.1" photoshop:City="Example City"><dc:creator><rdf:Seq><rdf:li>A. Sample</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>`;

export function exampleExif(thumb?: Uint8Array) {
  return buildExif({ make: 'ExampleCam', model: 'ExampleCam Phone 12', artist: 'A. Sample', software: 'Example Photo Editor 3.1', date: '2026:12:20 18:42:07', lat: 48.85837, lon: 2.29448, orientation: 6, serial: 'EX-0042-TEST', thumb });
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
/** A Word file with an author, company, a custom property, two comments and tracked changes. */
export function exampleDocx(): Uint8Array {
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W}><w:body>
<w:p><w:r><w:t>Quote for the Sample family's garden makeover.</w:t></w:r></w:p>
<w:p><w:commentRangeStart w:id="0"/><w:r><w:t xml:space="preserve">Total price: </w:t></w:r><w:del w:id="10" w:author="B. Example" w:date="2026-12-18T10:00:00Z"><w:r><w:delText>$1,450</w:delText></w:r></w:del><w:ins w:id="11" w:author="B. Example" w:date="2026-12-18T10:01:00Z"><w:r><w:t>$1,650</w:t></w:r></w:ins><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>
<w:p><w:r><w:rPr><w:b/><w:rPrChange w:id="12" w:author="B. Example" w:date="2026-12-18T10:02:00Z"><w:rPr/></w:rPrChange></w:rPr><w:t>Valid until 31 January.</w:t></w:r><w:r><w:commentReference w:id="1"/></w:r></w:p>
<w:sectPr/></w:body></w:document>`;
  const comments = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:comments ${W}><w:comment w:id="0" w:author="A. Sample" w:initials="AS"><w:p><w:r><w:t>Our cost is $1,100 — don't go below $1,400.</w:t></w:r></w:p></w:comment><w:comment w:id="1" w:author="B. Example" w:initials="BE"><w:p><w:r><w:t>Check with the manager before sending.</w:t></w:r></w:p></w:comment></w:comments>`;
  const files = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/><Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>`,
    'word/document.xml': doc,
    'word/comments.xml': comments,
    'word/_rels/document.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>`,
    'docProps/core.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Garden quote — internal draft</dc:title><dc:creator>A. Sample</dc:creator><cp:lastModifiedBy>B. Example</cp:lastModifiedBy><cp:revision>14</cp:revision><cp:lastPrinted>2026-12-17T09:00:00Z</cp:lastPrinted><dcterms:created xsi:type="dcterms:W3CDTF">2026-12-10T08:00:00Z</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">2026-12-18T10:02:00Z</dcterms:modified></cp:coreProperties>`,
    'docProps/app.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Template>Normal.dotm</Template><TotalTime>187</TotalTime><Application>Microsoft Office Word</Application><Company>Example Company Ltd</Company><Manager>C. Demo</Manager></Properties>`,
    'docProps/custom.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="Client"><vt:lpwstr>Sample family</vt:lpwstr></property></Properties>`,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}

/** A PDF with an author, XMP, a sticky note and an attached spreadsheet (built with pdf-lib). */
export async function examplePdf(): Promise<Uint8Array> {
  const L = await import('pdf-lib');
  const doc = await L.PDFDocument.create();
  const page = doc.addPage([420, 300]);
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  page.drawText('Price list — example', { x: 30, y: 250, size: 18, font });
  page.drawText('Desk lamp: $95   Office chair: $240', { x: 30, y: 215, size: 12, font });
  doc.setAuthor('A. Sample'); doc.setTitle('Price list — internal'); doc.setCreator('Example Office Suite'); doc.setProducer('Example PDF Maker 2.0');
  doc.setKeywords(['prices', 'internal']);
  const ctx = doc.context;
  const note = ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [300, 240, 320, 260], Contents: L.PDFHexString.fromText('Trade price is 20% lower — do not share'), T: L.PDFHexString.fromText('B. Example'), Open: false });
  const link = ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [30, 180, 200, 195], A: { S: 'URI', URI: L.PDFString.of('https://shop.example/prices') } });
  page.node.set(L.PDFName.of('Annots'), ctx.obj([ctx.register(note), ctx.register(link)]));
  const xmp = ctx.stream('<x:xmpmeta xmlns:x="adobe:ns:meta/"><dc:creator>A. Sample</dc:creator></x:xmpmeta>', { Type: 'Metadata', Subtype: 'XML' });
  doc.catalog.set(L.PDFName.of('Metadata'), ctx.register(xmp));
  await doc.attach(strToU8('Item,Cost\nDesk lamp,65\n'), 'internal-costs.csv', { mimeType: 'text/csv', description: 'Cost sheet' });
  return doc.save({ useObjectStreams: false });
}
