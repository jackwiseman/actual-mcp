// ----------------------------
// DELETE CATEGORY TOOL
// ----------------------------

import { deleteCategory } from '../../../actual-api.js';
import { DeleteCategoryArgsSchema } from '../../../types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import { defineTool } from '../../define-tool.js';

const tool = defineTool({
  name: 'delete-category',
  description: 'Delete a category',
  schema: DeleteCategoryArgsSchema,
  audit: 'destructive',
  handler: async (args) => {
    try {
      await deleteCategory(args.id);
      return successWithJson('Successfully deleted category ' + args.id);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
