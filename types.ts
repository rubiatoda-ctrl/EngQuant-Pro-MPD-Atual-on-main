export interface ExtractedItem {
  id: string;
  category: string;
  description: string; // Portuguese (Default)
  descriptionEn?: string; // English translation
  unit: string;
  quantity: number;
  manufacturer?: string; // New field for Brand/Vendor
  sourceFile: string;
  pageNumber: number;
  projectName?: string; // Project context
  notes?: string;
  confidence: 'High' | 'Medium' | 'Low';
}

export enum FileStatus {
  IDLE = 'IDLE',
  READING = 'READING',
  ANALYZING = 'ANALYZING',
  COMPLETED = 'COMPLETED',
  ERROR = 'ERROR'
}

export interface ProjectFile {
  id: string;
  file: File;
  status: FileStatus;
  progress: number; // 0 to 100
  pageCount: number;
  errorMessage?: string;
}

export interface ProcessingStats {
  totalMaterials: number;
  processedFiles: number;
  lastUpdated: Date;
}