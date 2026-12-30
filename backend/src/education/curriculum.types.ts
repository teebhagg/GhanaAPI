export interface CurriculumIndicator {
  id: string;
  description: string;
}

export interface CurriculumStandard {
  id: string;
  description: string;
  learning_indicators: CurriculumIndicator[];
  pedagogical_exemplars: string[];
  assessment: Array<{ id: string; description: string }>;
  source_page: number;
  [key: string]: unknown;
}

export interface CurriculumLearningOutcome {
  id: string;
  description: string;
  skills_competencies_values?: {
    twenty_first_century_competencies: string[];
    gesi_sel_and_shared_national_values: string[];
  };
  source_page?: number;
}

export interface CurriculumSubstrand {
  number: number;
  name: string | null;
  learning_outcomes?: CurriculumLearningOutcome[];
  teaching_and_learning_resources?: string[];
  content_standards: CurriculumStandard[];
}

export interface CurriculumStrand {
  number: number;
  name: string;
  substrands: CurriculumSubstrand[];
}

export interface CurriculumSubject {
  subject: string;
  strands: CurriculumStrand[];
}

export interface CurriculumLevel {
  level: string;
  subjects: CurriculumSubject[];
}

export interface CurriculumEntry {
  year: string;
  level: string;
  subject: string;
  strand: CurriculumStrand;
  substrand: CurriculumSubstrand;
}

export interface CurriculumSource {
  title: string;
  publisher: string;
  publication_date: string;
  levels: string[];
  source_pdf?: string;
}

export interface GeneralScienceCurriculum {
  title: string;
  country: string;
  publisher: string;
  publication_date: string;
  sources: CurriculumSource[];
  schema: { hierarchy: string[] };
  summary: Record<string, unknown>;
  levels: CurriculumLevel[];
}
