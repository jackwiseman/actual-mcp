// ----------------------------
// CREATE TRANSACTION TOOL
// ----------------------------

import { createTransaction, getPayees } from '../../actual-api.js';
import { CreateTransactionArgsSchema } from '../../types.js';
import { successWithJson, errorFromCatch, error } from '../../utils/response.js';
import { defineTool } from '../define-tool.js';

/**
 * Resolve the transfer payee ID for a given destination account.
 * Each account in Actual has a corresponding payee with transfer_acct set.
 */
async function resolveTransferPayee(destinationAccountId: string): Promise<string | null> {
  const payees = await getPayees();
  const transferPayee = payees.find((p) => p.transfer_acct === destinationAccountId);
  return transferPayee?.id ?? null;
}

const tool = defineTool({
  name: 'create-transaction',
  description:
    'Create a new transaction. Use this to add transactions to accounts. Supports transfers between accounts by specifying transfer_account_id.',
  schema: CreateTransactionArgsSchema,
  handler: async (args) => {
    try {
      const { account: accountId, transfer_account_id, ...transactionData } = args;

      // Reason: When transfer_account_id is provided, look up the transfer payee
      // so that addTransactions (with runTransfers: true) creates the counterpart automatically.
      if (transfer_account_id) {
        const transferPayeeId = await resolveTransferPayee(transfer_account_id);
        if (!transferPayeeId) {
          return error(
            `No transfer payee found for account ${transfer_account_id}. Ensure the destination account exists.`
          );
        }
        transactionData.payee = transferPayeeId;
      }

      const id: string = await createTransaction(accountId, transactionData);

      const message = transfer_account_id
        ? `Successfully created transfer transaction ${id} (counterpart created in destination account)`
        : `Successfully created transaction ${id}`;

      return successWithJson(message);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
