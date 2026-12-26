import { Request, Response, NextFunction } from 'express';

export interface FileValidationOptions {
  maxSizeBytes?: number;
  allowedExtensions?: string[];
  allowedMimeTypes?: string[];
}

const DEFAULT_MAX_SIZE = 15 * 1024 * 1024; // 15MB default inline limit

const ALLOWED_EXTENSIONS = [
  'pdf',
  'docx',
  'doc',
  'txt',
  'epub',
  'html',
  'md',
  'rtf',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'mp3',
  'wav',
  'm4a',
  'ogg',
  'oga',
  'flac',
  'aac',
  'srt',
  'vtt',
  'mp4',
  'mkv',
  'avi',
  'mov',
  'webm',
  'mpeg',
  'mpg',
  'json',
  'csv',
];

const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'text/plain',
  'application/epub+zip',
  'text/html',
  'text/markdown',
  'text/rtf',
  'application/rtf',
  'text/csv',
  'application/json',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/ogg',
  'audio/flac',
  'audio/aac',
  'audio/webm',
  'video/mp4',
  'video/x-matroska',
  'video/quicktime',
  'video/mov',
  'video/webm',
  'video/avi',
  'video/mpeg',
  'text/vtt',
  'application/x-subrip',
  'application/octet-stream',
];

const MIME_TO_EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/msword': 'doc',
  'application/epub+zip': 'epub',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/aac': 'aac',
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/mov': 'mov',
  'video/x-matroska': 'mkv',
  'video/avi': 'avi',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/html': 'html',
  'text/csv': 'csv',
  'application/json': 'json',
  'text/vtt': 'vtt',
  'application/x-subrip': 'srt',
  'text/rtf': 'rtf',
  'application/rtf': 'rtf',
};

const TEXT_EXTENSIONS = new Set(['txt', 'md', 'srt', 'vtt', 'html', 'csv', 'json', 'rtf']);

/**
 * Strips an optional `data:<mime>;base64,` prefix without duplicating multi-megabyte payloads unnecessarily.
 */
const stripDataUrlPrefix = (raw: string): string => {
  if (raw.startsWith('data:')) {
    const markerIdx = raw.indexOf(';base64,');
    if (markerIdx !== -1 && markerIdx < 256) {
      return raw.slice(markerIdx + 8);
    }
  }
  return raw;
};

/**
 * Computes exact decoded byte length from a base64 string without allocating the full decoded buffer.
 */
export const computeBase64DecodedBytes = (base64Payload: string): number => {
  const cleanLen = base64Payload.replace(/\s+/g, '').length;
  if (cleanLen === 0) return 0;

  let padding = 0;
  let i = base64Payload.length - 1;
  while (i >= 0 && /\s/.test(base64Payload[i])) i--;
  if (i >= 0 && base64Payload[i] === '=') {
    padding++;
    i--;
    while (i >= 0 && /\s/.test(base64Payload[i])) i--;
    if (i >= 0 && base64Payload[i] === '=') {
      padding++;
    }
  }

  return Math.max(0, Math.floor((cleanLen * 3) / 4) - padding);
};

/**
 * Validates binary magic numbers (file signatures).
 * Fails closed for unknown binary extensions while permitting verified text formats.
 */
export const validateMagicNumber = (buffer: Buffer, fileExt: string): boolean => {
  if (!buffer || buffer.length === 0) return false;

  const ext = fileExt.toLowerCase();
  if (TEXT_EXTENSIONS.has(ext)) {
    return true;
  }

  if (buffer.length < 4) return false;

  const hex = buffer.subarray(0, 12).toString('hex').toUpperCase();
  const ascii0_4 = buffer.subarray(0, 4).toString('ascii');
  const ascii4_8 = buffer.length >= 8 ? buffer.subarray(4, 8).toString('ascii') : '';
  const ascii8_12 = buffer.length >= 12 ? buffer.subarray(8, 12).toString('ascii') : '';

  switch (ext) {
    case 'pdf':
      return hex.startsWith('25504446'); // %PDF
    case 'png':
      return hex.startsWith('89504E47'); // \x89PNG
    case 'jpg':
    case 'jpeg':
      return hex.startsWith('FFD8FF');
    case 'gif':
      return ascii0_4 === 'GIF8';
    case 'webp':
      return buffer.length >= 12 && ascii0_4 === 'RIFF' && ascii8_12 === 'WEBP';
    case 'wav':
      return buffer.length >= 12 && ascii0_4 === 'RIFF' && ascii8_12 === 'WAVE';
    case 'avi':
      return buffer.length >= 12 && ascii0_4 === 'RIFF' && ascii8_12 === 'AVI ';
    case 'mp4':
    case 'm4a':
      return buffer.length >= 8 && ascii4_8 === 'ftyp';
    case 'mov':
      return (
        buffer.length >= 8 &&
        (ascii4_8 === 'ftyp' ||
          ascii4_8 === 'moov' ||
          ascii4_8 === 'wide' ||
          ascii4_8 === 'mdat' ||
          ascii4_8 === 'free')
      );
    case 'mp3':
      return hex.startsWith('494433') || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
    case 'webm':
    case 'mkv':
      return hex.startsWith('1A45DFA3'); // EBML
    case 'ogg':
    case 'oga':
      return ascii0_4 === 'OggS';
    case 'flac':
      return ascii0_4 === 'fLaC';
    case 'aac':
      return (
        (buffer[0] === 0xff && (buffer[1] === 0xf1 || buffer[1] === 0xf9)) ||
        ascii0_4 === 'ADIF'
      );
    case 'mpeg':
    case 'mpg':
      return hex.startsWith('000001BA') || hex.startsWith('000001B3');
    case 'docx':
    case 'epub':
      return hex.startsWith('504B0304'); // PK\x03\x04
    case 'doc':
      return buffer.length >= 8 && hex.startsWith('D0CF11E0A1B11AE1');
    default:
      // Fail closed on any unrecognized binary extension
      return false;
  }
};

