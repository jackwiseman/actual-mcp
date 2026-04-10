// ----------------------------
// DELETE CATEGORY GROUP TOOL
// ----------------------------

import { deleteCategoryGroup } from '../../../actual-api.js';
import { DeleteCategoryGroupArgsSchema } from '../../../types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import { defineTool } from '../../define-tool.js';

const tool = defineTool({
  name: 'delete-category-group',
  description: 'Delete a category group',
  schema: DeleteCategoryGroupArgsSchema,
  audit: 'destructive',
  handler: async (args) => {
    try {
      await deleteCategoryGroup(args.id);
      return successWithJson('Successfully deleted category group ' + args.id);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
