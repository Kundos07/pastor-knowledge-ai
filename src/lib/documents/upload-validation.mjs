import { createHash, randomUUID } from "node:crypto";

export const MAX_TEACHING_UPLOAD_BYTES = 4 * 1024 * 1024;
export const TEACHING_ORIGINALS_BUCKET = "teaching-originals";

const MIME_TYPES = Object.freeze({
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
});

export class TeachingUploadValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "TeachingUploadValidationError";
  }
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validateFilename(filename) {
  if (
    typeof filename !== "string" ||
    filename.length > 255 ||
    filename === "." ||
    filename === ".." ||
    /[\\/\u0000-\u001f\u007f]/u.test(filename)
  ) {
    throw new TeachingUploadValidationError("Use a safe PDF or DOCX filename.");
  }

  const extension = filename.split(".").at(-1)?.toLowerCase();
  if (extension !== "pdf" && extension !== "docx") {
    throw new TeachingUploadValidationError("Only PDF and DOCX files are supported.");
  }
  return extension;
}

function validateDocxArchive(bytes) {
  const minimumEocdLength = 22;
  const maximumCommentLength = 65_535;
  const searchStart = Math.max(0, bytes.length - minimumEocdLength - maximumCommentLength);
  let eocdOffset = -1;

  for (let offset = bytes.length - minimumEocdLength; offset >= searchStart; offset -= 1) {
    if (bytes.readUInt32LE(offset) === 0x06054b50) {
      eocdOffset = offset;
      break;
    }
  }

  if (eocdOffset < 0 || eocdOffset + minimumEocdLength > bytes.length) {
    throw new TeachingUploadValidationError("The DOCX file is not a valid document archive.");
  }

  const diskNumber = bytes.readUInt16LE(eocdOffset + 4);
  const centralDirectoryDisk = bytes.readUInt16LE(eocdOffset + 6);
  const entriesOnDisk = bytes.readUInt16LE(eocdOffset + 8);
  const entryCount = bytes.readUInt16LE(eocdOffset + 10);
  const centralDirectorySize = bytes.readUInt32LE(eocdOffset + 12);
  const centralDirectoryOffset = bytes.readUInt32LE(eocdOffset + 16);
  const commentLength = bytes.readUInt16LE(eocdOffset + 20);

  if (
    diskNumber !== 0 ||
    centralDirectoryDisk !== 0 ||
    entriesOnDisk !== entryCount ||
    entryCount === 0 ||
    entryCount === 0xffff ||
    centralDirectoryOffset === 0xffffffff ||
    centralDirectorySize === 0xffffffff ||
    eocdOffset + minimumEocdLength + commentLength !== bytes.length ||
    centralDirectoryOffset + centralDirectorySize !== eocdOffset ||
    entryCount > 2_000
  ) {
    throw new TeachingUploadValidationError("The DOCX file is not a supported document archive.");
  }

  const requiredEntries = new Set(["[Content_Types].xml", "word/document.xml"]);
  const entryNames = new Set();
  let offset = centralDirectoryOffset;
  let totalUncompressedBytes = 0;

  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > eocdOffset || bytes.readUInt32LE(offset) !== 0x02014b50) {
      throw new TeachingUploadValidationError("The DOCX file contains an invalid archive directory.");
    }

    const flags = bytes.readUInt16LE(offset + 8);
    const compressionMethod = bytes.readUInt16LE(offset + 10);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const uncompressedSize = bytes.readUInt32LE(offset + 24);
    const filenameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const fileCommentLength = bytes.readUInt16LE(offset + 32);
    const diskStart = bytes.readUInt16LE(offset + 34);
    const localHeaderOffset = bytes.readUInt32LE(offset + 42);
    const entryEnd = offset + 46 + filenameLength + extraLength + fileCommentLength;

    if (
      entryEnd > eocdOffset ||
      diskStart !== 0 ||
      (flags & 0x0001) !== 0 ||
      (compressionMethod !== 0 && compressionMethod !== 8) ||
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset + 30 > centralDirectoryOffset
    ) {
      throw new TeachingUploadValidationError("The DOCX file uses an unsupported archive feature.");
    }

    const filenameBytes = bytes.subarray(offset + 46, offset + 46 + filenameLength);
    const filename = filenameBytes.toString("utf8");
    const localFilenameLength = bytes.readUInt16LE(localHeaderOffset + 26);
    const localExtraLength = bytes.readUInt16LE(localHeaderOffset + 28);
    const localFilenameStart = localHeaderOffset + 30;
    const localFilenameEnd = localFilenameStart + localFilenameLength;
    const dataStart = localFilenameEnd + localExtraLength;
    const dataEnd = dataStart + compressedSize;

    if (
      bytes.readUInt32LE(localHeaderOffset) !== 0x04034b50 ||
      localFilenameLength !== filenameLength ||
      !bytes.subarray(localFilenameStart, localFilenameEnd).equals(filenameBytes) ||
      dataEnd > centralDirectoryOffset ||
      filename.startsWith("/") ||
      filename.includes("\\") ||
      filename.split("/").some((part) => part === "." || part === "..") ||
      entryNames.has(filename)
    ) {
      throw new TeachingUploadValidationError("The DOCX file contains an unsafe or invalid archive entry.");
    }

    entryNames.add(filename);
    requiredEntries.delete(filename);
    totalUncompressedBytes += uncompressedSize;
    if (totalUncompressedBytes > 64 * 1024 * 1024) {
      throw new TeachingUploadValidationError("The DOCX contents exceed the supported size.");
    }

    offset = entryEnd;
  }

  if (offset !== centralDirectoryOffset + centralDirectorySize || requiredEntries.size > 0) {
    throw new TeachingUploadValidationError("The DOCX file is missing required document contents.");
  }
}

