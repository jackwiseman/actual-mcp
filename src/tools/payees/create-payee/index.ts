// ----------------------------
// CREATE PAYEE TOOL
// ----------------------------

import { createPayee } from '../../../actual-api.js';
import { CreatePayeeArgsSchema } from '../../../types.js';
import { successWithJson, errorFromCatch } from '../../../utils/response.js';
import { defineTool } from '../../define-tool.js';

const tool = defineTool({
  name: 'create-payee',
  description: 'Create a new payee',
  schema: CreatePayeeArgsSchema,
  handler: async (args) => {
    try {
      const data: Record<string, unknown> = { name: args.name };
      if (args.transferAccount) {
        data.transfer_acct = args.transferAccount;
      }
      const id: string = await createPayee(data);
      return successWithJson('Successfully created payee ' + id);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
