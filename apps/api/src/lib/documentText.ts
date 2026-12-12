// =====================================================================
// lib/documentText.ts — get plain text out of an uploaded file.
// WHY (RAG step 1): PDF and Word files are not plain text inside, so the
// AI and the search can't read them directly. We extract the text first.
// =====================================================================
import mammoth from "mammoth";
import { extractText as extractPdfText, getDocumentProxy } from "unpdf";
import { AppError } from "../errors.js";

export const SUPPORTED_EXTENSIONS = [".pdf", ".docx", ".txt", ".md"] as const;

// WHY: one function for every supported type, chosen by file extension.
export async function extractDocumentText(filename: string, bytes: Buffer): Promise<string> {
  const ext = filename.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
  let text: string;
  switch (ext) {
    case ".pdf": {
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      text = (await extractPdfText(pdf, { mergePages: true })).text;
      break;
    }
    case ".docx":
      text = (await mammoth.extractRawText({ buffer: bytes })).value;
      break;
    case ".txt":
    case ".md":
      text = bytes.toString("utf8");
      break;
    default:
      throw new AppError(
        400,
        "unsupported_file",
        `Upload a ${SUPPORTED_EXTENSIONS.join(", ")} file`,
      );
  }
  if (text.trim().length < 20) {
    throw new AppError(400, "empty_document", "No readable text was found in this file");
  }
  return text;
}
