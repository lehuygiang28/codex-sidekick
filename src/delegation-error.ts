export class DelegationError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}

// Only Sidekick-authored diagnostics may cross the HTTP boundary.
export function delegationDiagnostic(error: unknown) {
  if (error instanceof DelegationError) {
    return { code: error.code, message: error.message, retryable: error.retryable };
  }
  return {
    code: 'INTERNAL_ERROR',
    message: 'Delegation failed unexpectedly. Ask the Sidekick operator to check server logs.',
    retryable: false,
  };
}
