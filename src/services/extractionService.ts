import type { MasterResume, ExperienceItem, EducationItem, ProjectItem, CertificationItem, ByocStructuredApplicationData } from '../types';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
export type { ByocStructuredApplicationData };

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractionResult {
  success: boolean;
  isScannedImage?: boolean;
  rawText: string;
  parsedProfile?: MasterResume;
  error?: string;
  wordCount: number;
  pageCount: number;
  charCount: number;
  fileName: string;
}

/**
 * Client-Side Binary & Stream Text Extractor for PDF, DOCX, TXT, MD
 * Operates purely locally with 0 external network dependencies and zero fabrication.
 */
export async function extractResumeFile(file?: File | null): Promise<ExtractionResult> {
  if (!file) {
    return {
      success: false,
      isScannedImage: false,
      rawText: '',
      wordCount: 0,
      pageCount: 0,
      charCount: 0,
      fileName: 'unknown',
      error: 'No file was provided for extraction.'
    };
  }

  const fileName = file.name || 'uploaded_document';
  const fileExt = fileName.split('.').pop()?.toLowerCase() || '';

  // 1. Guard against 0-byte or corrupted empty files
  if (file.size === 0) {
    return {
      success: false,
      isScannedImage: false,
      rawText: '',
      wordCount: 0,
      pageCount: 0,
      charCount: 0,
      fileName,
      error: 'The uploaded file is empty (0 bytes). Please upload a valid document or paste text directly.'
    };
  }

  // 2. Guard against files exceeding memory limits (10MB)
  if (file.size > 10 * 1024 * 1024) {
    return {
      success: false,
      isScannedImage: false,
      rawText: '',
      wordCount: 0,
      pageCount: 0,
      charCount: 0,
      fileName,
      error: 'File size exceeds the 10MB limit. Please upload a smaller document.'
    };
  }

  const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tiff', 'tif', 'heic', 'svg']);
  const SUPPORTED_EXTENSIONS = new Set(['txt', 'md', 'pdf', 'docx']);

  if (IMAGE_EXTENSIONS.has(fileExt)) {
    return {
      success: false,
      isScannedImage: true,
      rawText: '',
      wordCount: 0,
      pageCount: 0,
      charCount: 0,
      fileName,
      error: 'Raster image OCR is not supported in local extraction. Please upload a .docx, .txt, .md, or selectable-text .pdf file, or paste your resume text in Manual Paste Fallback.'
    };
  }

  if (fileExt && !SUPPORTED_EXTENSIONS.has(fileExt)) {
    return {
      success: false,
      isScannedImage: false,
      rawText: '',
      wordCount: 0,
      pageCount: 0,
      charCount: 0,
      fileName,
      error: `Unsupported file format (.${fileExt}). Local extraction supports .docx, .txt, .md, and basic selectable-text .pdf files; otherwise paste text directly.`
    };
  }

  try {
    let rawText = '';
    let detectedPages = 1;

    if (fileExt === 'txt' || fileExt === 'md' || !fileExt) {
      rawText = await file.text();
      const words = rawText.split(/\s+/).filter(Boolean);
      detectedPages = Math.max(1, Math.ceil(words.length / 450));
    } else if (fileExt === 'pdf') {
      const pdfExtraction = await extractPdfText(file);
      rawText = pdfExtraction.text;
      detectedPages = pdfExtraction.pageCount;
    } else if (fileExt === 'docx') {
      rawText = await extractDocxText(file);
      const words = rawText.split(/\s+/).filter(Boolean);
      detectedPages = Math.max(1, Math.ceil(words.length / 450));
    }

    // Clean text
    const cleanedText = (rawText || '').replace(/\r\n/g, '\n').trim();
    const words = cleanedText ? cleanedText.split(/\s+/).filter(Boolean) : [];
    const wordCount = words.length;
    const charCount = cleanedText.length;

    // Scanned Image / Empty / Complex Encoded Stream Detection
    if ((fileExt === 'pdf' && wordCount < 5) || (fileExt !== 'pdf' && wordCount < 10)) {
      return {
        success: false,
        isScannedImage: true,
        rawText: cleanedText,
        wordCount,
        pageCount: detectedPages || 1,
        charCount,
        fileName,
        error: fileExt === 'pdf'
          ? 'This PDF contains fewer than 5 readable words. It may be a scanned or image-only PDF. Please use Manual Paste Fallback; cloud OCR is not used.'
          : 'No readable text could be extracted. Please use Manual Paste Fallback or upload a .docx/.txt/.md file.'
      };
    }

    const parsedProfile = parseRawResumeToStructured(cleanedText, fileName, wordCount, detectedPages, charCount);

    return {
      success: true,
      rawText: cleanedText,
      parsedProfile,
      wordCount,
      pageCount: detectedPages,
      charCount,
      fileName
    };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'Unknown parsing error occurred while reading document';
    return {
      success: false,
      isScannedImage: false,
      rawText: '',
      wordCount: 0,
      pageCount: 0,
      charCount: 0,
      fileName,
      error: errorMsg
    };
  }
}

/**
 * Extract selectable text locally with Mozilla PDF.js. Vite emits the worker
 * as an application asset for offline browser and Capacitor WebView use.
 * PDF.js preserves its standard text-item order; arbitrary multi-column visual
 * reading order is not guaranteed to be reconstructed.
 */
