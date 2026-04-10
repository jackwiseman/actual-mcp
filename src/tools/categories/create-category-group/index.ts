// ----------------------------
// CREATE CATEGORY GROUP TOOL
// ----------------------------

import { createCategoryGroup } from '../../../actual-api.js';
import { CreateCategoryGroupArgsSchema } from '../../../types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import { defineTool } from '../../define-tool.js';

const tool = defineTool({
  name: 'create-category-group',
  description: 'Create a new category group',
  schema: CreateCategoryGroupArgsSchema,
  handler: async (args) => {
    try {
      const id: string = await createCategoryGroup({ name: args.name });
      return successWithJson('Successfully created category group ' + id);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
