// Extract only image/PSD files from a RAR into an output dir, with sanitized flat names.
const { createExtractorFromData } = require('node-unrar-js');
const fs = require('fs'); const path = require('path');
(async () => {
  const [src, outDir, prefix] = process.argv.slice(2);
  const data = Uint8Array.from(fs.readFileSync(src)).buffer;
  const ex = await createExtractorFromData({ data });
  const { files } = ex.extract({ files: (h) => !h.flags.directory && /\.(psd|png|tga)$/i.test(h.name) && h.unpSize < 250e6 });
  let n = 0;
  for (const f of files) {
    const base = path.basename(f.fileHeader.name).replace(/[^A-Za-z0-9._-]/g, '_');
    fs.writeFileSync(path.join(outDir, `${prefix}__${n++}__${base}`), Buffer.from(f.extraction));
  }
  console.log(n);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
