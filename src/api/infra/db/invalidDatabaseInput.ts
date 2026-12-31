import { protocol } from "@electric-sql/pglite";
import { failure } from "../../domain/result.ts";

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

export const DATABASE_INPUT_ERRORS = {
  dataChange: [
    sqlState.dataException,
    sqlState.integrityConstraintViolation,
    sqlState.generatedAlways,
    sqlState.withCheckOptionViolation,
    sqlState.raiseException,
  ],
  entitySchemaSql: [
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
  idDefaultExpression: [
    sqlState.featureNotSupported,
    sqlState.dataException,
    sqlState.integrityConstraintViolation,
    sqlState.syntaxOrAccessRuleViolation,
    sqlState.raiseException,
  ],
  entitySchemaMetadata: [
    sqlState.syntaxOrAccessRuleViolation,
    sqlState.integrityConstraintViolation,
  ],
  seedInsert: [
    sqlState.featureNotSupported,
    sqlState.dataException,
    sqlState.integrityConstraintViolation,
    sqlState.syntaxOrAccessRuleViolation,
    sqlState.raiseException,
    sqlState.withCheckOptionViolationClass,
  ],
  constraintViolation: [sqlState.integrityConstraintViolation],
  foreignKeyViolation: [sqlState.foreignKeyViolation],
} as const;

export function invalidDatabaseInput(error: unknown, codes: readonly string[], context = "") {
  if (error instanceof protocol.messages.DatabaseError
    && codes.some(code => error.code?.startsWith(code))) {
    return failure("invalid", context + error.message);
  }
  throw error;
}
