import { updateTransaction } from '../../actual-api.js';
import { UpdateTransactionArgsSchema } from '../../types.js';
import { success, errorFromCatch } from '../../utils/response.js';
import { defineTool } from '../define-tool.js';

const tool = defineTool({
  name: 'update-transaction',
  description:
    'Update an existing transaction. Can modify date, amount, payee, category, notes, cleared status, and subtransactions.',
  schema: UpdateTransactionArgsSchema,
  handler: async (args) => {
    try {
      const { id: transactionId, ...updateData } = args;

      // Filter out undefined values to only send fields that were explicitly provided
      const filteredUpdateData = Object.fromEntries(
        Object.entries(updateData).filter(([, value]) => value !== undefined)
      );

      if (Object.keys(filteredUpdateData).length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: 'No fields provided to update. Please specify at least one field to modify.',
            },
          ],
          isError: true,
        };
      }

      await updateTransaction(transactionId, filteredUpdateData);

      const updatedFields = Object.keys(filteredUpdateData).join(', ');
      return success(`Successfully updated transaction ${transactionId}. Updated fields: ${updatedFields}`);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
