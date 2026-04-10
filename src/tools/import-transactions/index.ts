// ----------------------------
// IMPORT TRANSACTIONS TOOL
// ----------------------------

import { utils } from '@actual-app/api';

import { importTransactions } from '../../actual-api.js';
import { ImportTransactionsArgsSchema } from '../../types.js';
import { error, success, errorFromCatch } from '../../utils/response.js';
import { getToolContext } from '../context.js';
import { defineTool } from '../define-tool.js';

const tool = defineTool({
  name: 'import-transactions',
  description:
    'Import a list of transactions into an account using reconciliation logic. ' +
    'Deduplicates via imported_id to prevent duplicates on repeated imports. ' +
    'Defaults to dry-run; pass dryRun=false to persist (requires --enable-destructive on the server).',
  schema: ImportTransactionsArgsSchema,
  // Reason (audit F6): import-transactions stays in the non-destructive
  // writeTools list so it's available whenever writes are enabled, but the
  // non-dry-run path is gated at runtime by enableDestructive. A dry-run
  // import is safe; a real import that overwrites reconciled data is not.
  handler: async (args) => {
    try {
      const { accountId, transactions, defaultCleared, dryRun } = args;

      if (dryRun === false && !getToolContext().enableDestructive) {
        return error(
          'Non-dry-run imports require --enable-destructive on the server. ' +
            'Re-run with dryRun=true (default) to preview, or ask the operator to restart with --enable-destructive.'
        );
      }

      // Reason: decimal amounts (e.g. 3.24) from the tool input are converted to integers (e.g. 324)
      // here before being passed to the API, which expects integer cents.
      const entities = transactions.map((t) => ({
        ...t,
        account: accountId,
        amount: utils.amountToInteger(t.amount),
        subtransactions: t.subtransactions?.map((s) => ({
          ...s,
          amount: utils.amountToInteger(s.amount),
        })),
      }));

      const result = await importTransactions(accountId, entities, { defaultCleared, dryRun });

      const prefix = dryRun ? '[DRY RUN] ' : '';
      const summary =
        `${prefix}Import complete.\n` +
        `Added: ${result.added.length} transaction(s)\n` +
        `Updated: ${result.updated.length} transaction(s)\n` +
        (result.errors.length > 0 ? `Errors: ${result.errors.map((e) => e.message).join(', ')}` : 'Errors: none');

      return success(summary);
    } catch (err) {
      return errorFromCatch(err);
    }
  },
});

export const schema = tool.schema;
export const handler = tool.handler;
