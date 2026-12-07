import { KNOWLEDGE_SECTION_IDS, KNOWLEDGE_TEXT } from "@/lib/generated/knowledge";

export const knowledgeText: string = KNOWLEDGE_TEXT;
export const knowledgeSectionIds: readonly string[] = KNOWLEDGE_SECTION_IDS;

const idSet = new Set<string>(KNOWLEDGE_SECTION_IDS);

export function isKnownSectionId(id: string): boolean {
  return idSet.has(id);
}