/**
 * Path Traversal Sanitizer
 * Strips dangerous directory traversal characters (../, ..\, etc.)
 */
export const sanitizeFilename = (filename: string): string => {
  if (!filename) return 'unnamed_file';
  return filename
    .replace(/(\.\.[\/\\])+/g, '')
    .replace(/[^a-zA-Z0-9_\-\.]/g, '_');
};

/**
 * Express Middleware for File Validation
 * Inspects fileData || mediaData || fileBase64, enforces real decoded byte limits,
 * validates extension & MIME type, and verifies binary magic bytes using only the first 64 base64 chars.
 */
export const validateFileUpload = (options: FileValidationOptions = {}) => {
  const maxSizeBytes = options.maxSizeBytes || DEFAULT_MAX_SIZE;
  const extensions = options.allowedExtensions || ALLOWED_EXTENSIONS;
  const mimeTypes = options.allowedMimeTypes || ALLOWED_MIME_TYPES;

  return (req: Request, res: Response, next: NextFunction) => {
    const body = req.body || {};
    const { fileName, fileType, mimeType } = body;
    const rawPayload = body.fileData || body.mediaData || body.fileBase64;

    if (!rawPayload) {
      return next(); // Not a file request
    }

    if (typeof rawPayload !== 'string') {
      return res.status(400).json({ error: 'Malformed file payload.' });
    }

    const base64Body = stripDataUrlPrefix(rawPayload);

    // Validate base64 alphabet on sample before decoding
    const headRaw = base64Body.slice(0, 64).replace(/\s+/g, '');
    if (!headRaw || !/^[A-Za-z0-9+/=]+$/.test(headRaw)) {
      return res.status(400).json({ error: 'Malformed base64 file payload.' });
    }

    // 1. Real decoded byte size check (never trust client-supplied fileSize)
    const decodedBytes = computeBase64DecodedBytes(base64Body);
    if (decodedBytes <= 0) {
      return res.status(400).json({ error: 'Empty or malformed base64 file payload.' });
    }
    if (decodedBytes > maxSizeBytes) {
      return res.status(400).json({
        error: `File size (${(decodedBytes / (1024 * 1024)).toFixed(1)}MB) exceeds maximum allowed limit (${(maxSizeBytes / (1024 * 1024)).toFixed(0)}MB).`,
      });
    }

    // 2. Extension check (if fileName has an extension)
    const rawExt =
      typeof fileName === 'string' && fileName.includes('.')
        ? fileName.split('.').pop()?.toLowerCase()
        : undefined;
    if (rawExt && !extensions.includes(rawExt)) {
      return res.status(400).json({
        error: `Invalid file extension '.${rawExt}'. Allowed extensions: ${extensions.join(', ')}`,
      });
    }

    // 3. MIME type check (strip ;codecs=... parameters)
    const rawMime = fileType || mimeType;
    const cleanMime =
      typeof rawMime === 'string' && rawMime.trim()
        ? rawMime.split(';')[0].trim().toLowerCase()
        : '';

    if (cleanMime && !mimeTypes.includes(cleanMime)) {
      return res.status(400).json({
        error: `Invalid file MIME type '${cleanMime}'.`,
      });
    }

    // 4. Binary Magic Number check using ONLY the first 64 base64 chars (~48 bytes)
    const effectiveExt = rawExt || (cleanMime ? MIME_TO_EXT[cleanMime] : undefined);
    try {
      const alignedLen = Math.floor(headRaw.length / 4) * 4;
      const sampleStr = alignedLen >= 4 ? headRaw.slice(0, alignedLen) : headRaw;
      const headBuffer = Buffer.from(sampleStr, 'base64');

      if (effectiveExt && !validateMagicNumber(headBuffer, effectiveExt)) {
        return res.status(400).json({
          error: `File signature validation failed. File type '${effectiveExt}' does not match binary content.`,
        });
      }
    } catch {
      return res.status(400).json({
        error: 'Malformed base64 file payload.',
      });
    }

    // 5. Sanitize filename on req.body
    if (req.body.fileName) {
      req.body.fileName = sanitizeFilename(String(req.body.fileName));
    }

    next();
  };
};