async function extractPdfText(file: File): Promise<{ text: string; pageCount: number }> {
  const data = new Uint8Array(await file.arrayBuffer());
  let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | undefined;
  let pdf: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']> | undefined;

  try {
    loadingTask = pdfjsLib.getDocument({
      data,
      useSystemFonts: true,
      cMapUrl: `${import.meta.env.BASE_URL}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${import.meta.env.BASE_URL}standard_fonts/`
    });
    pdf = await loadingTask.promise;
    const pages: string[] = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : ''))
        .join('')
        .trim();
      if (pageText) pages.push(pageText);
      page.cleanup();
    }

    return { text: pages.join('\n'), pageCount: pdf.numPages };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const errorName = error instanceof Error ? error.name : '';
    if (/password/i.test(message) || /PasswordException/i.test(errorName)) {
      throw new Error('This PDF is password-protected. Unlock it before uploading, or use Manual Paste Fallback.');
    }
    throw error;
  } finally {
    await loadingTask?.destroy();
  }
}

async function decompressBytes(
  compressed: Uint8Array,
  format: 'deflate' | 'deflate-raw'
): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Compressed stream decompression is unavailable in this browser runtime.');
  }
  const ds = new DecompressionStream(format);
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(new Uint8Array(compressed)).then(() => writer.close());
  // Prevent Node/Web unhandledRejection if readable stream errors before writePromise finishes
  writePromise.catch(() => undefined);

  const chunks: Uint8Array[] = [];
  const reader = ds.readable.getReader();
  let readFailed = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
  } catch (err) {
    readFailed = true;
    await reader.cancel().catch(() => undefined);
    await writePromise.catch(() => undefined);
    throw err;
  } finally {
    reader.releaseLock();
  }

  if (!readFailed) {
    await writePromise;
  }

  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function decodeXmlEntities(xml: string): string {
  return xml
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function extractParagraphsFromDocumentXml(xml: string): string {
  const paragraphBlocks = xml.split(/<\/w:p>/i);
  const lines: string[] = [];

  for (const block of paragraphBlocks) {
    // Preserve tabs/line breaks within a paragraph while collecting <w:t> runs
    const normalizedBlock = block
      .replace(/<w:tab(?:\s[^>]*)?\/>/gi, ' ')
      .replace(/<w:br(?:\s[^>]*)?\/>/gi, '\n');

    const wtRegex = /<w:tc(?:\s[^>]*)?>|<\/w:tc>|<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gi;
    const pieces: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = wtRegex.exec(normalizedBlock)) !== null) {
      if (/^<\/?w:tc/i.test(match[0])) {
        pieces.push('\n');
      } else if (match[1]) {
        pieces.push(decodeXmlEntities(match[1]));
      }
    }

    const line = pieces.join('').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
    if (line) {
      lines.push(line);
    }
  }

  if (lines.length > 0) {
    return lines.join('\n');
  }

  // Fallback for document.xml without standard </w:p> wrappers
  const wtRegex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gi;
  const fallbackPieces: string[] = [];
  let fallbackMatch: RegExpExecArray | null;
  while ((fallbackMatch = wtRegex.exec(xml)) !== null) {
    if (fallbackMatch[1]) {
      fallbackPieces.push(decodeXmlEntities(fallbackMatch[1]));
    }
  }
  return fallbackPieces.join(' ').trim();
}

function extractZipEntryViaCentralDirectory(
  bytes: Uint8Array,
  targetEntryPath: string
): { compressionMethod: number; compressedBytes: Uint8Array } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEocdSearch = Math.max(0, bytes.length - 65557);

  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minEocdSearch; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) return null;

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset >= bytes.length) return null;

  const decoder = new TextDecoder('utf-8', { fatal: false });
  let cursor = cdOffset;

  for (let idx = 0; idx < entryCount && cursor + 46 <= bytes.length; idx++) {
    // Central directory header signature 0x02014b50
    if (view.getUint32(cursor, true) !== 0x02014b50) break;

    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const entryName = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    if (entryName === targetEntryPath) {
      if (localHeaderOffset + 30 > bytes.length) return null;
      if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) return null;

      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > bytes.length) return null;

      return {
        compressionMethod,
        compressedBytes: bytes.subarray(dataStart, dataEnd)
      };
    }

    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return null;
}

async function extractDocxText(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);

  // Standard DOCX must be a PKZIP archive, or in edge tests raw XML containing <w:t>
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;

  if (isZip) {
    const entry = extractZipEntryViaCentralDirectory(bytes, 'word/document.xml');
    if (!entry) {
      throw new Error('Could not locate word/document.xml inside this .docx archive. File may be corrupted or encrypted.');
    }

    let xmlBytes: Uint8Array;
    if (entry.compressionMethod === 0) {
      xmlBytes = entry.compressedBytes;
    } else if (entry.compressionMethod === 8) {
      xmlBytes = await decompressBytes(entry.compressedBytes, 'deflate-raw');
    } else {
      throw new Error(
        `Unsupported .docx ZIP compression method (${entry.compressionMethod}). Try re-saving as standard .docx or pasting text manually.`
      );
    }

    const xml = new TextDecoder('utf-8', { fatal: false }).decode(xmlBytes);
    return extractParagraphsFromDocumentXml(xml);
  }

  // Fallback ONLY if raw uncompressed Word XML (containing <w:t>) was saved directly
  const rawXml = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (/<w:t[\s>]/i.test(rawXml)) {
    return extractParagraphsFromDocumentXml(rawXml);
  }

  return '';
}

