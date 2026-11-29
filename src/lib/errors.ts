export class AppError extends Error {
  public statusCode: number;
  public details?: unknown;

  constructor(
    message: string,
    statusCode: number = 500,
    details?: unknown
  ) {
    super(message);

    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.details = details;

    Error.captureStackTrace(
      this,
      this.constructor
    );
  }
}

export class NotFoundError extends AppError {
  // Explicit: minification renames classes, and this name is the API error code.
  override name = 'NotFoundError';
  constructor(
    message: string = 'Resource not found'
  ) {
    super(message, 404);
  }
}

export class PatientNotFoundError
  extends NotFoundError {
  // Explicit: minification renames classes, and this name is the API error code.
  override name = 'PatientNotFoundError';
  constructor(patientId: string) {
    super(
      `Patient with identifier '${patientId}' was not found in the system.`
    );
  }
}

export class ValidationError
  extends AppError {
  // Explicit: minification renames classes, and this name is the API error code.
  override name = 'ValidationError';
  constructor(
    message: string,
    details?: unknown
  ) {
    super(
      message,
      400,
      details
    );
  }
}

export class PatientValidationError extends AppError {
  // Explicit: minification renames classes, and this name is the API error code.
  override name = 'PatientValidationError';
  constructor(message: string, details?: unknown) {
    super(message, 422, details);
  }
}

export class ConflictError
  extends AppError {
  // Explicit: minification renames classes, and this name is the API error code.
  override name = 'ConflictError';
  constructor(message: string) {
    super(message, 409);
  }
}

export class SequenceGenerationError
  extends AppError {
  // Explicit: minification renames classes, and this name is the API error code.
  override name = 'SequenceGenerationError';
  constructor(sequenceName: string) {
    super(
      `Failed to generate next sequence number for: ${sequenceName}`,
      500
    );
  }
}

export class UnauthorizedError
  extends AppError {
  // Explicit: minification renames classes, and this name is the API error code.
  override name = 'UnauthorizedError';
  constructor(
    message: string = 'Unauthorized access'
  ) {
    super(message, 401);
  }
}

/**
 * Authorization failed.
 *
 * The user is authenticated, but does not have
 * sufficient permission for the requested action.
 */
export class ForbiddenError
  extends AppError {
  // Explicit: minification renames classes, and this name is the API error code.
  override name = 'ForbiddenError';
  constructor(
    message: string =
      'You do not have permission to perform this action.'
  ) {
    super(message, 403);
  }
}

export class StaffNotFoundError
  extends NotFoundError {
  // Explicit: minification renames classes, and this name is the API error code.
  override name = 'StaffNotFoundError';
  constructor(message: string) {
    super(message);
  }
}

/** The account was created with a temporary password; only changing it is allowed. */
export class PasswordChangeRequiredError
  extends AppError {
  // Explicit: minification renames classes, and this name is the API error code.
  override name = 'PasswordChangeRequiredError';
  constructor() {
    super('You must change your temporary password before continuing.', 403, { passwordChangeRequired: true });
  }
}

/** The account must confirm the sign-in with its authenticator (or set one up first, for administrators). */
export class MfaRequiredError
  extends AppError {
  // Explicit: minification renames classes, and this name is the API error code.
  override name = 'MfaRequiredError';
  constructor(setup: boolean) {
    super(setup ? 'Administrators must set up an authenticator app before continuing.' : 'Enter the 6-digit code from your authenticator app to continue.', 403, { mfaRequired: true, setup });
  }
}
