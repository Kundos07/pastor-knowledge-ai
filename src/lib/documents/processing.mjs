import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import mammoth from "mammoth";
import { parseTeachingPassages } from "../../../scripts/knowledge-retrieval.mjs";

const MAX_EXTRACTED_TEXT_LENGTH = 2 * 1024 * 1024;
const MAX_PDF_PAGES = 300;
const MAX_PASSAGES = 3_000;
const SAFE_PDF_ERROR_NAMES = new Set([
  "InvalidPDFException",
  "PasswordException",
  "ResponseException",
  "UnknownErrorException",
  "AbortException",
  "FormatError",
]);
const SAFE_PDF_RUNTIME_ERROR_CODES = new Set([
  "ERR_INVALID_MODULE_SPECIFIER",
  "ERR_INVALID_PACKAGE_CONFIG",
  "ERR_MODULE_NOT_FOUND",
  "ERR_PACKAGE_PATH_NOT_EXPORTED",
  "ERR_REQUIRE_ESM",
  "ERR_UNKNOWN_FILE_EXTENSION",
  "ERR_UNSUPPORTED_DIR_IMPORT",
  "ERR_WORKER_INIT_FAILED",
]);

export function safePdfErrorName(error) {
  return error &&
    typeof error === "object" &&
    SAFE_PDF_ERROR_NAMES.has(error.name)
    ? error.name
    : "unknown";
}

function splitPlainText(text, maxLength) {
  const passages = [];
  let remainder = text.trim();
  while (remainder.length > maxLength) {
    let splitAt = remainder.lastIndexOf(" ", maxLength);
    if (splitAt < Math.floor(maxLength / 2)) {
      splitAt = remainder.indexOf(" ", maxLength);
    }
    if (splitAt <= 0) break;
    passages.push(remainder.slice(0, splitAt).trim());
    remainder = remainder.slice(splitAt).trim();
  }
  if (remainder) passages.push(remainder);
  return passages;
}

export class TeachingProcessingError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "TeachingProcessingError";
    this.code = code;
  }
}

function extractPdfPageText(items) {
  let text = "";
  let previousItem;

  for (const item of items) {
    if (!("str" in item) || !item.str) continue;

    if (previousItem) {
      const verticalGap = Math.abs(item.transform[5] - previousItem.transform[5]);
      const sameLine = verticalGap <= Math.max(1.5, previousItem.height * 0.3);

      if (sameLine) {
        const horizontalGap =
          item.transform[4] -
          (previousItem.transform[4] + previousItem.width);
        if (
          horizontalGap > Math.max(1.5, previousItem.height * 0.15) &&
          !/\s$/u.test(text) &&
          !/^\s/u.test(item.str)
        ) {
          text += " ";
        }
      } else if (verticalGap > Math.max(12, previousItem.height * 1.6)) {
        if (!text.endsWith("\n\n")) text += text.endsWith("\n") ? "\n" : "\n\n";
      } else if (!text.endsWith("\n")) {
        text += "\n";
      }
    }

    text += item.str;
    if (item.hasEOL && !text.endsWith("\n")) text += "\n";
    previousItem = item;
  }

  return text.trim();
}

function logPdfExtractionFailure(stage, error) {
  if (process.env.NODE_ENV !== "development") return;
  console.error("PDF extraction failed", {
    stage,
    classification: pdfFailureClassification(stage, error),
    errorName: safePdfErrorName(error),
  });
}

function isPdfByteInput(bytes) {
  return (
    (bytes instanceof Uint8Array && bytes.byteLength >= 5) ||
    (bytes instanceof ArrayBuffer && bytes.byteLength >= 5)
  );
}

function hasPdfSignature(bytes) {
  const header =
    bytes instanceof ArrayBuffer
      ? new Uint8Array(bytes, 0, 5)
      : bytes.subarray(0, 5);
  return header[0] === 0x25 &&
    header[1] === 0x50 &&
    header[2] === 0x44 &&
    header[3] === 0x46 &&
    header[4] === 0x2d;
}

function pdfFailureClassification(stage, error) {
  if (stage === "input_validation") return "input_invalid";
  if (stage === "get_document") return "load_sync_error";
  if (stage === "load") {
    if (safePdfErrorName(error) !== "unknown") return "pdfjs_error";
    if (
      error &&
      typeof error === "object" &&
      SAFE_PDF_RUNTIME_ERROR_CODES.has(error.code)
    ) {
      return "runtime_error";
    }
    return error && (typeof error === "object" || typeof error === "function")
      ? "load_async_error"
      : "unknown";
  }
  return safePdfErrorName(error) === "unknown" ? "unknown" : "pdfjs_error";
}

