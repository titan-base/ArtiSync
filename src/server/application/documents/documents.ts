import type { PersonalDocumentRepository } from "../../domain/documents/documents";

export function createDocumentService(repository: PersonalDocumentRepository) {
  return repository;
}
