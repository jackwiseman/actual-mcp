// ----------------------------
// CREATE CATEGORY TOOL
// ----------------------------

import { createCategory } from '../../../actual-api.js';
import { CreateCategoryArgsSchema } from '../../../types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import { defineTool } from '../../define-tool.js';

const tool = defineTool({
  name: 'create-category',
  description: 'Create a new category',
  schema: CreateCategoryArgsSchema,
  handler: async (args) => {
    try {
      const id: string = await createCategory({ name: args.name, group_id: args.groupId });
      return successWithJson('Successfully created category ' + id);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
