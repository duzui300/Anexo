export interface PromptPackItem {
  label: string;
  content: string;
}

export interface PromptPack {
  slug: string;
  name: string;
  description: string;
  version: string;
  prompts: readonly PromptPackItem[];
}

export function packSource(slug: string): string {
  return `pack:${slug}`;
}

export function isDefaultPackPrompt(
  pack: PromptPack,
  prompt: Pick<PromptPackItem, 'label' | 'content'>,
): boolean {
  return pack.prompts.some(
    (item) => item.label === prompt.label && item.content === prompt.content,
  );
}

export const PROMPT_PACKS: readonly PromptPack[] = [
  {
    slug: 'code-review',
    name: 'Code Review',
    description: 'Spot bugs, diagnose errors, and write targeted tests.',
    version: '1.0.0',
    prompts: [
      {
        label: 'Review diff',
        content:
          'Review the following {{language:TypeScript}} change for correctness, edge cases, and maintainability. List concrete issues by severity and suggest minimal fixes:\n\n{{code}}',
      },
      {
        label: 'Diagnose error',
        content:
          'Diagnose this {{language:TypeScript}} failure and explain the root cause, the smallest safe fix, and a test to prevent regressions:\n\n{{error}}',
      },
      {
        label: 'Write unit tests',
        content:
          'Write focused unit tests using {{framework:Vitest}} for the following {{language:TypeScript}} code, covering happy paths and edge cases:\n\n{{code}}',
      },
    ],
  },
  {
    slug: 'writing-clarity',
    name: 'Writing Clarity',
    description: 'Tighten prose, summarize notes, and draft clear replies.',
    version: '1.0.0',
    prompts: [
      {
        label: 'Tighten prose',
        content:
          'Rewrite the following text for {{audience:technical readers}} in a {{tone:clear and concise}} tone. Preserve all facts and remove filler:\n\n{{text}}',
      },
      {
        label: 'Executive summary',
        content:
          'Summarize the following notes into a 3-bullet executive summary with key decisions and open questions:\n\n{{notes}}',
      },
      {
        label: 'Draft reply',
        content:
          'Draft a {{tone:polite and direct}} reply to the following message addressing {{goal:the main question}}:\n\n{{message}}',
      },
    ],
  },
  {
    slug: 'architecture-planning',
    name: 'Architecture & Planning',
    description: 'Compare trade-offs, stress-test designs, and plan tasks.',
    version: '1.0.0',
    prompts: [
      {
        label: 'Compare options',
        content:
          'Compare {{optionA}} vs {{optionB}} for {{useCase}}. Cover trade-offs, operational complexity, and a clear recommendation.',
      },
      {
        label: 'Design critique',
        content:
          'Critique this design proposal for {{system}}. Identify hidden assumptions, failure modes, and simpler alternatives:\n\n{{proposal}}',
      },
      {
        label: 'Break down task',
        content:
          'Break down {{goal}} into small, verifiable implementation steps with risks and acceptance checks.',
      },
    ],
  },
  {
    slug: 'learning-research',
    name: 'Learning & Research',
    description: 'Unpack concepts, build study outlines, and extract takeaways.',
    version: '1.0.0',
    prompts: [
      {
        label: 'Explain concept',
        content:
          'Explain {{topic}} at a {{level:intermediate}} level using one concrete example and common misconceptions to avoid.',
      },
      {
        label: 'Study guide',
        content:
          'Create a concise study outline for {{topic}} with key terms, mental models, and 5 self-check questions.',
      },
      {
        label: 'Extract takeaways',
        content:
          'Extract the core claims, supporting evidence, and actionable takeaways from the following source:\n\n{{source}}',
      },
    ],
  },
];
