/**
 * The words people see when a number or detail is checked (NIN, LASDRI number, driver's licence number). One place, so the website and both
 * apps (which show the server's message as it is) and every check say the same thing, and no message ever names who holds a number.
 */
export const VERIFY_MESSAGES = {
  /** The number is already registered. */
  inUse: 'This number is already in use. Please verify the information and try again.',
  /** The number's format is wrong. */
  invalidFormat: 'The number entered is invalid. Please check the details and try again.',
  /** The outside check could not confirm the number. */
  notConfirmed: "We couldn't verify this information. Please check your details and try again.",
  /** The verification service is down or did not answer. */
  unavailable: "We're unable to verify your information right now. Please try again later.",
  /** The number and the personal details do not match. */
  mismatch: 'The information provided could not be verified. Please check your details or contact support for assistance.',
  /** Someone at 9jaRide has to look at it. */
  manualReview: "Your information requires further verification. We'll notify you when the review is complete.",
  /** Every check passed. */
  success: 'Your information has been verified successfully.',
  /** The person should fix an entry. */
  correct: 'Please review the information entered and make the necessary corrections.',
} as const;