/**
 * Parses raw text into MasterResume with STRICT ZERO-FABRICATION rules:
 * - If a field is not detected, it remains an empty string or empty array.
 * - NO fake companies (Premier Engineering Org), NO fake bullets, NO fake degrees, NO fake certifications.
 */
function normalizeExplicitSkillLines(skillLines: string[]): string[] {
  const sourceLines = skillLines.map(line => line.trim()).filter(Boolean);
  const contentLines = sourceLines.filter((line, index) => {
    const next = sourceLines[index + 1] || '';
    // Skip short category labels such as "Customer Operations" and "Tools".
    // Do not discard the skill lines on either side of these labels.
    const isCategoryHeading =
      line.split(/\s+/).length <= 5 &&
      !/[,;|\u2022.!?:]/.test(line) &&
      /[,;|\u2022]/.test(next);
    return !isCategoryHeading;
  });

  // Reconstruct soft-wrapped skill rows before splitting list items. A line
  // continues the previous row when a parenthetical is still open, or when
  // both sides of a delimiter boundary are single-word fragments of one item.
  // This handles wrapped phrases without relying on particular skill names.
  const wrappedLines: string[] = [];
  for (const line of contentLines) {
    const previous = wrappedLines[wrappedLines.length - 1];
    if (!previous) {
      wrappedLines.push(line);
      continue;
    }

    let depth = 0;
    for (const character of previous) {
      if (character === '(') depth += 1;
      if (character === ')') depth = Math.max(0, depth - 1);
    }

    const previousItem = previous.split(/[,;|\u2022]/).pop()?.trim() || '';
    const nextItem = line.split(/[,;|\u2022]/)[0]?.trim() || '';
    const previousIsOpenItem = /[,;|\u2022]/.test(previous) &&
      previousItem.length > 0 &&
      !/[,;|\u2022.!?:]\s*$/.test(previous);
    const previousIsTitleCasedFragment = /^\p{Lu}[\p{L}'’-]*$/u.test(previousItem);
    const nextLooksLikeContinuation =
      /^[a-z]/.test(nextItem) ||
      (previousIsTitleCasedFragment &&
        /[,;|\u2022]/.test(line) &&
        /^\p{Lu}[\p{L}'’-]*$/u.test(nextItem));
    const isSoftWrappedDelimitedItem =
      previousIsOpenItem &&
      nextLooksLikeContinuation &&
      !/[,;|\u2022]$/.test(previousItem);

    if (depth > 0 || isSoftWrappedDelimitedItem) {
      wrappedLines[wrappedLines.length - 1] = previous + ' ' + line;
    } else {
      wrappedLines.push(line);
    }
  }

  const normalizedText = wrappedLines.join('\n')
    .replace(/([A-Za-z])-\s*\n\s*([a-z])/g, '$1$2')
    .replace(/([a-z])\s*\n\s*([a-z])/g, '$1 $2');

  const chips: string[] = [];
  for (const line of normalizedText.split('\n')) {
    let token = '';
    let parenthesisDepth = 0;
    const pushToken = () => {
      const value = token.trim().replace(/\.+$/, '').trim();
      if (value.length >= 2 && value.length <= 60 && !chips.some(existing => existing.toLowerCase() === value.toLowerCase())) {
        chips.push(value);
      }
      token = '';
    };

    for (const character of line) {
      if (character === '(') parenthesisDepth += 1;
      if (character === ')') parenthesisDepth = Math.max(0, parenthesisDepth - 1);
      if (parenthesisDepth === 0 && /[,;|\u2022]/.test(character)) {
        pushToken();
      } else {
        token += character;
      }
    }
    pushToken();
  }
  return chips;
}
type CanonicalSectionKind = 'summary' | 'skills' | 'experience' | 'education' | 'projects' | 'certifications' | 'other';

function normalizeSectionHeading(rawLine: string): string {
  return rawLine.replace(/^\s*(?:\d{1,2}\s*\/\/\s*|\d{1,2}[.)]\s*|[#>*\-•]+\s*)/, '')
    .replace(/[:：]\s*$/, '').replace(/\s+/g, ' ').trim();
}

function classifyCanonicalSection(rawLine: string): CanonicalSectionKind | null {
  const cleaned = normalizeSectionHeading(rawLine);
  if (!cleaned || cleaned.length > 64 || /[.!?]$/.test(cleaned) || /\b(?:19|20)\d{2}\b/.test(cleaned) || /@/.test(cleaned)) return null;
  if (/^(?:summary|profile|executive profile|professional summary|about me|overview|executive summary|career objective|objective)(?:\s*(?:&|and|\/|\()\s*.+)?$/i.test(cleaned)) return 'summary';
  if (/^(?:skills|technical skills|core skills|key skills|competencies|core technical|core competencies|key competencies|areas of expertise|domain expertise|functional skills|tools & technologies|tools and technologies|technologies|tech stack)(?:\s*(?:&|and|\/|\()\s*.+)?$/i.test(cleaned)) return 'skills';
  if (/^(?:experience|work experience|employment|employment history|work history|professional experience|career history|academic appointments|appointments)(?:\s*(?:&|and|\/|\()\s*.+)?$/i.test(cleaned)) return 'experience';
  if (/^(?:education|academic background|academics|qualifications|academic qualifications)(?:\s*(?:&|and|\/|\()\s*.+)?$/i.test(cleaned)) return 'education';
  if (/^(?:projects|personal projects|key projects|selected projects)(?:\s*(?:&|and|\/|\()\s*.+)?$/i.test(cleaned)) return 'projects';
  if (/^(?:certifications|licenses|certificates|awards|honors|patents|intellectual property|publications)(?:\s*(?:&|and|\/|\()\s*.+)?$/i.test(cleaned)) return 'certifications';
  if (/^(?:languages|volunteer|volunteering|interests|hobbies|references)$/i.test(cleaned)) return 'other';
  return null;
}

function isDecoratedSectionDivider(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  if (!trimmed || trimmed.length > 64) return false;
  if (classifyCanonicalSection(trimmed) !== null) return true;
  return /^(?:\d{1,2}\s*\/\/\s*[A-Z0-9 &/()'-]{3,50}|[A-Z][A-Z0-9 &/()'-]{3,45})$/.test(trimmed) &&
    !/\b(?:19|20)\d{2}\b/.test(trimmed) && !/[,.;]/.test(trimmed);
}

export function parseRawResumeToStructured(
  rawText: string,
  fileName: string = 'Uploaded_Resume.pdf',
  wordCount: number = 0,
  pageCount: number = 1,
  charCount: number = 0
): MasterResume {
  const normalizedText = rawText.replace(/([A-Za-z])-\s*\n\s*([a-z])/g, '$1$2');
  const lines = normalizedText.split('\n').map((l) => l.trim()).filter(Boolean);

  // 1. Contact Info Extraction (strictly from regex matches)
  const emailMatch = rawText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneSource = rawText.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, ' ');
  const phoneMatch = phoneSource.match(/(?:\+?\s?91[-.\s]?)?(?:0[-.\s]?)?[6-9]\d{4}[-.\s]?\d{5}|(?:\+?\d{1,3}[-.\s]?)?\(?\d{2,5}\)?[-.\s]?\d{3,5}[-.\s]?\d{4,6}/);
  const linkedinMatch = rawText.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9_-]+/i);
  const githubMatch = rawText.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[a-zA-Z0-9_-]+/i);
  const portfolioSource = rawText
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, ' ')
    .replace(/(?:https?:\/\/)?(?:www\.)?(?:linkedin|github)\.com\/\S+/gi, ' ');
  const portfolioMatch = portfolioSource.match(/(?:https?:\/\/|www\.)?(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(?:\/[a-zA-Z0-9._~:/?#-]*)?/i);

  // Name extraction: inspect top lines for a standalone personal name
  let detectedName = '';
  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    const line = lines[i];
    // Check if line looks like a person's name (2-4 capitalized words, no punctuation/emails)
    if (
      line.length >= 3 &&
      line.length <= 45 &&
      !line.includes('@') &&
      !line.includes('http') &&
      !line.includes('/') &&
      !/^(resume|curriculum|cv|summary|experience|education|skills|page)/i.test(line) &&
      /^[A-Za-zÀ-ÿ'’\-]+(?:\s+[A-Za-zÀ-ÿ'’\-]+){1,3}$/.test(line)
    ) {
      detectedName = line;
      break;
    }
  }

  // 2. Headline & Professional Summary
  let detectedHeadline = '';
  let summary = '';

  // Look for a headline in first few lines beneath the name
  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    const line = lines[i];
    if (line !== detectedName && !line.includes('@') && line.length > 5 && line.length < 60) {
      if (/(engineer|developer|architect|manager|lead|director|specialist|designer|analyst|scientist)/i.test(line)) {
        detectedHeadline = line;
        break;
      }
    }
  }

  const summaryHeaderIdx = lines.findIndex((line) => classifyCanonicalSection(line) === 'summary');
  if (summaryHeaderIdx !== -1) {
    const summaryLines: Array<string> = [];
    for (let index = summaryHeaderIdx + 1; index < Math.min(lines.length, summaryHeaderIdx + 8); index += 1) {
      if (isDecoratedSectionDivider(lines[index])) break;
      summaryLines.push(lines[index]);
    }
    summary = summaryLines.join(' ').trim();
  }

  // 3. Skills extraction (match terms ONLY if explicitly present in rawText)
  const technicalSkills: string[] = [];
  const softSkills: string[] = [];
  const tools: string[] = [];
  const domains: string[] = [];

  const commonTech = [
    'React', 'TypeScript', 'JavaScript', 'Node.js', 'Next.js', 'Python', 'Go', 'Golang',
    'Java', 'C++', 'C#', '.NET', 'Rust', 'GraphQL', 'Tailwind CSS', 'Redux', 'Zustand', 'HTML5', 'CSS3',
    'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Docker', 'Kubernetes', 'AWS', 'GCP', 'Azure', 'REST APIs',
    'Kafka', 'RabbitMQ', 'Microservices', 'FastAPI', 'Django', 'Spring Boot', 'SQL', 'Excel', 'Power BI', 'Tableau', 'Data Analysis', 'Data Visualization', 'Machine Learning', 'Deep Learning', 'Prompt Engineering', 'Linux', 'Shell Scripting', 'CI/CD', 'Git', 'REST', 'API Testing', 'Quality Assurance', 'Test Automation', 'Salesforce', 'SAP', 'Oracle', 'ServiceNow', 'Workday', 'CRM', 'ERP'
  ];

  commonTech.forEach((tech) => {
    const reg = new RegExp(`\\b${tech.replace(/[.+]/g, '\\$&')}\\b`, 'i');
    if (reg.test(rawText) && !technicalSkills.includes(tech)) {
      technicalSkills.push(tech);
    }
  });


  const commonTools = ['Figma', 'Jira', 'Postman', 'VS Code', 'GitHub Actions', 'Datadog', 'Jest', 'Playwright', 'Git', 'Vite', 'Webpack', 'Docker', 'Terraform'];
  commonTools.forEach((tool) => {
    if (new RegExp(`\\b${tool}\\b`, 'i').test(rawText) && !tools.includes(tool)) {
      tools.push(tool);
    }
  });

  const commonSoft = [
    'System Architecture', 'Agile Delivery', 'Cross-Functional Leadership',
    'Mentorship', 'Code Review', 'Stakeholder Management', 'Sprint Planning'
  ];
  const commonDomains = [
    'KYC', 'Customer Due Diligence', 'AML', 'Anti-Money Laundering', 'Fraud Investigation',
    'IRDAI', 'Regulatory Compliance', 'Escalation Handling', 'Workflow Optimization',
    'SLA Management', 'Customer Service', 'Client Relations', 'Account Management',
    'Sales Operations', 'Retail Banking', 'Insurance', 'Claims Processing', 'Risk Management',
    'Auditing', 'Operations', 'Supply Chain', 'Logistics', 'Human Resources', 'Recruitment',
    'Training', 'Project Management', 'Program Management', 'Business Analysis',
    'Quality Control', 'Quality Assurance', 'Process Improvement', 'Vendor Management',
    'Financial Analysis', 'Accounting', 'Marketing', 'Content Writing', 'Digital Marketing',
    'Research', 'Healthcare', 'Education', 'Administration', 'Technical Support'
  ];
  commonDomains.forEach((domain) => {
    if (rawText.toLowerCase().includes(domain.toLowerCase()) && !domains.includes(domain)) {
      domains.push(domain);
    }
  });

  // Extract explicit skills across supported heading variants; visual wraps are normalized
  // before splitting so multi-column PDF/DOCX line breaks don't fragment skill phrases.
  const skillHeadingIndex = lines.findIndex((line) => classifyCanonicalSection(line) === 'skills');
  if (skillHeadingIndex >= 0) {
    const explicitSkillLines: Array<string> = [];
    for (let index = skillHeadingIndex + 1; index < lines.length; index += 1) {
      if (isDecoratedSectionDivider(lines[index])) break;
      explicitSkillLines.push(lines[index]);
    }
    for (const token of normalizeExplicitSkillLines(explicitSkillLines)) {
      if (!technicalSkills.includes(token)) technicalSkills.push(token);
    }
  }

  const labelledEvidence = lines.filter(line => /^[\u2022*\-]?\s*[^:：]{2,40}[:：]\s*\S/.test(line) &&
    !/^(?:[\u2022*\-]\s*)?(email|phone|mobile|address|location|linkedin|github|website)\s*[:：]/i.test(line));
  const labelledSkillNames: string[] = [];
  const labelledDescriptions: string[] = [];
  for (const line of labelledEvidence) {
    const match = line.match(/^[\u2022*\-]?\s*([^:：]{2,40})[:：]\s*(.*)$/);
    if (!match) continue;
    const label = match[1].trim();
    const description = match[2].trim();
    const genericLabel = /^(summary|profile|objective|work experience|experience|employment|responsibilities|achievements|projects|certifications?|education|skills?|technical skills|soft skills|tools?|languages?|interests?)$/i.test(label);
    if (!genericLabel) labelledSkillNames.push(label);
    if (description) labelledDescriptions.push(description);
  }
  for (const phrase of [...normalizeExplicitSkillLines(labelledSkillNames), ...normalizeExplicitSkillLines(labelledDescriptions)]) {
    if (!technicalSkills.some(skill => skill.toLowerCase() === phrase.toLowerCase())) technicalSkills.push(phrase);
  }

  commonSoft.forEach((soft) => {
    if (new RegExp(`\\b${soft}\\b`, 'i').test(rawText) && !softSkills.includes(soft)) {
      softSkills.push(soft);
    }
  });

  // 4. Work-history extraction. Date anchors, not section names, gate role creation.
  const experiences: Array<ExperienceItem> = [];
  const degreeLinePattern = /\b(?:bachelor|master|phd|d\.phil|b\.s|m\.s|b\.sc|m\.sc|bsc|msc|b\.com|m\.com|bcom|mcom|b\.tech|m\.tech|btech|mtech|b\.a|m\.a|ba|ma|bca|mca|mba|llb|llm|mbbs|md|jd|degree|diploma|university|college|institute of technology|school of)\b/i;
  const dateToken = '(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?\\s*(?:19|20)\\d{2}|(?:0?[1-9]|1[0-2])\\/(?:19|20)\\d{2}|(?:19|20)\\d{2})';
  const dateRange = new RegExp('(' + dateToken + '\\s*(?:[-–—]|\\bto\\b)\\s*(?:' + dateToken + '|present|current|now|ongoing))|\\b(?:present|current|now|ongoing)\\b|\\b\\d+\\+?\\s+years?\\b', 'i');
  const singleDateCue = new RegExp('(?:^|[|•·]\\s*|(?:release|released|shipped|launched|published|completed|date)\\s*[:：]\\s*)(' + dateToken + ')\\s*$', 'i');
  const extractExperiencesFromSlice = (sliceLines: Array<string>, stopAtAnyDivider: boolean): Array<ExperienceItem> => {
    const extracted: Array<ExperienceItem> = [];
    let current: Partial<ExperienceItem> & { milestone?: boolean } | null = null;
    let bullets: Array<string> = [];
    let pendingHeader: { role: string; company: string } | null = null;
    const flush = () => {
      if (!current || !current.role || !current.startDate || (!current.milestone && !current.company)) return;
      if (degreeLinePattern.test(current.role) || degreeLinePattern.test(current.company || '')) { current = null; bullets = []; return; }
      extracted.push({ id: 'exp-' + extracted.length, company: current.company || '', role: current.role, startDate: current.startDate,
        endDate: current.endDate || '', location: current.location || '', bullets: bullets.slice(), isCurrent: current.isCurrent || false });
      current = null; bullets = [];
    };
    const parseHeader = (header: string): { role: string; company: string } => {
      const cleaned = header.replace(/^[\u2022*\-]+\s*/, '').trim();
      const at = cleaned.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
      if (at) return { role: at[1].trim(), company: at[2].trim() };
      const parts = cleaned.split(/\s*[|•]\s*|\s+[—–-]\s+/).map(part => part.trim()).filter(Boolean);
      if (parts.length >= 2) return { role: parts[0], company: parts.slice(1).join(' | ') };
      const commaParts = cleaned.split(/\s*,\s*/).map(part => part.trim()).filter(Boolean);
      if (commaParts.length === 2 && !/^(?:inc|llc|ltd|corp|co|plc|gmbh|pvt)\.?$/i.test(commaParts[1])) {
        return { role: commaParts[0], company: commaParts[1] };
      }
      return { role: cleaned, company: '' };
    };
    for (let index = 0; index < sliceLines.length; index += 1) {
      const line = sliceLines[index].trim();
      if (isDecoratedSectionDivider(line)) { if (stopAtAnyDivider) break; flush(); pendingHeader = null; continue; }
      const isBullet = /^[\u2022*\-]|^\d+[.)]/.test(line);
      const range = line.match(dateRange);
      const singleDate = range ? null : line.match(singleDateCue);
      const looksHeader = !isBullet && line.length <= 120 &&
        /(?:\b(at|company|manager|engineer|developer|architect|lead|director|specialist|associate|consultant|supervisor|executive|technician|intern|teacher|nurse|sales|accountant|designer|officer|coordinator|administrator|scientist|professor|fellow|advisor|liaison|writer|creator|founder|producer)\b|,\s*[^,]+$|\s*[|•]\s*|\s+[—–-]\s)/i.test(line);
      if (range) {
        const dateText = range[0].replace(/\s+/g, ' ').trim();
        const splitDates = dateText.match(/(.+?)\s*(?:[-–—]|\bto\b)\s*(.+)$/i);
        const isCurrent = /present|current|now|ongoing/i.test(dateText);
        const headerOnLine = line.replace(range[0], '').replace(/[|,–—-]+\s*$/, '').trim();
        if (headerOnLine) {
          const parsed = parseHeader(headerOnLine);
          if (parsed.role && parsed.company) { flush(); current = { ...parsed, startDate: splitDates?.[1]?.trim() || dateText, endDate: isCurrent ? 'Present' : splitDates?.[2]?.trim() || '', isCurrent }; pendingHeader = null; }
          else if (pendingHeader) { flush(); current = { ...pendingHeader, startDate: splitDates?.[1]?.trim() || dateText, endDate: isCurrent ? 'Present' : splitDates?.[2]?.trim() || '', isCurrent }; pendingHeader = null; }
          else if (current) { current.startDate = splitDates?.[1]?.trim() || dateText; current.endDate = isCurrent ? 'Present' : splitDates?.[2]?.trim() || ''; current.isCurrent = isCurrent; }
        } else if (pendingHeader) {
          flush(); current = { ...pendingHeader, startDate: splitDates?.[1]?.trim() || dateText, endDate: isCurrent ? 'Present' : splitDates?.[2]?.trim() || '', isCurrent }; pendingHeader = null;
        } else if (current) { current.startDate = splitDates?.[1]?.trim() || dateText; current.endDate = isCurrent ? 'Present' : splitDates?.[2]?.trim() || ''; current.isCurrent = isCurrent; }
      } else if (singleDate) {
        const token = (singleDate[1] ?? '').trim();
        const matchIndex = singleDate.index ?? 0;
        const prefix = line.slice(0, matchIndex + singleDate[0].length - token.length).replace(/[|•·:：\s-]+$/, '').trim();
        const milestoneRole = prefix.replace(/^[\u2022*\-]+\s*/, '').trim();
        if (milestoneRole && token) { flush(); current = { role: milestoneRole, company: '', startDate: token, endDate: token, isCurrent: false, milestone: true }; pendingHeader = null; }
        else if (pendingHeader && token) { flush(); current = { ...pendingHeader, startDate: token, endDate: token, isCurrent: false }; pendingHeader = null; }
      } else if (current && !isBullet && (/^[A-Z][A-Za-z0-9 &/()'-]{1,36}:\s+\S/.test(line) || /^[A-Z][A-Za-z0-9 &/()'-]{1,36}\s+[–—-]\s+[a-z]/.test(line))) {
        bullets.push(line);
      } else if (looksHeader && /\s+(?:at|@)\s+|\s*[|•]\s*|\s+[—–-]\s+/.test(line)) {
        const parsed = parseHeader(line); if (parsed.role && parsed.company) pendingHeader = parsed;
      } else if (pendingHeader && !pendingHeader.company && !isBullet && line.length <= 80 && !/[.!?]$/.test(line) && !dateRange.test(line) && !/^(location|remote|hybrid|on-site)\s*:/i.test(line)) {
        pendingHeader = { role: pendingHeader.role, company: line };
      } else if (looksHeader && !isBullet && !/\s+(?:at|@)\s+|\s*[|•]\s*|\s+[—–-]\s+/.test(line)) {
        pendingHeader = { role: line, company: '' };
      } else if (isBullet && current) {
        const bulletText = line.replace(/^[\u2022*\-]+\s*|^\d+[.)]\s*/, '').trim(); if (bulletText) bullets.push(bulletText);
      } else if (current && line.length > 2 && !/^(location|remote|hybrid|on-site)\s*:/i.test(line)) {
        const previous = bullets[bullets.length - 1];
        if (previous) bullets[bullets.length - 1] = /[A-Za-z]-$/.test(previous) && /^[a-z]/.test(line) ? previous.slice(0, -1) + line : previous + ' ' + line;
        else bullets.push(line);
      } else if (!current && looksHeader && /(?:\s+(?:at|@)\s+|,|\s*[|•]\s*|\s+[—–-]\s+)/.test(line)) {
        const parsed = parseHeader(line); if (parsed.role && parsed.company) pendingHeader = parsed;
      }
    }
    flush();
    return extracted;
  };
  const expIndex = lines.findIndex((line) => classifyCanonicalSection(line) === 'experience');
  if (expIndex >= 0) experiences.push(...extractExperiencesFromSlice(lines.slice(expIndex + 1), true));
  else experiences.push(...extractExperiencesFromSlice(lines, false));

  if (!detectedHeadline && experiences.length > 0 && experiences[0].role) detectedHeadline = experiences[0].role;

  // 5. Education Extraction (strictly parsed, zero fabrication)
  const education: Array<EducationItem> = [];
  const eduIndex = lines.findIndex((line) => classifyCanonicalSection(line) === 'education');
  const eduSourceLines = eduIndex !== -1 ? lines.slice(eduIndex + 1, eduIndex + 21) : lines;
  for (let index = 0; index < eduSourceLines.length; index += 1) {
    const line = eduSourceLines[index];
    if (eduIndex !== -1 && isDecoratedSectionDivider(line)) break;
    if (degreeLinePattern.test(line)) {
      const yearMatch = line.match(/(20\d\d|19\d\d)/);
      education.push({ id: 'edu-' + education.length, institution: line.split(/[-–|,]/)[0]?.trim() || line,
        degree: line.split(/[-–|,]/)[1]?.trim() || '', field: '', gradYear: yearMatch ? yearMatch[0] : '' });
    }
  }
  const projects: Array<ProjectItem> = [];
  const projIndex = lines.findIndex((line) => classifyCanonicalSection(line) === 'projects');
  if (projIndex !== -1) {
    const projectLines = lines.slice(projIndex + 1);
    for (let index = 0; index < Math.min(projectLines.length, 15); index += 1) {
      const line = projectLines[index]; if (isDecoratedSectionDivider(line)) break;
      if (line.length > 10 && line.length < 80) projects.push({ id: 'proj-' + projects.length, title: line, description: '', technologies: [] });
    }
  }
  const certifications: Array<CertificationItem> = [];
  const certIndex = lines.findIndex((line) => classifyCanonicalSection(line) === 'certifications');
  if (certIndex !== -1) {
    const certificationLines = lines.slice(certIndex + 1);
    for (let index = 0; index < Math.min(certificationLines.length, 12); index += 1) {
      const line = certificationLines[index]; if (isDecoratedSectionDivider(line)) break;
      if (line.length > 5 && line.length < 140) certifications.push({ id: 'cert-' + certifications.length, name: line, issuer: '', issueDate: '' });
    }
  }

  const crossSectionEvidenceGroups = [
    ...(experiences || []).flatMap(experience => (experience.bullets || []).map(bullet => [bullet])),
    ...(projects || []).flatMap(project => [
      [project.title],
      [project.description],
      ...(project.technologies || []).map(technology => [technology])
    ]),
    ...(certifications || []).map(certification => [certification.name])
  ];
  for (const group of crossSectionEvidenceGroups) {
    for (const phrase of normalizeExplicitSkillLines(group.filter(Boolean))) {
      if (!technicalSkills.some(skill => skill.toLowerCase() === phrase.toLowerCase())) technicalSkills.push(phrase);
    }
  }

  return {
    rawText,
    contactInfo: {
      name: detectedName,
      email: emailMatch ? emailMatch[0] : '',
      phone: phoneMatch ? phoneMatch[0] : '',
      location: '',
      linkedin: linkedinMatch ? linkedinMatch[0] : '',
      github: githubMatch ? githubMatch[0] : '',
      portfolio: portfolioMatch ? portfolioMatch[0] : ''
    },
    headline: detectedHeadline,
    summary,
    skills: {
      technical: technicalSkills,
      soft: softSkills,
      tools,
      domains
    },
    experiences,
    education,
    projects,
    certifications,
    stats: {
      wordCount: wordCount || rawText.split(/\s+/).filter(Boolean).length,
      pageCount: pageCount || 1,
      charCount: charCount || rawText.length,
      lastParsedDate: new Date().toISOString(),
      sourceFileName: fileName
    }
  };
}

/** Fill missing contact details from the signed-in local account without overwriting resume data. */
export function applyResumeAccountFallback(profile: MasterResume, accountName?: string, accountEmail?: string): MasterResume {
  return {
    ...profile,
    contactInfo: {
      ...profile.contactInfo,
      name: profile.contactInfo.name || accountName || '',
      email: profile.contactInfo.email || accountEmail || ''
    }
  };
}

/**
 * Maps raw unstructured text or MasterResume into the strict BYOC Target Output Schema
 */
export function mapResumeToTargetSchema(
  resume?: MasterResume | null,
  rawText?: string
): ByocStructuredApplicationData {
  if (!resume && rawText && rawText.trim().length > 0) {
    resume = parseRawResumeToStructured(rawText);
  }

  if (!resume) {
    return {
      personal_details: {
        full_name: '',
        email: '',
        phone: '',
        location: ''
      },
      professional_summary: '',
      work_experience: [],
      skills: [],
      education: []
    };
  }

  return {
    personal_details: {
      full_name: resume.contactInfo?.name || '',
      email: resume.contactInfo?.email || '',
      phone: resume.contactInfo?.phone || '',
      location: resume.contactInfo?.location || ''
    },
    professional_summary: resume.summary || '',
    work_experience: (resume.experiences || []).map((exp) => ({
      company: exp.company || '',
      role: exp.role || '',
      duration: [exp.startDate, exp.endDate].filter(Boolean).join(' - '),
      key_responsibilities: exp.bullets || []
    })),
    skills: Array.from(
      new Set([
        ...(resume.skills?.technical || []),
        ...(resume.skills?.soft || []),
        ...(resume.skills?.tools || []),
        ...(resume.skills?.domains || [])
      ])
    ),
    education: (resume.education || []).map((edu) => ({
      degree: [edu.degree, edu.field].filter(Boolean).join(' in '),
      institution: edu.institution || '',
      year: edu.gradYear || ''
    }))
  };
}

export interface SchemaValidationResult {
  isValid: boolean;
  isComplete: boolean;
  missingMandatoryFields: string[];
  warnings: string[];
  completenessPercent: number;
}

/**
 * Validates extracted career data against the mandatory application schema
 * and provides clear, user-friendly fallback alerts/empty-states.
 */
export function validateExtractedSchema(
  data: ByocStructuredApplicationData | MasterResume | null | undefined
): SchemaValidationResult {
  if (!data) {
    return {
      isValid: false,
      isComplete: false,
      missingMandatoryFields: [
        'Candidate Full Name',
        'Email Address',
        'Professional Summary',
        'Work Experience Milestones',
        'Skills & Competencies'
      ],
      warnings: ['No profile data is currently staged or loaded.'],
      completenessPercent: 0
    };
  }

  const missing: string[] = [];
  const warnings: string[] = [];
  let score = 0;

  const isTargetSchema = 'personal_details' in data;

  const name = isTargetSchema
    ? data.personal_details?.full_name
    : data.contactInfo?.name;
  const email = isTargetSchema
    ? data.personal_details?.email
    : data.contactInfo?.email;
  const phone = isTargetSchema
    ? data.personal_details?.phone
    : data.contactInfo?.phone;
  const summary = isTargetSchema
    ? data.professional_summary
    : data.summary;
  const experiences = isTargetSchema
    ? data.work_experience
    : data.experiences;
  const skills = isTargetSchema
    ? data.skills
    : data.skills?.technical;

  // 1. Mandatory: Candidate Name
  if (!name || name.trim().length === 0 || name.trim().toLowerCase() === 'candidate') {
    missing.push('Candidate Full Name');
    warnings.push('Full name could not be extracted with high confidence.');
  } else {
    score += 20;
  }

  // 2. Mandatory: Email Address
  if (!email || !email.includes('@')) {
    missing.push('Email Address');
    warnings.push('Valid email address is missing from contact details.');
  } else {
    score += 20;
  }

  // Optional: Phone
  if (!phone || phone.trim().length === 0) {
    warnings.push('Phone number is empty. (Optional, recommended for recruiter callbacks)');
  }

  // 3. Mandatory: Professional Summary
  if (!summary || summary.trim().length < 15) {
    missing.push('Professional Summary');
    warnings.push('Professional summary is missing or brief.');
  } else {
    score += 20;
  }

  // 4. Mandatory: Work Experience
  if (!Array.isArray(experiences) || experiences.length === 0) {
    missing.push('Work Experience Milestones');
    warnings.push('No work experience entries detected.');
  } else {
    score += 25;
  }

  // 5. Mandatory: Skills
  if (!Array.isArray(skills) || skills.length === 0) {
    missing.push('Skills & Competencies');
    warnings.push('No technical skills or competencies detected.');
  } else {
    score += 15;
  }

  return {
    isValid: missing.length === 0,
    isComplete: missing.length === 0 && warnings.length === 0,
    missingMandatoryFields: missing,
    warnings,
    completenessPercent: Math.min(100, score)
  };
}
