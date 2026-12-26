import { EntityRegistry } from '../services/entityRegistry';

async function testP216Entities() {
  console.log("=== P216: ENTITY CONSISTENCY REGISTRY TEST ===");
  EntityRegistry.registerEntity({
    type: 'person',
    canonical: 'Al-Ghazali',
    targetText: 'ئەلغەزالی'
  });

  const prompt = EntityRegistry.buildEntityContext('Al-Ghazali authored books on philosophy.');
  if (!prompt.includes('ئەلغەزالی')) {
    throw new Error("Entity consistency context construction failed");
  }
  console.log("✅ P216 Entity Consistency Registry Test PASSED");
}

testP216Entities().catch(e => { console.error(e); process.exit(1); });
