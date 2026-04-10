// ----------------------------
// DELETE PAYEE TOOL
// ----------------------------

import { deletePayee } from '../../../actual-api.js';
import { DeletePayeeArgsSchema } from '../../../types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import { defineTool } from '../../define-tool.js';

const tool = defineTool({
  name: 'delete-payee',
  description: 'Delete a payee',
  schema: DeletePayeeArgsSchema,
  audit: 'destructive',
  handler: async (args) => {
    try {
      await deletePayee(args.id);
      return successWithJson('Successfully deleted payee ' + args.id);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
