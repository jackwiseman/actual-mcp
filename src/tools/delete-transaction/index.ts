import { z } from 'zod';

import { deleteTransaction } from '../../actual-api.js';
import { success, errorFromCatch } from '../../utils/response.js';
import { defineTool } from '../define-tool.js';

const DeleteTransactionArgsSchema = z
  .object({
    id: z.string().describe('Required. The ID of the transaction to delete'),
  })
  .strict();

const tool = defineTool({
  name: 'delete-transaction',
  description: 'Delete a transaction by its ID. This action is permanent and cannot be undone.',
  schema: DeleteTransactionArgsSchema,
  audit: 'destructive',
  handler: async (args) => {
    try {
      const result = await deleteTransaction(args.id);

      // API returns array of deleted transactions - empty means nothing was found
      if (Array.isArray(result) && result.length === 0) {
        return {
          content: [{ type: 'text', text: `Transaction ${args.id} not found or already deleted` }],
          isError: true,
        };
      }

      return success(`Successfully deleted transaction ${args.id}`);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
