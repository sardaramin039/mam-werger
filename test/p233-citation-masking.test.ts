import { CitationRegistry } from '../services/citationRegistry';

async function runTest() {
  console.log("=== P233: CITATION & LINK MASKING ENGINE TEST ===");

  const sourceText = "Please see the guidelines at https://example.com/guidelines and refer to Smith (2024, p. 12). Also note [^1] and [12] for DOI 10.1234/abc-xyz.";
  
  const { maskedString, tokenMap } = CitationRegistry.maskAnchors(sourceText);
  
  console.log("Masked String:", maskedString);
  console.log("Token Map:", tokenMap);
  
  if (maskedString.includes("https://") || maskedString.includes("(Smith, 2024, p. 12)")) {
    console.error("❌ Masking failed: Original tokens leaked into masked string.");
    process.exit(1);
  }

  // Simulate translation (the LLM might accidentally add spaces around tokens)
  const simulatedTranslated = `تکایە بڕوانە ڕێنماییەکان لە ${Object.keys(tokenMap)[0]} وە ئاماژە بە ${Object.keys(tokenMap)[4] || '(Smith, 2024, p. 12)'} بکە. هەروەها تێبینی ${Object.keys(tokenMap)[2]} و ${Object.keys(tokenMap)[3]} بکە بۆ DOI ${Object.keys(tokenMap)[1]}.`;
  
  const unmaskedText = CitationRegistry.unmaskAnchors(simulatedTranslated, tokenMap);
  console.log("Unmasked Text:", unmaskedText);

  if (
    unmaskedText.includes("https://example.com/guidelines") &&
    unmaskedText.includes("(Smith, 2024, p. 12)") &&
    unmaskedText.includes("[^1]") &&
    unmaskedText.includes("[12]") &&
    unmaskedText.includes("10.1234/abc-xyz")
  ) {
    console.log("✅ P233 Citation Masking/Unmasking PASSED");
  } else {
    console.error("❌ Unmasking failed: Original tokens were not fully restored.");
    process.exit(1);
  }
}

runTest().catch(console.error);
