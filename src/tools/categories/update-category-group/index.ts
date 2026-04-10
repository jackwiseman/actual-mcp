// ----------------------------
// UPDATE CATEGORY GROUP TOOL
// ----------------------------

import { updateCategoryGroup } from '../../../actual-api.js';
import { UpdateCategoryGroupArgsSchema } from '../../../types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import { defineTool } from '../../define-tool.js';

const tool = defineTool({
  name: 'update-category-group',
  description: 'Update a category group',
  schema: UpdateCategoryGroupArgsSchema,
  handler: async (args) => {
    try {
      await updateCategoryGroup(args.id, { name: args.name });
      return successWithJson('Successfully updated category group ' + args.id);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
