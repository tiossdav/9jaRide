import { parseKey } from './recordings.storage';

/**
 * The wording shown to drivers (to agree to) and riders (as a notice). Change the text and bump the version: every driver is then asked to
 * agree again before they next go online. THIS WORDING IS A PLAIN-LANGUAGE DRAFT. It has to be reviewed by a Nigerian lawyer (data protection under
 * the Nigeria Data Protection Act 2023, and the rules of the app stores) before the feature is switched on for real people.
 */
export const RECORDING_POLICY_VERSION = '2026-10-draft-1';

export const DRIVER_RECORDING_POLICY = [
  'To help keep riders and drivers safe, 9jaRide Pro records the audio of a trip from the moment you confirm that you have arrived at the pickup point until the trip ends.',
  'The recording is used only to look into safety and security incidents and complaints. It is stored in encrypted, private storage. Only authorised 9jaRide Pro administrators can listen to it, and every time one does, it is written in an access log.',
  'A recording that is not tied to a reported incident is deleted automatically after the retention period. One tied to an incident is kept until the matter is closed.',
  'Your phone shows its own microphone indicator while recording. You can ask to see or delete your information by writing to support@9jaridepro.com.',
].join('\n\n');

export const RIDER_RECORDING_NOTICE =
  'For your safety, the audio of this trip is recorded from the time your driver confirms arrival at the pickup point until the trip ends. Recordings are private, encrypted, and only used by authorised 9jaRide Pro staff to investigate safety incidents.';

/** Recording is only on when the server has an encryption key; without one nothing is recorded and no notice is shown. */
export const recordingsEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => parseKey(env.RECORDINGS_ENCRYPTION_KEY) !== null;

/** What a rider is told on their ride screen, or null when recording is off. */
export const recordingNoticeForRider = (): string | null => (recordingsEnabled() ? RIDER_RECORDING_NOTICE : null);
