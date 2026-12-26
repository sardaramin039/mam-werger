import { TerminologyEntry } from '../types';

export class TerminologyManager {
  private static defaultTerms: TerminologyEntry[] = [
    {
      id: 'term-1',
      sourceTerm: 'epistemology',
      targetTerm: 'زانستی زانین',
      languagePair: 'en-ku',
      domain: 'academic',
      definition: 'The theory of knowledge',
      status: 'approved',
      approvedByUser: true,
      createdAt: Date.now(),
      updatedAt: Date.now()
    },
    {
      id: 'term-2',
      sourceTerm: 'methodology',
      targetTerm: 'میتۆدۆلۆجیا / ڕێبازەگەری',
      languagePair: 'en-ku',
      domain: 'academic',
      status: 'approved',
      approvedByUser: true,
      createdAt: Date.now(),
      updatedAt: Date.now()
    },
    {
      id: 'term-3',
      sourceTerm: 'artificial intelligence',
      targetTerm: 'ژیریی دەستکرد',
      languagePair: 'en-ku',
      domain: 'technical',
      status: 'approved',
      approvedByUser: true,
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
  ];

  public static addTerm(params: { sourceTerm: string; targetTerm: string; domain?: string; dialect?: string }): void {
    this.defaultTerms.push({
      id: `term_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
      sourceTerm: params.sourceTerm,
      targetTerm: params.targetTerm,
      languagePair: 'en-ku',
      domain: params.domain || 'academic',
      status: 'approved',
      approvedByUser: true,
      createdAt: Date.now(),
      updatedAt: Date.now()
    });
  }

  public static getGlossaryForPrompt(sourceText: string): string {
    const terms = this.getMatchingTerms(sourceText);
    return this.buildTerminologyPrompt(terms);
  }

  /**
   * Retrieves active terminology for a given domain and source text.
   */
  public static getMatchingTerms(sourceText: string, domain?: string): TerminologyEntry[] {
    if (!sourceText) return [];
    const lower = sourceText.toLowerCase();

    return this.defaultTerms.filter(term => {
      if (term.status !== 'approved') return false;
      return lower.includes(term.sourceTerm.toLowerCase());
    });
  }

  /**
   * Constructs prompt instructions to enforce mandatory terminology mapping.
   */
  public static buildTerminologyPrompt(terms: TerminologyEntry[]): string {
    if (!terms || terms.length === 0) return '';

    let prompt = "\n\n### MANDATORY TERMINOLOGY GLOSSARY ###\nYou MUST strictly use the following approved translations for these exact terms:\n";
    terms.forEach(t => {
      prompt += `- "${t.sourceTerm}" -> "${t.targetTerm}"\n`;
    });
    prompt += "Do NOT override these terms with alternative synonyms.\n";
    return prompt;
  }
}
