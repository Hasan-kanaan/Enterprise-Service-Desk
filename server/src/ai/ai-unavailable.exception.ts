import { ServiceUnavailableException } from '@nestjs/common';

export const AI_UNAVAILABLE_MESSAGE =
  'AI suggestions are temporarily unavailable. Please try again later.';

export class AiUnavailableException extends ServiceUnavailableException {
  constructor() {
    super(AI_UNAVAILABLE_MESSAGE);
  }
}
