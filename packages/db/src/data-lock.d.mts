export class DataFolderInUse extends Error {
  constructor(directory: string, owner: string)
}
export function lockDataFolder(dataDir: string, holder?: string): () => void
