export const limit = 200000;
export async function extract(file) {
  if (file.size > 5 * 1024 * 1024) throw Error('Choose a file smaller than 5 MB.');
  const ext = file.name.split('.').pop().toLowerCase();
  if (ext === 'txt') return file.text();
  if (ext === 'docx') {
    const { unzipSync, strFromU8 } = await import('/vendor/zip.mjs');
    const path = 'word/document.xml';
    const parts = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter: (entry) => entry.name === path && entry.originalSize < 8000000,
    });
    if (!parts[path]) throw Error('The document could not be read. Paste its text instead.');
    const doc = new DOMParser().parseFromString(strFromU8(parts[path]), 'application/xml');
    const paragraphs = [...doc.getElementsByTagNameNS('*', 'p')];
    return paragraphs
      .map((p) => [...p.getElementsByTagNameNS('*', 't')].map((n) => n.textContent).join(''))
      .join('\n');
  }
  if (ext === 'pdf') {
    const pdf = await import('/vendor/pdf.mjs');
    pdf.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.mjs';
    const task = pdf.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      isEvalSupported: false,
      useSystemFonts: true,
    });
    try {
      const document = await task.promise;
      if (document.numPages > 100) throw Error('Choose a résumé with fewer than 101 pages.');
      let text = '';
      for (let page = 1; page <= document.numPages; page++) {
        const content = await (await document.getPage(page)).getTextContent();
        text += content.items.map((item) => item.str || '').join(' ') + '\n';
        if (text.length > limit) throw Error('Choose a shorter résumé.');
      }
      return text;
    } finally {
      await task.destroy();
    }
  }
  throw Error('Choose a PDF, DOCX or TXT file.');
}
