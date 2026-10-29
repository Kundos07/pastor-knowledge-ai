import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_TEACHING_UPLOAD_BYTES,
  TeachingUploadValidationError,
  validateTeachingUpload,
} from "./upload-validation.mjs";

function fakeFile(name, bytes, type) {
  const contents = Buffer.from(bytes);
  return {
    name,
    size: contents.length,
    type,
    arrayBuffer: async () =>
      contents.buffer.slice(
        contents.byteOffset,
        contents.byteOffset + contents.byteLength,
      ),
  };
}

function createStoredZip(entries) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  for (const [filename, value] of entries) {
    const name = Buffer.from(filename);
    const content = Buffer.from(value);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    localParts.push(local, content);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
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

test("validates PDF signature, extension, MIME, metadata, and creates a safe hash key", async () => {
  const result = await validateTeachingUpload({
    file: fakeFile("message.pdf", "%PDF-1.7\napproved teaching", "application/pdf"),
    title: "  Sunday Teaching  ",
    teachingDate: "2026-07-12",
  });

  assert.equal(result.title, "Sunday Teaching");
  assert.equal(result.teachingDate, "2026-07-12");
  assert.equal(result.contentType, "application/pdf");
  assert.match(result.contentHash, /^[0-9a-f]{64}$/u);
  assert.match(
    result.storageKey,
    new RegExp(`^uploads/${result.contentHash}-[0-9a-f-]{36}\\.pdf$`, "u"),
  );
  assert.doesNotMatch(result.storageKey, /\.\.|\\/u);
});

test("accepts a structurally valid DOCX archive with required document parts", async () => {
  const docx = createStoredZip([
    ["[Content_Types].xml", "<Types/>"],
    ["word/document.xml", "<document/>"],
  ]);
  const result = await validateTeachingUpload({
    file: fakeFile(
      "teaching.docx",
      docx,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
    title: "Teaching",
    teachingDate: "",
  });
  assert.equal(result.extension, "docx");
});

test("rejects unsafe filenames, mismatched MIME or signatures, invalid dates, and oversized files", async () => {
  const cases = [
    {
      input: {
        file: fakeFile("../message.pdf", "%PDF-test", "application/pdf"),
        title: "Teaching",
        teachingDate: "",
      },
      message: /safe PDF or DOCX filename/u,
    },
    {
      input: {
        file: fakeFile("message.pdf", "%PDF-test", "text/plain"),
        title: "Teaching",
        teachingDate: "",
      },
      message: /declared file type do not match/u,
    },
    {
      input: {
        file: fakeFile("message.pdf", "not a pdf", "application/pdf"),
        title: "Teaching",
        teachingDate: "",
      },
      message: /PDF signature/u,
    },
    {
      input: {
        file: fakeFile("teaching.docx", "PK\u0003\u0004broken", "application/zip"),
        title: "Teaching",
        teachingDate: "",
      },
      message: /declared file type do not match/u,
    },
    {
      input: {
        file: fakeFile("message.pdf", "%PDF-test", "application/pdf"),
        title: "Teaching",
        teachingDate: "2026-02-30",
      },
      message: /valid teaching date/u,
    },
    {
      input: {
        file: {
          ...fakeFile("message.pdf", "%PDF-test", "application/pdf"),
          size: MAX_TEACHING_UPLOAD_BYTES + 1,
        },
        title: "Teaching",
        teachingDate: "",
      },
      message: /smaller than 4 MiB/u,
    },
  ];

  for (const { input, message } of cases) {
    await assert.rejects(() => validateTeachingUpload(input), {
      name: "TeachingUploadValidationError",
      message,
    });
  }
});

test("rejects DOCX archives without the document's required XML parts", async () => {
  const incompleteDocx = createStoredZip([["other.xml", "<root/>"]]);
  await assert.rejects(
    () =>
      validateTeachingUpload({
        file: fakeFile("teaching.docx", incompleteDocx, ""),
        title: "Teaching",
        teachingDate: "",
      }),
    TeachingUploadValidationError,
  );
});