export async function validateTeachingUpload({ file, title, teachingDate }) {
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  if (!cleanTitle || cleanTitle.length > 200 || /[\u0000-\u001f\u007f]/u.test(cleanTitle)) {
    throw new TeachingUploadValidationError("Enter a title of 1 to 200 characters.");
  }

  const cleanDate = typeof teachingDate === "string" ? teachingDate.trim() : "";
  if (cleanDate && !isValidDate(cleanDate)) {
    throw new TeachingUploadValidationError("Enter a valid teaching date.");
  }

  if (
    !file ||
    typeof file.arrayBuffer !== "function" ||
    !Number.isSafeInteger(file.size) ||
    file.size <= 0 ||
    file.size > MAX_TEACHING_UPLOAD_BYTES
  ) {
    throw new TeachingUploadValidationError("Choose a file smaller than 4 MiB.");
  }

  const extension = validateFilename(file.name);
  const expectedMimeType = MIME_TYPES[extension];
  const declaredMimeType = typeof file.type === "string" ? file.type.toLowerCase() : "";
  if (
    declaredMimeType &&
    declaredMimeType !== "application/octet-stream" &&
    declaredMimeType !== expectedMimeType
  ) {
    throw new TeachingUploadValidationError("The filename and declared file type do not match.");
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  if (extension === "pdf") {
    if (bytes.length !== file.size || !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
      throw new TeachingUploadValidationError("The file does not contain a valid PDF signature.");
    }
  } else {
    if (bytes.length !== file.size || bytes.readUInt32LE(0) !== 0x04034b50) {
      throw new TeachingUploadValidationError("The file does not contain a valid DOCX archive.");
    }
    validateDocxArchive(bytes);
  }

  const contentHash = createHash("sha256").update(bytes).digest("hex");
  return {
    title: cleanTitle,
    teachingDate: cleanDate || null,
    extension,
    filename: file.name,
    contentType: expectedMimeType,
    contentHash,
    storageKey: `uploads/${contentHash}-${randomUUID()}.${extension}`,
    bytes,
  };
}
