import assert from "node:assert/strict";
import test from "node:test";
import {
  extractPdf,
  extractTeachingContent,
  safePdfErrorName,
  splitExtractedTeaching,
  TeachingProcessingError,
} from "./processing.mjs";

test("classifies only allowlisted PDF.js error names", () => {
  assert.equal(safePdfErrorName({ name: "InvalidPDFException" }), "InvalidPDFException");
  assert.equal(safePdfErrorName({ name: "PasswordException" }), "PasswordException");
  assert.equal(
    safePdfErrorName({
      name: "PrivateDocumentError",
      message: "Sensitive teaching text must not be logged.",
    }),
    "unknown",
  );
  assert.equal(safePdfErrorName(null), "unknown");
});

test("rejects invalid PDF byte inputs before loading", async () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalConsoleError = console.error;
  const logs = [];
  process.env.NODE_ENV = "development";
  console.error = (...args) => logs.push(args);

  try {
    for (const bytes of [null, "", Buffer.alloc(0), Buffer.from("not a PDF"), new ArrayBuffer(0)]) {
      let loaderCalled = false;
      await assert.rejects(
        () =>
          extractPdf(bytes, () => {
            loaderCalled = true;
          }),
        (error) =>
          error instanceof TeachingProcessingError &&
          error.code === "extraction_failed" &&
          error.message === "The PDF could not be processed. Verify the file and retry.",
      );
      assert.equal(loaderCalled, false);
    }

    assert.deepEqual(
      logs.map(([, diagnostic]) => diagnostic),
      Array(5).fill({
        stage: "input_validation",
        classification: "input_invalid",
        errorName: "unknown",
      }),
    );
    assert.doesNotMatch(JSON.stringify(logs), /not a PDF/u);
  } finally {
    console.error = originalConsoleError;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
});

test("accepts non-empty Uint8Array and ArrayBuffer PDF inputs", async () => {
  const pdfBytes = Uint8Array.from("%PDF-test", (character) =>
    character.charCodeAt(0),
  );
  const inputs = [pdfBytes, pdfBytes.buffer];

  for (const bytes of inputs) {
    let receivedData;
    const pages = await extractPdf(bytes, (parameters) => {
      receivedData = parameters.data;
      return {
        promise: Promise.resolve({ numPages: 0 }),
        destroy: async () => {},
      };
    });

    assert.deepEqual([...receivedData], [...pdfBytes]);
    assert.deepEqual(pages, []);
  }
});

