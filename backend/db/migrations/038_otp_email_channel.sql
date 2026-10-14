-- Sign-in codes can now go by email as well as by text. (Phone-call codes are gone; the old value stays allowed so past rows are still valid.)
ALTER TABLE otp_challenges DROP CONSTRAINT otp_challenges_channel_check;
ALTER TABLE otp_challenges ADD CONSTRAINT otp_challenges_channel_check CHECK (channel IN ('sms', 'email', 'voice'));
