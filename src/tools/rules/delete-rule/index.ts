// ----------------------------
// DELETE RULE TOOL
// ----------------------------

import { deleteRule } from '../../../actual-api.js';
import { DeleteRuleArgsSchema } from '../../../types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import { defineTool } from '../../define-tool.js';

const tool = defineTool({
  name: 'delete-rule',
  description: 'Delete a rule',
  schema: DeleteRuleArgsSchema,
  audit: 'destructive',
  handler: async (args) => {
    try {
      await deleteRule(args.id);
      return successWithJson('Successfully deleted rule ' + args.id);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