test("logs fixed PDF extraction stages and allowlisted error names in development", async () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalConsoleError = console.error;
  const logs = [];
  process.env.NODE_ENV = "development";
  console.error = (...args) => logs.push(args);

  const invalidPdfError = Object.assign(new Error("Sensitive PDF details"), {
    name: "InvalidPDFException",
  });
  const passwordError = Object.assign(new Error("Sensitive password details"), {
    name: "PasswordException",
  });
  const runtimeError = Object.assign(new Error("Sensitive runtime details"), {
    code: "ERR_MODULE_NOT_FOUND",
  });
  const unknownCodeError = Object.assign(new Error("Sensitive unknown details"), {
    code: "PRIVATE_ERROR_CODE",
  });
  const cases = [
    {
      stage: "get_document",
      classification: "load_sync_error",
      load: () => {
        throw invalidPdfError;
      },
    },
    {
      stage: "load",
      classification: "pdfjs_error",
      load: () => ({ promise: Promise.reject(passwordError), destroy: async () => {} }),
    },
    {
      stage: "get_page",
      classification: "pdfjs_error",
      load: () => ({
        promise: Promise.resolve({
          numPages: 1,
          getPage: async () => {
            throw invalidPdfError;
          },
        }),
        destroy: async () => {},
      }),
    },
    {
      stage: "get_text_content",
      classification: "pdfjs_error",
      load: () => ({
        promise: Promise.resolve({
          numPages: 1,
          getPage: async () => ({
            getTextContent: async () => {
              throw passwordError;
            },
          }),
        }),
        destroy: async () => {},
      }),
    },
    {
      stage: "convert_text",
      classification: "unknown",
      load: () => ({
        promise: Promise.resolve({
          numPages: 1,
          getPage: async () => ({
            getTextContent: async () => ({ items: [null] }),
          }),
        }),
        destroy: async () => {},
      }),
    },
    {
      stage: "load",
      classification: "runtime_error",
      load: () => ({
        promise: Promise.reject(runtimeError),
        destroy: async () => {},
      }),
    },
    {
      stage: "load",
      classification: "load_async_error",
      load: () => ({
        promise: Promise.reject(unknownCodeError),
        destroy: async () => {},
      }),
    },
    {
      stage: "load",
      classification: "unknown",
      load: () => ({
        promise: Promise.reject("Sensitive thrown value"),
        destroy: async () => {},
      }),
    },
  ];

  try {
    for (const { load } of cases) {
      await assert.rejects(() => extractPdf(Buffer.from("%PDF-test"), load));
    }
    assert.deepEqual(
      logs.map(([, diagnostic]) => diagnostic),
      [
        { stage: "get_document", classification: "load_sync_error", errorName: "InvalidPDFException" },
        { stage: "load", classification: "pdfjs_error", errorName: "PasswordException" },
        { stage: "get_page", classification: "pdfjs_error", errorName: "InvalidPDFException" },
        { stage: "get_text_content", classification: "pdfjs_error", errorName: "PasswordException" },
        { stage: "convert_text", classification: "unknown", errorName: "unknown" },
        { stage: "load", classification: "runtime_error", errorName: "unknown" },
        { stage: "load", classification: "load_async_error", errorName: "unknown" },
        { stage: "load", classification: "unknown", errorName: "unknown" },
      ],
    );
    assert.deepEqual(
      logs.map(([, diagnostic]) => diagnostic.stage),
      cases.map(({ stage }) => stage),
    );
    assert.doesNotMatch(JSON.stringify(logs), /Sensitive/u);
  } finally {
    console.error = originalConsoleError;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
});

test("preserves synchronous and asynchronous PDF loading errors as causes", async () => {
  const errors = [
    new Error("Sensitive synchronous details"),
    new Error("Sensitive asynchronous details"),
  ];
  const loaders = [
    () => {
      throw errors[0];
    },
    () => ({
      promise: Promise.reject(errors[1]),
      destroy: async () => {},
    }),
  ];

  for (const [index, load] of loaders.entries()) {
    await assert.rejects(
      () => extractPdf(Buffer.from("%PDF-test"), load),
      (error) =>
        error instanceof TeachingProcessingError &&
        error.code === "extraction_failed" &&
        error.cause === errors[index],
    );
  }
});

test("reports cleanup failures and preserves an earlier extraction error", async () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalConsoleError = console.error;
  const logs = [];
  process.env.NODE_ENV = "development";
  console.error = (...args) => logs.push(args);

  const extractionError = Object.assign(new Error("Sensitive primary details"), {
    name: "InvalidPDFException",
  });
  const cleanupError = Object.assign(new Error("Sensitive cleanup details"), {
    name: "PasswordException",
  });
  const load = () => ({
    promise: Promise.reject(extractionError),
    destroy: async () => {
      throw cleanupError;
    },
  });

  try {
    await assert.rejects(
      () => extractPdf(Buffer.from("%PDF-test"), load),
      (error) => error.code === "extraction_failed" && error.cause === extractionError,
    );
    assert.deepEqual(
      logs.map(([, diagnostic]) => diagnostic),
      [
        { stage: "load", classification: "pdfjs_error", errorName: "InvalidPDFException" },
        { stage: "destroy", classification: "pdfjs_error", errorName: "PasswordException" },
      ],
    );
    assert.doesNotMatch(JSON.stringify(logs), /Sensitive/u);

    logs.length = 0;
    await assert.rejects(
      () =>
        extractPdf(Buffer.from("%PDF-test"), () => ({
          promise: Promise.resolve({ numPages: 0 }),
          destroy: async () => {
            throw cleanupError;
          },
        })),
      (error) =>
        error.code === "extraction_failed" && error.cause === cleanupError,
    );
    assert.deepEqual(logs, [
      [
        "PDF extraction failed",
        { stage: "destroy", classification: "pdfjs_error", errorName: "PasswordException" },
      ],
    ]);
  } finally {
    console.error = originalConsoleError;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
});

