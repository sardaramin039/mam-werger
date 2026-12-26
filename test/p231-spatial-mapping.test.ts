import { SpatialMappingEngine, SpatialTextBlock, ImageDimensions } from '../services/spatialMappingEngine';

async function runTest() {
  console.log("=== P231: SPATIAL MAPPING & SVG OVERLAY TEST ===");

  const dimensions: ImageDimensions = { width: 800, height: 600 };
  const blocks: SpatialTextBlock[] = [
    {
      id: "b1",
      sourceText: "Control Group",
      translatedText: "گرووپی کۆنترۆڵ",
      bbox: { x: 100, y: 150, width: 200, height: 40 },
      fontSize: 24,
      fontFamily: "Peshawa, Arial"
    },
    {
      id: "b2",
      sourceText: "Experimental Group",
      translatedText: "گرووپی تاقیکاری",
      bbox: { x: 500, y: 150, width: 200, height: 40 },
      fontSize: 24,
      fontFamily: "Peshawa, Arial"
    }
  ];

  const svg = SpatialMappingEngine.generateSVGOverlay(dimensions, blocks, "chart_base.png");
  
  if (svg.includes("<svg") && svg.includes("گرووپی کۆنترۆڵ") && svg.includes('x="200"')) {
    console.log("✅ P231 Spatial Mapping SVG Overlay Test PASSED");
  } else {
    console.error("❌ SVG generation failed");
    process.exit(1);
  }

  const html = SpatialMappingEngine.generateHTMLOverlay(dimensions, blocks, "chart_base.png");
  if (html.includes("academic-image-container") && html.includes("گرووپی تاقیکاری")) {
    console.log("✅ P231 Spatial Mapping HTML Overlay Test PASSED");
  } else {
    console.error("❌ HTML generation failed");
    process.exit(1);
  }
}

runTest().catch(console.error);
