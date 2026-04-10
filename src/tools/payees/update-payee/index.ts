// ----------------------------
// UPDATE PAYEE TOOL
// ----------------------------

import { updatePayee } from '../../../actual-api.js';
import { UpdatePayeeArgsSchema } from '../../../types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import { defineTool } from '../../define-tool.js';

const tool = defineTool({
  name: 'update-payee',
  description: 'Update a payee',
  schema: UpdatePayeeArgsSchema,
  handler: async (args) => {
    try {
      const data: Record<string, unknown> = {};
      if (args.name) {
        data.name = args.name;
      }
      if (args.transferAccount) {
        data.transfer_acct = args.transferAccount;
      }
      await updatePayee(args.id, data);
      return successWithJson('Successfully updated payee ' + args.id);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