export async function extractPdf(bytes, loadPdfDocument = getDocument) {
  if (!isPdfByteInput(bytes) || !hasPdfSignature(bytes)) {
    logPdfExtractionFailure("input_validation", null);
    throw new TeachingProcessingError(
      "extraction_failed",
      "The PDF could not be processed. Verify the file and retry.",
    );
  }

  let loadingTask;
  let pdf;
  let pages;
  let processingError;
  let stage = "get_document";
  try {
    loadingTask = loadPdfDocument({
      data: new Uint8Array(bytes),
      useSystemFonts: true,
      stopAtErrors: true,
      verbosity: 0,
    });
    stage = "load";
    pdf = await loadingTask.promise;
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new TeachingProcessingError(
        "document_too_large",
        "The PDF has more pages than the supported limit.",
      );
    }

    pages = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      stage = "get_page";
      const page = await pdf.getPage(pageNumber);
      stage = "get_text_content";
      const content = await page.getTextContent();
      stage = "convert_text";
      pages.push({
        pageNumber,
        text: extractPdfPageText(content.items),
      });
      page.cleanup();
    }
  } catch (error) {
    logPdfExtractionFailure(
      stage,
      error instanceof TeachingProcessingError ? error.cause : error,
    );
    processingError =
      error instanceof TeachingProcessingError
        ? error
        : new TeachingProcessingError(
            "extraction_failed",
            "The PDF could not be processed. Verify the file and retry.",
            { cause: error },
          );
  }

  if (loadingTask) {
    try {
      stage = "destroy";
      await loadingTask.destroy();
    } catch (error) {
      logPdfExtractionFailure("destroy", error);
      processingError ??= new TeachingProcessingError(
        "extraction_failed",
        "The PDF could not be processed. Verify the file and retry.",
        { cause: error },
      );
    }
  }

  if (processingError) throw processingError;
  return pages;
}

async function extractDocx(bytes) {
  try {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    const text = result.value.trim();
    if (!text) {
      throw new TeachingProcessingError(
        "no_extractable_text",
        "No readable teaching text was found in the document.",
      );
    }
    return {
      pages: [{ pageNumber: null, text }],
      warnings: result.messages.length
        ? ["Some DOCX elements may not have been extracted."]
        : [],
    };
  } catch (error) {
    if (error instanceof TeachingProcessingError) throw error;
    throw new TeachingProcessingError(
      "extraction_failed",
      "The DOCX could not be processed. Verify the file and retry.",
      { cause: error },
    );
  }
}

export function splitExtractedTeaching(pages, revisionId, maxPassageLength = 1200) {
  if (!Array.isArray(pages) || typeof revisionId !== "string" || !revisionId) {
    throw new TypeError("Extracted pages and a revision identifier are required.");
  }

  const passages = [];
  let activeSection;
  for (const page of pages) {
    if (typeof page?.text !== "string" || !page.text.trim()) continue;
    const parsed = parseTeachingPassages(
      `----- Extracted text -----\n\n${page.text}`,
      maxPassageLength,
    );
    const pagePassages = parsed.length
      ? parsed
      : splitPlainText(page.text, maxPassageLength).map((passage) => ({
          passage,
          structure: {},
        }));
    for (const { passage, structure } of pagePassages) {
      if (structure.sectionHeading) activeSection = structure.sectionHeading;
      else if (structure.level === 1 && structure.heading) {
        activeSection = structure.heading;
      }
      const section =
        structure.heading || structure.sectionHeading || activeSection || null;
      const contextualPassage =
        section && !passage.startsWith(`${section}\n\n`)
          ? `${section}\n\n${passage}`
          : passage;
      passages.push({
        passageIndex: passages.length,
        passage: contextualPassage,
        pageStart: page.pageNumber,
        pageEnd: page.pageNumber,
        section,
        structure: {
          ...structure,
          sectionHeading: section,
        },
      });
      if (passages.length > MAX_PASSAGES) {
        throw new TeachingProcessingError(
          "document_too_large",
          "The document produced more passages than the supported limit.",
        );
      }
    }
  }
  return passages.map((passage) => ({
    ...passage,
    id: `${revisionId}:${passage.passageIndex}`,
  }));
}

export async function extractTeachingContent({
  bytes,
  filename,
  revisionId,
}) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw new TeachingProcessingError(
      "invalid_document",
      "The stored teaching file is empty or unavailable.",
    );
  }

  const extension = filename?.split(".").at(-1)?.toLowerCase();
  let pages;
  let warnings = [];
  if (extension === "pdf") {
    pages = await extractPdf(bytes);
    const pagesWithoutText = pages
      .filter((page) => !page.text)
      .map((page) => page.pageNumber);
    if (pagesWithoutText.length) {
      warnings.push(`No selectable text was found on ${pagesWithoutText.length} PDF page(s).`);
    }
  } else if (extension === "docx") {
    const result = await extractDocx(bytes);
    pages = result.pages;
    warnings = result.warnings;
  } else {
    throw new TeachingProcessingError(
      "unsupported_content",
      "Only PDF and DOCX teaching files can be processed.",
    );
  }

  const extractedText = pages
    .map((page) => page.text)
    .filter(Boolean)
    .join("\n\n");
  if (!extractedText.trim()) {
    throw new TeachingProcessingError(
      "no_extractable_text",
      "No readable teaching text was found in the document.",
    );
  }
  if (extractedText.length > MAX_EXTRACTED_TEXT_LENGTH) {
    throw new TeachingProcessingError(
      "document_too_large",
      "The extracted text exceeds the supported size.",
    );
  }

  const passages = splitExtractedTeaching(pages, revisionId);
  if (!passages.length) {
    throw new TeachingProcessingError(
      "no_extractable_text",
      "No searchable teaching passages were found in the document.",
    );
  }

  return { extractedText, passages, warnings };
}