function createPdf(text) {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let document = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(document));
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(document);
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    document += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(document);
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createDocx(entries) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;
  for (const [filename, value] of entries) {
    const name = Buffer.from(filename);
    const content = Buffer.from(value);
    const checksum = crc32(content);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    localParts.push(local, content);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(content.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(localOffset, 42);
    name.copy(central, 46);
    centralParts.push(central);
    localOffset += local.length + content.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

function createMinimalDocx(text) {
  const paragraphs = text
    .split("\n")
    .map(
      (paragraph) =>
        `<w:p><w:r><w:t>${paragraph}</w:t></w:r></w:p>`,
    )
    .join("");
  return createDocx([
    [
      "[Content_Types].xml",
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ],
    [
      "_rels/.rels",
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ],
    [
      "word/document.xml",
      `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}<w:sectPr/></w:body></w:document>`,
    ],
  ]);
}

test("extracts PDF text and keeps its source page metadata", async () => {
  const result = await extractTeachingContent({
    bytes: createPdf("Grace and mercy are the focus"),
    filename: "teaching.pdf",
    revisionId: "revision-1",
  });

  assert.match(result.extractedText, /Grace and mercy/u);
  assert.equal(result.passages.length, 1);
  assert.equal(result.passages[0].pageStart, 1);
  assert.equal(result.passages[0].pageEnd, 1);
  assert.equal(result.passages[0].id, "revision-1:0");
});

test("extracts DOCX text and preserves heading/section metadata", async () => {
  const result = await extractTeachingContent({
    bytes: createMinimalDocx(
      "The Promise of Mercy\nGrace and mercy remain central to this teaching.",
    ),
    filename: "teaching.docx",
    revisionId: "revision-2",
  });

  assert.match(result.extractedText, /The Promise of Mercy/u);
  assert.equal(result.passages.length, 1);
  assert.equal(result.passages[0].pageStart, null);
  assert.match(result.passages[0].section, /The Promise of Mercy/u);
});

test("splits long text without losing page and section identity", () => {
  const longText = `${"Grace and mercy support the teaching. ".repeat(45)}`;
  const passages = splitExtractedTeaching(
    [{ pageNumber: 7, text: `The Promise of Mercy\n\n${longText}` }],
    "revision-3",
    400,
  );

  assert.ok(passages.length > 1);
  assert.ok(passages.every((passage, index) => passage.passageIndex === index));
  assert.ok(passages.every((passage) => passage.pageStart === 7));
  assert.ok(passages.every((passage) => passage.section === "The Promise of Mercy"));
});

test("rejects unsupported, empty, and unreadable content without exposing source text", async () => {
  await assert.rejects(
    () =>
      extractTeachingContent({
        bytes: Buffer.from("private contents"),
        filename: "teaching.txt",
        revisionId: "revision-4",
      }),
    (error) =>
      error instanceof TeachingProcessingError &&
      error.code === "unsupported_content" &&
      !error.message.includes("private contents"),
  );
  await assert.rejects(
    () =>
      extractTeachingContent({
        bytes: Buffer.alloc(0),
        filename: "teaching.pdf",
        revisionId: "revision-4",
      }),
    { code: "invalid_document" },
  );
  await assert.rejects(
    () =>
      extractTeachingContent({
        bytes: Buffer.from("%PDF-invalid"),
        filename: "teaching.pdf",
        revisionId: "revision-4",
      }),
    (error) =>
      error.code === "extraction_failed" &&
      error.message === "The PDF could not be processed. Verify the file and retry." &&
      error.cause instanceof Error,
  );
});
