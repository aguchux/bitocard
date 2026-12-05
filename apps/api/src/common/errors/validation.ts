import { HttpStatus, ValidationPipe, type ValidationError } from '@nestjs/common';
import { ApiError } from './api-error.js';

function firstProblem(errors: ValidationError[], parent = ''): { param: string; message: string } {
  const [error] = errors;
  const param = parent ? `${parent}.${error.property}` : error.property;
  if (error.children?.length) return firstProblem(error.children, param);
  // A field the endpoint does not take: name it plainly, not class-validator's "property x should not exist".
  if (error.constraints?.whitelistValidation) return { param, message: `${param} is not a field of this request. Check the field names in the API reference.` };
  const message = Object.values(error.constraints ?? {})[0] ?? 'Invalid value.';
  return { param, message };
}

/** Validates request bodies and query strings; unknown fields are rejected. Reports the first problem with its field. */
export const validationPipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  exceptionFactory: errors => {
    const { param, message } = firstProblem(errors);
    return new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', message, param);
  },
});
