// Phase 101+: Citation & Number Immutability Registry Engine

export interface ExtractedAnchors {
  brackets: string[]; // [1], [2], [17]
  dois: string[];     // 10.1000/182
  isbns: string[];    // ISBN 978-3-16-148410-0
  urls: string[];     // https://...
  percentages: string[]; // 17.5%
  decimals: string[]; // 98.5
  dates: string[];    // 2024, 1999-12-31
}

export interface AnchorValidationResult {
  passed: boolean;
  missingAnchors: Array<{ type: string; value: string }>;
}

export interface MaskedText {
  maskedString: string;
  tokenMap: Record<string, string>;
}

export class CitationRegistry {
  /**
   * Replaces citations, URLs, DOIs, and footnotes with safe tokens to prevent AI distortion.
   */
  static maskAnchors(sourceText: string): MaskedText {
    let maskedString = sourceText;
    const tokenMap: Record<string, string> = {};
    let tokenCounter = 1;

    // Ordered patterns to extract (from most specific to least specific)
    const patterns = [
      { type: 'URL', regex: /https?:\/\/[^\s)\\]+/g },
      { type: 'DOI', regex: /\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+\b/g },
      { type: 'ISBN', regex: /\bISBN\s?(?:-13|-10)?:?\s?[0-9xX-]{10,17}\b/gi },
      { type: 'FOOTNOTE', regex: /\[\^[^\]]+\]/g }, // Markdown footnotes like [^1] or [^note]
      { type: 'CITATION_NUM', regex: /\[\d+\]/g }, // Numeric citations like [12]
      { type: 'CITATION_AUTHOR', regex: /\([A-Za-z\s.,&]+(?:et\s+al\.)?,\s*\d{4}(?:,\s*p\.\s*\d+)?\)/g } // (Smith, 2024) or (Smith et al., 2024, p. 12)
    ];

    for (const { type, regex } of patterns) {
      const matches = maskedString.match(regex);
      if (matches) {
        // Unique matches to avoid replacing a tokenized string by accident
        const uniqueMatches = Array.from(new Set(matches));
        
        for (const match of uniqueMatches) {
          const token = `__${type}_${tokenCounter}__`;
          tokenMap[token] = match;
          
          // Use global replace with exact string match for safety
          maskedString = maskedString.split(match).join(token);
          tokenCounter++;
        }
      }
    }

    return { maskedString, tokenMap };
  }

  /**
   * Restores the original values back into the translated text, replacing the safe tokens.
   */
  static unmaskAnchors(translatedText: string, tokenMap: Record<string, string>): string {
    let restoredText = translatedText;
    for (const [token, originalValue] of Object.entries(tokenMap)) {
      // In case the AI messed up the token formatting slightly (e.g., added spaces around it),
      // we do a standard replace, and also a fallback replace for malformed tokens.
      restoredText = restoredText.split(token).join(originalValue);
      
      // Attempt to catch AI mangled tokens (e.g. __ URL_1 __)
      const tokenCore = token.replace(/__/g, '');
      const mangledRegex = new RegExp(`__\\s*${tokenCore}\\s*__`, 'g');
      restoredText = restoredText.replace(mangledRegex, originalValue);
    }
    return restoredText;
  }

  static extractAnchors(text: string): ExtractedAnchors {
    const brackets = text.match(/\[\d+\]/g) || [];
    const dois = text.match(/\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+\b/g) || [];
    const isbns = text.match(/\bISBN\s?(?:-13|-10)?:?\s?[0-9xX-]{10,17}\b/gi) || [];
    const urls = text.match(/https?:\/\/[^\s]+/g) || [];
    const percentages = text.match(/\b\d+(?:[\.,]\d+)?%\b/g) || [];
    const decimals = text.match(/\b\d+[\.,]\d+\b/g) || [];
    const dates = text.match(/\b(?:18|19|20)\d{2}\b/g) || [];

    return {
      brackets: Array.from(new Set(brackets)),
      dois: Array.from(new Set(dois)),
      isbns: Array.from(new Set(isbns)),
      urls: Array.from(new Set(urls)),
      percentages: Array.from(new Set(percentages)),
      decimals: Array.from(new Set(decimals)),
      dates: Array.from(new Set(dates))
    };
  }

  static verifyAnchors(anchors: ExtractedAnchors, targetText: string): { isVerified: boolean; missingAnchors: Array<{ type: string; value: string }> } {
    const missingAnchors: Array<{ type: string; value: string }> = [];

    for (const b of anchors.brackets) if (!targetText.includes(b)) missingAnchors.push({ type: 'bracket', value: b });
    for (const d of anchors.dois) if (!targetText.includes(d)) missingAnchors.push({ type: 'doi', value: d });
    for (const u of anchors.urls) if (!targetText.includes(u)) missingAnchors.push({ type: 'url', value: u });
    for (const p of anchors.percentages) if (!targetText.includes(p)) missingAnchors.push({ type: 'percentage', value: p });

    return {
      isVerified: missingAnchors.length === 0,
      missingAnchors
    };
  }

  static validateAnchors(sourceText: string, targetText: string): AnchorValidationResult {
    const sourceAnchors = this.extractAnchors(sourceText);
    const missingAnchors: Array<{ type: string; value: string }> = [];

    // Check brackets
    for (const bracket of sourceAnchors.brackets) {
      if (!targetText.includes(bracket)) {
        missingAnchors.push({ type: 'bracket', value: bracket });
      }
    }

    // Check DOIs
    for (const doi of sourceAnchors.dois) {
      if (!targetText.includes(doi)) {
        missingAnchors.push({ type: 'doi', value: doi });
      }
    }

    // Check URLs
    for (const url of sourceAnchors.urls) {
      if (!targetText.includes(url)) {
        missingAnchors.push({ type: 'url', value: url });
      }
    }

    // Check percentages
    for (const pct of sourceAnchors.percentages) {
      if (!targetText.includes(pct)) {
        missingAnchors.push({ type: 'percentage', value: pct });
      }
    }

    return {
      passed: missingAnchors.length === 0,
      missingAnchors
    };
  }

  static repairAnchors(targetText: string, missingAnchors: Array<{ type: string; value: string }>): string {
    let repaired = targetText;
    for (const anchor of missingAnchors) {
      if (!repaired.includes(anchor.value)) {
        repaired += ` [${anchor.type.toUpperCase()}: ${anchor.value}]`;
      }
    }
    return repaired;
  }
}
