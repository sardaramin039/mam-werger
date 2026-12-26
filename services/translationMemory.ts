import { TranslationMemoryEntry, SourceLanguage, Language } from '../types';

export class TranslationMemory {
  private static memoryStore: TranslationMemoryEntry[] = [];

  public static store(sourceText: string, targetText: string, languagePair = 'en-ku'): void {
    this.addEntry({
      sourceSegment: sourceText,
      targetSegment: targetText,
      sourceLanguage: SourceLanguage.ENGLISH,
      targetLanguage: Language.KURDISH,
      quality: 1.0,
      approved: true,
      domain: 'academic'
    });
  }

  public static lookup(sourceText: string, languagePair = 'en-ku'): string | null {
    const match = this.findMatch(sourceText, SourceLanguage.ENGLISH, Language.KURDISH);
    return match ? match.targetSegment : null;
  }

  /**
   * Adds an approved segment pair into translation memory.
   */
  public static addEntry(entry: Omit<TranslationMemoryEntry, 'id' | 'createdAt'>): TranslationMemoryEntry {
    const newEntry: TranslationMemoryEntry = {
      ...entry,
      id: `tm-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      createdAt: Date.now()
    };
    this.memoryStore.unshift(newEntry);
    return newEntry;
  }

  /**
   * Searches for exact or high-confidence matches in translation memory.
   */
  public static findMatch(
    sourceSegment: string,
    sourceLang: SourceLanguage,
    targetLang: Language
  ): TranslationMemoryEntry | null {
    if (!sourceSegment || sourceSegment.trim().length === 0) return null;
    const cleanSource = sourceSegment.trim().toLowerCase();

    const exactMatch = this.memoryStore.find(
      item => item.sourceSegment.trim().toLowerCase() === cleanSource &&
              item.sourceLanguage === sourceLang &&
              item.targetLanguage === targetLang &&
              item.approved
    );

    return exactMatch || null;
  }
}
