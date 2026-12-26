// Spatial Mapping Engine for Academic Image/Chart Translation
// Addresses the gap of replacing text destructively by using non-destructive SVG bounding box overlays.

export interface SpatialTextBlock {
  id: string;
  sourceText: string;
  translatedText?: string;
  bbox: { x: number; y: number; width: number; height: number };
  fontSize?: number;
  fontFamily?: string;
}

export interface ImageDimensions {
  width: number;
  height: number;
}

const RTL_TEXT_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

export class SpatialMappingEngine {
  /**
   * Allows only safe https/http URLs, single-leading-slash relative paths,
   * or base64-encoded raster data:image/* URIs. Strips unsafe schemes and quotes.
   */
  public static sanitizeMediaUrl(url: string): string {
    if (!url || typeof url !== 'string') return '';
    const trimmed = url.trim();
    if (!trimmed || /[\s"'()<>\\]/.test(trimmed)) {
      return '';
    }
    if (SAFE_DATA_IMAGE_RE.test(trimmed)) {
      return trimmed;
    }
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      return trimmed;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return trimmed;
      }
    } catch {
      // Invalid URL
    }
    return '';
  }

  /**
   * Strips any characters outside [a-zA-Z0-9,\s\-'] from CSS/SVG font-family values.
   */
  public static sanitizeFontFamily(font: string | undefined, fallback = 'Arial, sans-serif'): string {
    if (!font || typeof font !== 'string') return fallback;
    const cleaned = font.replace(/[^a-zA-Z0-9,\s\-']/g, '').trim();
    return cleaned || fallback;
  }

  private static detectDirection(text: string): 'rtl' | 'ltr' {
    return RTL_TEXT_RE.test(text) ? 'rtl' : 'ltr';
  }

  /**
   * Generates a non-destructive SVG overlay to layer translated text exactly over the original image.
   * This preserves charts, diagrams, and scientific figures while providing translated labels.
   */
  public static generateSVGOverlay(
    dimensions: ImageDimensions,
    blocks: SpatialTextBlock[],
    imageUrl: string
  ): string {
    const dimW = Number(dimensions.width) || 0;
    const dimH = Number(dimensions.height) || 0;
    const safeUrl = this.sanitizeMediaUrl(imageUrl);

    let svg = `<svg width="${dimW}" height="${dimH}" viewBox="0 0 ${dimW} ${dimH}" xmlns="http://www.w3.org/2000/svg">\n`;

    if (safeUrl) {
      svg += `  <image href="${this.escapeXml(safeUrl)}" x="0" y="0" width="${dimW}" height="${dimH}" preserveAspectRatio="none" />\n`;
    }

    for (const block of blocks) {
      if (!block.translatedText) continue;

      const x = Number(block.bbox.x) || 0;
      const y = Number(block.bbox.y) || 0;
      const width = Number(block.bbox.width) || 0;
      const height = Number(block.bbox.height) || 0;
      const fontSize = Number(block.fontSize) || height * 0.8;
      const safeFont = this.escapeXml(this.sanitizeFontFamily(block.fontFamily, 'Arial, sans-serif'));
      const dir = this.detectDirection(block.translatedText);

      svg += `  <rect x="${x}" y="${y}" width="${width}" height="${height}" fill="white" fill-opacity="0.9" rx="2" />\n`;

      const textX = x + width / 2;
      const textY = y + height / 2 + fontSize * 0.35;

      svg += `  <text x="${textX}" y="${textY}" font-family="${safeFont}" font-size="${fontSize}px" fill="black" text-anchor="middle" direction="${dir}">${this.escapeXml(block.translatedText)}</text>\n`;
    }

    svg += `</svg>`;
    return svg;
  }

  /**
   * Generates HTML with CSS absolute positioning as an alternative to SVG.
   * Useful for web-based readers where text needs to be selectable.
   */
  public static generateHTMLOverlay(
    dimensions: ImageDimensions,
    blocks: SpatialTextBlock[],
    imageUrl: string
  ): string {
    const dimW = Number(dimensions.width) || 0;
    const dimH = Number(dimensions.height) || 0;
    const safeUrl = this.sanitizeMediaUrl(imageUrl);
    const bgCss = safeUrl ? `url('${this.escapeHtml(safeUrl)}')` : 'none';

    let html = `<div class="academic-image-container" style="position: relative; width: ${dimW}px; height: ${dimH}px; background-image: ${bgCss}; background-size: cover; background-position: center;">\n`;

    for (const block of blocks) {
      if (!block.translatedText) continue;

      const x = Number(block.bbox.x) || 0;
      const y = Number(block.bbox.y) || 0;
      const width = Number(block.bbox.width) || 0;
      const height = Number(block.bbox.height) || 0;
      const fontSize = Number(block.fontSize) || height * 0.8;
      const safeFont = this.escapeHtml(this.sanitizeFontFamily(block.fontFamily, 'sans-serif'));
      const dir = this.detectDirection(block.translatedText);

      html += `  <div dir="${dir}" style="position: absolute; left: ${x}px; top: ${y}px; width: ${width}px; height: ${height}px; display: flex; align-items: center; justify-content: center; background-color: rgba(255, 255, 255, 0.9); border-radius: 2px; color: black; font-family: ${safeFont}; font-size: ${fontSize}px; text-align: center; direction: ${dir};">`;
      html += this.escapeHtml(block.translatedText);
      html += `</div>\n`;
    }

    html += `</div>`;
    return html;
  }

  private static escapeXml(unsafe: string): string {
    return unsafe.replace(/[<>&'"]/g, function (c) {
      switch (c) {
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '&':
          return '&amp;';
        case "'":
          return '&apos;';
        case '"':
          return '&quot;';
      }
      return c;
    });
  }

  private static escapeHtml(unsafe: string): string {
    return this.escapeXml(unsafe);
  }
}
