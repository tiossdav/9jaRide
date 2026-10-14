import { TermiiError, TermiiOtpSender, classifyTermii, termiiConfigFromEnv } from './termii.sender';

describe('TermiiOtpSender', () => {
  const keep = process.env.OTP_MODE;
  beforeEach(() => { process.env.OTP_MODE = 'live'; });
  afterEach(() => { if (keep === undefined) delete process.env.OTP_MODE; else process.env.OTP_MODE = keep; });
  const config = { apiKey: 'KEY', baseUrl: 'https://t.example', senderId: '9jaRide', channel: 'generic', timeoutMs: 1000 };
  const reply = (ok: boolean, status = 200, text = 'body') => jest.fn(async () => ({ ok, status, text: async () => text }));

  it('texts the code to the number without a plus sign', async () => {
    const http = reply(true);
    await new TermiiOtpSender(config, http).send('+2348031234567', '123456', 'sms');
    const [url, init] = http.mock.calls[0] as unknown as [string, { body: string }];
    expect(url).toBe('https://t.example/api/sms/send');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ api_key: 'KEY', to: '2348031234567', from: '9jaRide', channel: 'generic', type: 'plain' });
    expect(body.sms).toContain('123456');
  });

  it('sends an email code through the email token API with only the email configuration id (no template id)', async () => {
    const http = reply(true, 200, '{"code":"ok","message_id":"m"}');
    await new TermiiOtpSender({ ...config, emailConfigurationId: 'CFG1' }, http).send('+2348031234567', '123456', 'email', 'ada@example.com');
    const [url, init] = http.mock.calls[0] as unknown as [string, { body: string }];
    expect(url).toBe('https://t.example/api/email/otp/send');
    const body = JSON.parse(init.body);
    expect(body).toEqual({ api_key: 'KEY', email_address: 'ada@example.com', code: '123456', email_configuration_id: 'CFG1' });
  });

  it('never silently texts when email was chosen: with no email configuration it refuses and sends nothing', async () => {
    const http = reply(true);
    const sender = new TermiiOtpSender(config, http);
    expect(sender.emailAvailable()).toBe(false);
    await expect(sender.send('+2348031234567', '123456', 'email', 'ada@example.com')).rejects.toBeInstanceOf(TermiiError);
    expect(http).not.toHaveBeenCalled();
  });

  it('has no voice-call path at all', async () => {
    const http = reply(true);
    await new TermiiOtpSender(config, http).send('+2348031234567', '123456', 'sms');
    await new TermiiOtpSender({ ...config, emailConfigurationId: 'C' }, http).send('+2348031234567', '123456', 'email', 'a@b.co');
    for (const [url] of http.mock.calls as unknown as [string][]) expect(url).not.toMatch(/call|voice/);
  });

  it('fails when Termii refuses, without putting the code in the error', async () => {
    const err = await new TermiiOtpSender(config, reply(false, 401)).send('+2348031234567', '123456', 'sms').catch((e) => e);
    expect(String(err)).toContain('401');
    expect(String(err)).not.toContain('123456');
  });

  it('sends nothing in test mode', async () => {
    process.env.OTP_MODE = 'test';
    const http = reply(true);
    await new TermiiOtpSender(config, http).send('+2348031234567', '0000', 'sms');
    expect(http).not.toHaveBeenCalled();
  });

  it('reads its settings from the environment, and is off without a key', () => {
    expect(termiiConfigFromEnv({})).toBeNull();
    expect(termiiConfigFromEnv({ TERMII_API_KEY: 'k', TERMII_BASE_URL: 'https://x.test/' })).toMatchObject({ apiKey: 'k', baseUrl: 'https://x.test', channel: 'generic' });
  });

  it('reads a success answer and does not retry it', async () => {
    const http = reply(true, 200, '{"code":"ok","message_id":"m1","message":"Successfully Sent","balance":50}');
    await new TermiiOtpSender(config, http).send('+2348031234567', '123456', 'sms');
    expect(http).toHaveBeenCalledTimes(1);
  });

  it('treats a 200 whose body is an error as a failure', async () => {
    const http = reply(true, 200, '{"code":"401","message":"Insufficient balance"}');
    const err = await new TermiiOtpSender(config, http).send('+2348031234567', '123456', 'sms').catch((e) => e);
    expect(err).toBeInstanceOf(TermiiError);
    expect(err.failure).toBe('no_balance');
    expect(http).toHaveBeenCalledTimes(1); // a clear refusal is not retried
  });

  it('sends once only: a server error or a timeout is not retried, so a paid message is never sent twice', async () => {
    const down = reply(false, 503, 'busy');
    const err = await new TermiiOtpSender(config, down).send('+2348031234567', '123456', 'sms').catch((e) => e);
    expect(down).toHaveBeenCalledTimes(1);
    expect(err.failure).toBe('unavailable');

    const hang = jest.fn(async () => { throw new Error('socket hang up'); });
    const e2 = await new TermiiOtpSender(config, hang as any).send('+2348031234567', '123456', 'sms').catch((e) => e);
    expect(hang).toHaveBeenCalledTimes(1);
    expect(e2.failure).toBe('unavailable');
  });

  it.each([
    [429, 'Too many requests', 'rate_limited'],
    [401, 'Invalid API key', 'bad_key'],
    [400, 'Sender ID not approved', 'sender_not_approved'],
    [400, 'Invalid phone number', 'invalid_number'],
    [500, 'oops', 'unavailable'],
    [400, 'something else', 'refused'],
  ])('classifies %s "%s" as %s', (status, text, failure) => {
    expect(classifyTermii(status, text).failure).toBe(failure);
  });

  it('never puts the API key or the code in an error', async () => {
    const err = await new TermiiOtpSender(config, reply(false, 400, 'bad request')).send('+2348031234567', '987654', 'sms').catch((e) => e);
    expect(String(err.message)).not.toContain('KEY');
    expect(String(err.message)).not.toContain('987654');
  });
});
