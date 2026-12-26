import { z } from 'zod';

const idString = z.string().trim().min(1).max(128);
const idList = z.array(idString).min(1).max(100);
const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/);

export const SessionActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('inspect_conversations'),
    conversationIds: z.array(idString).min(1).max(5),
    reason: z.string().trim().max(240).optional(),
  }),
  z.object({
    type: z.literal('create_folder'),
    name: z.string().trim().min(1).max(120),
    color: hexColor.optional(),
    parentFolderName: z.string().trim().min(1).max(120).nullable().optional(),
  }),
  z.object({
    type: z.literal('rename_folder'),
    folderId: idString,
    name: z.string().trim().min(1).max(120),
  }),
  z.object({
    type: z.literal('delete_folder'),
    folderId: idString,
    reassignToFolderId: idString.nullable().optional(),
  }),
  z.object({
    type: z.literal('move_conversations'),
    conversationIds: idList,
    folderId: idString.nullable().optional(),
    folderName: z.string().trim().min(1).max(120).nullable().optional(),
  }),
  z.object({
    type: z.literal('rename_conversation'),
    conversationId: idString,
    title: z.string().trim().min(1).max(200),
  }),
  z.object({
    type: z.literal('star_conversations'),
    conversationIds: idList,
    starred: z.boolean(),
  }),
  z.object({
    type: z.literal('archive_conversations'),
    conversationIds: idList,
    archived: z.boolean(),
  }),
  z.object({
    type: z.literal('delete_conversations'),
    conversationIds: idList,
  }),
]);

export type SessionAction = z.infer<typeof SessionActionSchema>;
export type ActionRisk = 'read' | 'local' | 'remote' | 'destructive';

export function actionRisk(action: SessionAction): ActionRisk {
  switch (action.type) {
    case 'inspect_conversations':
      return 'read';
    case 'create_folder':
    case 'rename_folder':
    case 'delete_folder':
    case 'move_conversations':
      return 'local';
    case 'rename_conversation':
    case 'star_conversations':
    case 'archive_conversations':
      return 'remote';
    case 'delete_conversations':
      return 'destructive';
  }
}
