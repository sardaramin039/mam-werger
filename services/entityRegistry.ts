// Phase 101+: Entity Registry for Long-Form Document Consistency
export interface EntityItem {
  id: string;
  type: 'person' | 'place' | 'book' | 'institution' | 'historical' | 'scientific' | 'animal' | 'phrase';
  canonical: string;
  targetText: string;
  variants?: string[];
  forbiddenVariants?: string[];
  domain?: string;
  docId?: string;
}

export class EntityRegistry {
  private static entitiesMap: Map<string, EntityItem> = new Map();

  static registerEntity(entity: Omit<EntityItem, 'id'>): EntityItem {
    const id = `ENTITY-${(this.entitiesMap.size + 1).toString().padStart(4, '0')}`;
    const item: EntityItem = { id, ...entity };
    const key = entity.canonical.toLowerCase().trim();
    this.entitiesMap.set(key, item);
    return item;
  }

  static getEntity(canonicalName: string): EntityItem | undefined {
    return this.entitiesMap.get(canonicalName.toLowerCase().trim());
  }

  static buildEntityContext(sourceText: string): string {
    const matched: string[] = [];
    for (const [key, item] of this.entitiesMap) {
      if (sourceText.toLowerCase().includes(key)) {
        matched.push(`${item.canonical} -> ${item.targetText}`);
      }
    }
    return matched.length > 0 ? `Entity Lock:\n${matched.join('\n')}` : '';
  }

  static extractAndApplyEntities(sourceText: string, targetText: string): { normalizedTarget: string; detectedEntities: EntityItem[] } {
    let normalized = targetText;
    const detected: EntityItem[] = [];

    for (const [_, item] of this.entitiesMap) {
      if (sourceText.toLowerCase().includes(item.canonical.toLowerCase())) {
        detected.push(item);
        if (item.variants) {
          for (const variant of item.variants) {
            if (normalized.includes(variant)) {
              normalized = normalized.replaceAll(variant, item.targetText);
            }
          }
        }
      }
    }

    return { normalizedTarget: normalized, detectedEntities: detected };
  }

  static clear(): void {
    this.entitiesMap.clear();
  }
}
