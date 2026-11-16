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
  constructor(
    message: string = 'Resource not found'
  ) {
    super(message, 404);
  }
}

export class PatientNotFoundError
  extends NotFoundError {
  constructor(patientId: string) {
    super(
      `Patient with identifier '${patientId}' was not found in the system.`
    );
  }
}

export class ValidationError
  extends AppError {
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
  constructor(message: string, details?: unknown) {
    super(message, 422, details);
  }
}

export class ConflictError
  extends AppError {
  constructor(message: string) {
    super(message, 409);
  }
}

export class SequenceGenerationError
  extends AppError {
  constructor(sequenceName: string) {
    super(
      `Failed to generate next sequence number for: ${sequenceName}`,
      500
    );
  }
}

export class UnauthorizedError
  extends AppError {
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
  constructor(
    message: string =
      'You do not have permission to perform this action.'
  ) {
    super(message, 403);
  }
}

export class StaffNotFoundError
  extends NotFoundError {
  constructor(message: string) {
    super(message);
  }
}
