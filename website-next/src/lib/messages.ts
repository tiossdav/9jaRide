/**
 * The words shown when a number or detail is checked (NIN, LASDRI number, driver's licence number). The same sentences the server uses, so a message
 * from the server and one made on this page read alike, and none of them says who holds a number.
 */
export const VERIFY_MESSAGES = {
  inUse: "This number is already in use. Please verify the information and try again.",
  invalidFormat: "The number entered is invalid. Please check the details and try again.",
  notConfirmed: "We couldn't verify this information. Please check your details and try again.",
  unavailable: "We're unable to verify your information right now. Please try again later.",
  mismatch: "The information provided could not be verified. Please check your details or contact support for assistance.",
  manualReview: "Your information requires further verification. We'll notify you when the review is complete.",
  licenceNotFound: "We could not find this driver's licence number in the official record. Check it and try again.",
  success: "Your information has been verified successfully.",
  correct: "Please review the information entered and make the necessary corrections.",
} as const;
