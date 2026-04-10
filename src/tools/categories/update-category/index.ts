// ----------------------------
// UPDATE CATEGORY TOOL
// ----------------------------

import { updateCategory } from '../../../actual-api.js';
import { UpdateCategoryArgsSchema } from '../../../types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import { defineTool } from '../../define-tool.js';

const tool = defineTool({
  name: 'update-category',
  description: 'Update a category',
  schema: UpdateCategoryArgsSchema,
  handler: async (args) => {
    try {
      const data: Record<string, unknown> = {};
      if (args.name) {
        data.name = args.name;
      }
      if (args.groupId) {
        data.group_id = args.groupId;
      }
      await updateCategory(args.id, data);
      return successWithJson('Successfully updated category ' + args.id);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
