import { ServiceUnavailableException } from '@nestjs/common';

export const MFA_SETUP_REQUIRED_MESSAGE =
  'Set up two-step sign-in before continuing';

export const EMAIL_CODE_UNDELIVERED_MESSAGE =
  "We couldn't send the email code. Ask your administrator to check email settings.";

export class EmailCodeUndeliveredException extends ServiceUnavailableException {
  constructor() {
    super(EMAIL_CODE_UNDELIVERED_MESSAGE);
  }
}
