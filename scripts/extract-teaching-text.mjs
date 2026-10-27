import {
  lstat,
  readFile,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, basename, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const usage = `Usage:
  node scripts/extract-teaching-text.mjs <input.pdf> <output.txt> [--overwrite]

The output folder must already exist. Existing output files are protected unless
--overwrite is supplied. English-only filtering is a separate manual review step;
see knowledge/WORKFLOW.md. This script extracts text without language filtering.`;

function isWithinPath(parent, candidate) {
  const pathFromParent = relative(parent, candidate);
  return (
    pathFromParent === "" ||
    (pathFromParent !== ".." &&
      !pathFromParent.startsWith(`..${sep}`) &&
      !isAbsolute(pathFromParent))
  );
}

function parseArguments(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return null;
  }

  const overwrite = args.includes("--overwrite");
  const paths = args.filter((arg) => arg !== "--overwrite");

  if (args.some((arg) => arg.startsWith("--") && arg !== "--overwrite")) {
    throw new Error(`Unknown option.\n\n${usage}`);
  }
  if (paths.length !== 2) {
    throw new Error(`Provide an input PDF and output text path.\n\n${usage}`);
  }

  return { inputArgument: paths[0], outputArgument: paths[1], overwrite };
}

async function validatePaths(inputArgument, outputArgument, overwrite) {
  const requestedInput = resolve(process.cwd(), inputArgument);
  if (extname(requestedInput).toLowerCase() !== ".pdf") {
    throw new Error(`Input must have a .pdf extension: ${inputArgument}`);
  }

  let inputPath;
  try {
    inputPath = await realpath(requestedInput);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error(`Input PDF does not exist: ${inputArgument}`);
    }
    throw error;
  }
  const inputInfo = await stat(inputPath);
  if (!inputInfo.isFile()) {
    throw new Error(`Input is not a file: ${inputArgument}`);
  }

  const requestedOutput = resolve(process.cwd(), outputArgument);
  if (extname(requestedOutput).toLowerCase() !== ".txt") {
    throw new Error(`Output must have a .txt extension: ${outputArgument}`);
  }

  let outputDirectory;
  try {
    outputDirectory = await realpath(dirname(requestedOutput));
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error(`Output folder does not exist: ${dirname(requestedOutput)}`);
    }
    throw error;
  }

  const outputPath = resolve(outputDirectory, basename(requestedOutput));
  const protectedDirectories = await Promise.all(
    ["public", "src"].map((directory) =>
      realpath(resolve(projectRoot, directory)),
    ),
  );
  if (protectedDirectories.some((directory) => isWithinPath(directory, outputPath))) {
    throw new Error("Output files cannot be written inside public or src.");
  }

  let outputInfo;
  try {
    const linkInfo = await lstat(outputPath);
    if (linkInfo.isSymbolicLink()) {
      throw new Error(`Refusing to write through an output symlink: ${outputPath}`);
    }
    outputInfo = await stat(outputPath);
    if (!outputInfo.isFile()) {
      throw new Error(`Output path is not a file: ${outputPath}`);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const sameFile =
    outputInfo && inputInfo.dev === outputInfo.dev && inputInfo.ino === outputInfo.ino;
  if (sameFile || inputPath === outputPath) {
    throw new Error("Input PDF and output text must be different files.");
  }
  if (outputInfo && !overwrite) {
    throw new Error(`Output already exists; use --overwrite to replace it: ${outputPath}`);
  }

  return { inputPath, inputInfo, outputPath };
}

function extractPageText(items) {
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
        const needsSpace =
          horizontalGap > Math.max(1.5, previousItem.height * 0.15) &&
          !/\s$/.test(text) &&
          !/^\s/.test(item.str);

        if (needsSpace) text += " ";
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

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (!options) return;

  const { inputPath, inputInfo, outputPath } = await validatePaths(
    options.inputArgument,
    options.outputArgument,
    options.overwrite,
  );
  let loadingTask;
  let pdf;

  try {
    const sourceBytes = await readFile(inputPath);
    loadingTask = getDocument({
      data: new Uint8Array(sourceBytes),
      useSystemFonts: true,
    });
    pdf = await loadingTask.promise;

    const pages = [];
    const pagesWithoutText = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = extractPageText(content.items);

      pages.push(pageText);
      if (!pageText) pagesWithoutText.push(pageNumber);
    }

    const noTextSummary = pagesWithoutText.length
      ? pagesWithoutText.join(", ")
      : "None";
    const header = [
      `Source filename: ${basename(inputPath)}`,
      "Note: Text extracted from the original PDF; no language filtering or rewriting was applied.",
      `Page count: ${pdf.numPages}`,
      `Pages with no extractable text: ${noTextSummary}`,
      "",
      "----- Extracted text -----",
      "",
    ].join("\n");
    const outputText = `${header}${pages.join("\n\n")}\n`;

    await writeFile(outputPath, outputText, {
      encoding: "utf8",
      flag: options.overwrite ? "w" : "wx",
    });

    console.log("PDF text extraction complete.");
    console.log(`Input PDF: ${inputPath}`);
    console.log(`Output text: ${outputPath}`);
    console.log(`PDF pages: ${pdf.numPages}`);
    console.log(`Pages with no extractable text: ${noTextSummary}`);
    console.log(`Input size: ${inputInfo.size} bytes (source left unchanged)`);
  } finally {
    await loadingTask?.destroy();
  }
}

main().catch((error) => {
  console.error(`Teaching text extraction failed: ${error.message}`);
  process.exitCode = 1;
});
