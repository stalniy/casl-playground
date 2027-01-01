import { CategorizedError, invalidInput } from "../../domain/errors.ts";
import { protocol } from "@electric-sql/pglite";
import { Failure, failure } from "../../domain/result.ts";

const sqlState = {
  featureNotSupported: "0A",
  dataException: "22",
  integrityConstraintViolation: "23",
  foreignKeyViolation: "23503",
  invalidTransactionTermination: "2D",
  invalidCatalogName: "3D",
  invalidSchemaName: "3F",
  syntaxOrAccessRuleViolation: "42",
  generatedAlways: "428C9",
  withCheckOptionViolationClass: "44",
  withCheckOptionViolation: "44000",
  raiseException: "P0001",
} as const;

const DATABASE_INPUT_ERRORS = {
  entity_save_rejected: [
    sqlState.dataException,
    sqlState.integrityConstraintViolation,
    sqlState.generatedAlways,
    sqlState.withCheckOptionViolation,
    sqlState.raiseException,
  ],
  schema_sql_rejected: [
    sqlState.featureNotSupported,
    sqlState.dataException,
    sqlState.integrityConstraintViolation,
    sqlState.invalidTransactionTermination,
    sqlState.invalidCatalogName,
    sqlState.invalidSchemaName,
    sqlState.syntaxOrAccessRuleViolation,
    sqlState.raiseException,
    sqlState.withCheckOptionViolationClass,
  ],
  id_default_evaluation_rejected: [
    sqlState.featureNotSupported,
    sqlState.dataException,
    sqlState.integrityConstraintViolation,
    sqlState.syntaxOrAccessRuleViolation,
    sqlState.raiseException,
  ],
  schema_metadata_save_rejected: [
    sqlState.syntaxOrAccessRuleViolation,
    sqlState.integrityConstraintViolation,
  ],
  seed_rejected: [
    sqlState.featureNotSupported,
    sqlState.dataException,
    sqlState.integrityConstraintViolation,
    sqlState.syntaxOrAccessRuleViolation,
    sqlState.raiseException,
    sqlState.withCheckOptionViolationClass,
  ],
  commit_constraint_violation: [sqlState.integrityConstraintViolation],
  delete_blocked_by_reference: [sqlState.foreignKeyViolation],
} as const;
type ErrorCodes = keyof typeof DATABASE_INPUT_ERRORS;

export function invalidDatabaseInput<const Case extends { code: ErrorCodes }>(
  error: unknown,
  details: Case,
  context = "",
): Failure<DatabaseInputError<Case>> {
  if (!(error instanceof protocol.messages.DatabaseError)) throw error;

  const sqlState = error.code;
  if (sqlState && DATABASE_INPUT_ERRORS[details.code].some(code => sqlState.startsWith(code))) {
    return failure(invalidInput({ ...details, sqlState, message: context + error.message }));
  }
  throw error;
}

export interface DatabaseInputError<Case extends { code: ErrorCodes }> extends CategorizedError<"invalid_input", Case & { message: string }> {
}

export type CommitConstraintViolation = DatabaseInputError<{ code: "commit_constraint_violation" }>;
